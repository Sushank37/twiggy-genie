# twiggy-genie
AI-powered food ordering platform with MCP integration, intelligent agents and secure commerce

## Private deployment snapshot

Phase 8.2 is a release export of the existing working project, derived from local recovery point `6c67baa` with deployment changes. The upstream README commit is retained. This snapshot omits local history, private traces, model evaluations, raw data, CI, test harnesses and workstation documentation. No public endpoint or competition eligibility is implied.

The service serves React, Express, streaming conversation, Together and eight bearer-authenticated MCP tools from the same HTTPS origin. All ordering is simulated. The demo uses deterministic interpretation and requires no API keys. Browser speech recognition may use a browser vendor service.

### Build and operate

Use the pinned Node version and pnpm through Corepack. Run `corepack pnpm install --frozen-lockfile`, `corepack pnpm db:generate` and `corepack pnpm build`. The Docker build uses the frozen lock on Debian Linux. No data or database access is required at build time. Use the operator's separate deployment procedure to initialize an empty PostgreSQL 17 database from the authorized local ZIP. Run no migrations on web startup.

The public service requires the assigned HTTPS origin in `RENDER_EXTERNAL_URL` and the host's `PORT`. Use a pooled Neon Singapore runtime role with strict TLS and a unique server-only review key. Never supply model credentials, a direct connection or live evaluation flags. Keep portal settings and generated files outside the checkout. `/healthz` checks HTTP. `/readyz` checks schema and catalogue. Cold starts and quota suspension can interrupt clients.

### Client contract

POST JSON to `/api/eval/token` with `{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}`. Use the returned token privately in the Bearer authorization header of each Streamable HTTP request to `/mcp`, including initialization. Never use query parameters to transmit credentials.

The tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Use tool discovery for current schemas. Do not call placement without fresh explicit approval after displaying a current review. Amounts above ₹2,000 require a second independent approval. Allergen disclosures are catalogue-based. Personal preferred amounts are advisory while mandatory spending restrictions, evaluation budgets and group authorizations are enforced.
