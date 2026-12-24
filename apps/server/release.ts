import type { Express, RequestHandler } from "express";
import express from "express";
import { db } from "@twiggy/database";

export function releaseOrigin(env: NodeJS.ProcessEnv) {
  const origin = env.RENDER_EXTERNAL_URL ?? env.PUBLIC_ORIGIN ?? "";
  if (
    !/^https:\/\/[a-z0-9][a-z0-9-]*\.onrender\.com$/.test(origin) ||
    (env.PUBLIC_ORIGIN && origin !== env.PUBLIC_ORIGIN) ||
    !/^[0-9a-f]{64}$/.test(env.GENIE_APPROVAL_KEY ?? "") ||
    env.GENIE_PROVIDER !== "deterministic" ||
    env.OPENAI_ENABLED !== "false" ||
    env.OPENAI_LIVE_TESTS !== "false" ||
    env.EVAL_ENABLE_LIVE !== "false" ||
    [
      "OPENAI_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "TWIGGY_AUTHORIZE_PAID",
      "TWIGGY_OPENAI_ENV_FILE",
      "MCP_INTERNAL_URL",
      "MCP_ALLOWED_ORIGINS",
      "DIRECT_URL",
      "TWIGGY_DIRECT_URL",
    ].some((k) => env[k])
  )
    throw Error("Unsafe deployment settings");
  return origin;
}

export function edge(app: Express, origin: string) {
  app.set("trust proxy", 1);
  const host = new URL(origin).host;
  app.use((req, res, next) => {
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'self'",
    });
    const internal =
      req.path === "/mcp" &&
      req.socket.remoteAddress === "127.0.0.1" &&
      req.get("host") === "127.0.0.1:" + req.socket.localPort;
    if (
      !internal &&
      req.get("host") !== host &&
      !["/healthz", "/readyz"].includes(req.path)
    ) {
      res.status(421).json({ error: { code: "INVALID_HOST" } });
      return;
    }
    if (req.get("origin") !== undefined && req.get("origin") !== origin) {
      res.status(403).json({ error: { code: "INVALID_ORIGIN" } });
      return;
    }
    next();
  });
}

export function frontend(app: Express) {
  const files = express.static("apps/web/dist", {
    index: false,
    redirect: false,
    dotfiles: "deny",
  });
  app.use((req, res, next) => {
    if (!["GET", "HEAD"].includes(req.method)) return next();
    const path = req.path;
    if (
      /^\/(?:assets\/[\w.-]+\.(?:css|js|woff2)|food\/[a-z0-9-]+\.webp|licenses\/(?:inter|lucide|plus-jakarta-sans|THIRD_PARTY_NOTICES)\.txt|twiggy\.svg)$/.test(
        path,
      )
    ) {
      if (path.startsWith("/assets/"))
        res.set("Cache-Control", "public, max-age=31536000, immutable");
      return files(req, res, next);
    }
    if (
      path === "/" ||
      path === "/index.html" ||
      (/^\/(?:genie|explore|orders|cart|profile|together)\/?$/.test(path) &&
        req.get("accept")?.includes("text/html") &&
        (!req.get("sec-fetch-mode") ||
          req.get("sec-fetch-mode") === "navigate"))
    ) {
      res.set("Cache-Control", "no-cache");
      res.sendFile("index.html", { root: "apps/web/dist" });
      return;
    }
    next();
  });
}

let checking: Promise<boolean> | undefined;
async function ready() {
  const [venues, dishes, schema] = await db.$transaction([
    db.restaurant.count(),
    db.dish.count(),
    db.$queryRaw<
      { ok: boolean }[]
    >`SELECT count(DISTINCT migration_name)=10 AND bool_or(migration_name='010_openai_ledger') AND to_regclass('"Conversation"') IS NOT NULL AND to_regclass('"DiningGroup"') IS NOT NULL AND to_regclass('"OrderConfirmation"') IS NOT NULL AND to_regclass('"OpenAIUsage"') IS NOT NULL AS ok FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`,
  ]);
  return venues === 120 && dishes === 3000 && schema[0]?.ok === true;
}
export const readiness: RequestHandler = async (_, res) => {
  res.set("Cache-Control", "no-store");
  checking ??= ready()
    .catch(() => false)
    .finally(() => {
      checking = undefined;
    });
  let timer: NodeJS.Timeout | undefined;
  const ok = await Promise.race([
    checking,
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), 6000);
    }),
  ]);
  clearTimeout(timer);
  if (ok) res.json({ status: "ready", restaurants: 120, dishes: 3000 });
  else res.status(503).json({ error: { code: "NOT_READY" } });
};
