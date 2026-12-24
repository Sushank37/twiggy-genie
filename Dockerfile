FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/commerce/package.json packages/commerce/
COPY packages/contracts/package.json packages/contracts/
COPY packages/database/package.json packages/database/
RUN corepack enable && pnpm --version && pnpm install --ignore-scripts --frozen-lockfile

FROM deps AS build
COPY tsconfig.json ./
COPY packages/ packages/
COPY apps/ apps/
RUN pnpm db:generate && pnpm build && cp -R "$(dirname "$(realpath node_modules/@prisma/client)")/../.prisma" /generated

FROM deps AS production
RUN CI=true pnpm install --prod --offline --frozen-lockfile --ignore-scripts

FROM base AS runtime
ENV NODE_ENV=production GENIE_PROVIDER=deterministic OPENAI_ENABLED=false OPENAI_LIVE_TESTS=false EVAL_ENABLE_LIVE=false
COPY --from=production /app/node_modules ./node_modules
COPY --from=build /generated ./node_modules/.prisma
COPY --from=build /app/dist/server.js /app/dist/validators.cjs ./dist/
COPY --from=build /app/apps/web/dist ./apps/web/dist
# Vite preserves the checkout's mode on public images and licenses.
RUN chmod -R a+rX ./apps/web/dist && test -s ./apps/web/dist/twiggy.svg
COPY package.json ./
# Prime only module bytecode from the pinned runtime. No app boot or credentials.
RUN mkdir -m 700 /app/.bytecode && chown node:node /app/.bytecode
USER node
ENV NODE_COMPILE_CACHE=/app/.bytecode
RUN node --max-old-space-size=256 --v8-pool-size=1 --max-semi-space-size=16 --input-type=module -e "import {getCompileCacheDir} from 'node:module'; if (!getCompileCacheDir()) throw Error('Module cache unavailable'); await Promise.all(['express','zod','@modelcontextprotocol/client','@modelcontextprotocol/server','@modelcontextprotocol/node','@prisma/client'].map(name=>import(name)))"
RUN node --input-type=module -e "import '@modelcontextprotocol/client'; import {PrismaClient} from '@prisma/client'; import {hash,verify} from '@node-rs/argon2'; new PrismaClient(); if(!await verify(await hash('build-test'),'build-test')) process.exit(1)"
EXPOSE 10000
CMD ["node","--max-old-space-size=256","--v8-pool-size=1","--max-semi-space-size=16","dist/server.js"]
