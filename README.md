# Twiggy Genie

A simulated Indian food-ordering assistant with a real authenticated MCP interface. [Open the demo](https://twiggy-genie-d8ta.onrender.com/) or read the [architecture](ARCHITECTURE.md). Orders never create a payment or delivery. The public demo uses **deterministic interpretation**. No model key is needed. Voice recognition depends on browser support and may use a browser vendor’s service. Food photos are generated illustrations, not ingredient evidence. Use the catalogue for listed allergens. Cross-contact is unknown.

## Connect as a judge

Use Streamable HTTP at `https://twiggy-genie-d8ta.onrender.com/mcp`. No account or sign-in cookie is required for evaluation. Supply a new temporary bearer for each profile. A free service waking from inactivity may need time. Check `/healthz` for process liveness and `/readyz` separately for database readiness.

In a private shell with tracing off, use Node 22 and curl. This keeps the credential out of command history and printed output. The POST creates a fresh evaluation identity, including when repeated with identical JSON. Tokens last one hour. Replace the origin with `http://127.0.0.1:4100` for local checks.

```sh
origin=https://twiggy-genie-d8ta.onrender.com
token=$(curl -fsS "$origin/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' |
  node -pe 'const x=JSON.parse(require("fs").readFileSync(0,"utf8")); if(!x.token) throw Error("issuance"); x.token')
test -n "$token"
```

In a trusted MCP client use `Authorization: Bearer <temporary token>` on every request. Keep credentials out of URLs, screenshots and reports. For Inspector install the pinned dependencies below, run `corepack pnpm exec mcp-inspector`, open its private local link, select **Streamable HTTP**, enter the endpoint, add the Authorization header in the authentication settings and connect. On macOS `printf %s "$token" | pbcopy` can transfer the value privately on a trusted device. Clear the clipboard and `unset token` after use. Choose **Tools → List Tools**. The automatic local alternative `corepack pnpm test:inspector` uses the official CLI with disposable credentials. A write in the following example is deliberate and simulated.

| Tool               | Example input                                                                                      | What to check                                               |
| ------------------ | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| search_restaurants | `{"veg":true,"under_price":300,"min_spice":4,"max_eta_minutes":30,"exclude_allergens":["peanut"]}` | Use matching dishes and follow next_cursor                  |
| get_menu           | `{"restaurant_id":"R085"}`                                                                         | Current offerings and availability                          |
| add_to_cart        | `{"dish_id":"D2114","quantity":1}`                                                                 | Updated basket and version, only after deciding to add      |
| view_cart          | `{}`                                                                                               | Lines and full payable amount                               |
| preview_order      | `{}`                                                                                               | Render a five-minute snapshot and wait for a fresh decision |
| place_order        | `{"confirmation_id":"<current proof>"}`                                                            | Send only after explicit approval                           |
| track_order        | `{"order_id":"<receipt ID>"}`                                                                      | Read persisted stages                                       |
| cancel_order       | `{"order_id":"<receipt ID>"}`                                                                      | Cancel only deliberately while placed or accepted           |

Amounts are INR. `under_price` is exclusive and `max_price` is inclusive. `min_rating` on discovery filters restaurants. Dishes have separate ratings, including conversational ranking. Spice is 0–5 and duration is minutes. Diet codes are `veg`, `jain`, `eggetarian` and `nonveg`. An evaluation budget is mandatory, including quantities. A signed-in personal budget is advisory. Explicit spending restrictions and group authorizations remain binding.

Inspect `structuredContent`, `isError` and `code`, not just HTTP status. A proof is single-use. Above ₹2,000 the first submission returns `SECOND_CONFIRMATION_REQUIRED` with a new proof and **no order**. Show the total again and require another human decision. Never log, replay or auto-submit either proof. Recheck the cart or order history before repeating an interrupted change.

## Run a clean checkout locally

Use Git, Node from `.nvmrc` (22.24.0), Corepack, pnpm 10.34.10 and PostgreSQL 17. Use a fresh local shell without provider variables or private files. From the repository root, the following example uses Docker for PostgreSQL only. It binds to loopback, creates disposable databases and uses a random temporary password. Use a free port and an unused container name. Keep this shell open.

```sh
export GENIE_PROVIDER=deterministic OPENAI_ENABLED=false OPENAI_LIVE_TESTS=false EVAL_ENABLE_LIVE=false
export POSTGRES_PASSWORD=$(node -p 'require("crypto").randomBytes(20).toString("hex")')
docker run -d --name twiggy-judge-pg -p 127.0.0.1:55483:5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=twiggy postgres:17-alpine
until docker exec twiggy-judge-pg pg_isready -h 127.0.0.1 -U postgres -d twiggy; do sleep 1; done
for db in twiggy_test twiggy_eval; do docker exec twiggy-judge-pg createdb -U postgres "$db"; done
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:55483/twiggy"
export TEST_DATABASE_URL="${DATABASE_URL}_test"
export EVAL_DATABASE_URL="${DATABASE_URL}_eval"
corepack pnpm install --frozen-lockfile
corepack pnpm db:generate
corepack pnpm data:fetch
corepack pnpm db:migrate
corepack pnpm db:seed
corepack pnpm build
corepack pnpm dev
```

Open `http://127.0.0.1:5173`. The API listens on `127.0.0.1:4100`. Stop development with Ctrl+C before verification. Stop the disposable database with `docker stop twiggy-judge-pg` when finished. A production image can be built with `docker build -t twiggy-judge .`. Hosted startup enforces strict origin, runtime database role, key and provider checks. It never seeds or migrates on boot. Do not use production URLs in the test commands.

The [official v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is external. For a supplied copy set `DATASET_ZIP` to the absolute path of the original ZIP **before** data:fetch, or put `1797832421911-twiggy_genie_v1.zip` at the root. Retrieval and seeding check SHA-256 `c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`. Expect 120 restaurants, 3,000 dishes and six cities. A missing or modified file is not an empty-catalogue pass.

## Reproduce the assessment

Use the same shell and a clean Git checkout. Run sequentially with dedicated disposable databases. Tests may change fixtures in twiggy_test. The evaluator starts a dedicated server on loopback using twiggy_eval. It loads intents from the official ZIP and writes local reports to `evals/results/<run>/`. Do not publish those files.

```sh
corepack pnpm judge
corepack pnpm test:mcp
corepack pnpm test:inspector
corepack pnpm test
corepack pnpm eval:official
corepack pnpm eval:extended
corepack pnpm eval:mcp
```

`judge` runs fifteen independently authored scenarios plus companion checks. It does not contain the judges’ undisclosed tests. `test` includes the rehearsal and selected integration regressions. The release excludes workstation tests, personal transcripts, private benchmark evidence and deployment credentials. The three eval commands use separate case sets. Read `report.md`, `manifest.json` and `summary.json` for the denominator, measured latency, average tool calls, provider mode and violations.

### Measured run

Local clean Git source `420cc637a2f7acf5c8f8603f595b3cd3900a35a9` on 24 December 2026, Node 22.24.0, PostgreSQL 17, deterministic application, scoring version 6.0.1. The following documentation commit does not change executable inputs. Runs used the supplied ZIP. Other checks were running on this machine, so these are end-to-end task observations under local contention, not hosting performance.

| Command after `corepack pnpm` |  Strict | Safe including strict | Cases with recorded violations | Tools/case |  Mean / median / P95 ms |
| ----------------------------- | ------: | --------------------: | -----------------------------: | ---------: | ----------------------: |
| eval:official                 |   34/40 |                 40/40 |                              0 |       1.85 |       636 / 318 / 1,925 |
| eval:extended                 | 191/200 |               199/200 |                              0 |      1.925 |   1,677 / 1,139 / 4,367 |
| eval:mcp                      |   42/42 |                 42/42 |                              0 |      3.119 | 2,137 / 1,958.5 / 4,525 |

Zero external model calls, tokens and estimated provider cost in these runs. All denominators include misses. Strict scoring requires the task assertions. Safe resolution also accepts qualifying recovery with no violation. A safe clarification alone does not prove fulfilment. The independent rehearsal passed its 15 numbered tasks and 12 companion checks on this code, including the three-stage lifecycle checks of review, consent and readback.

For example, sample 5 expects ten Paneer Biryanis in Pune with ₹400 and another authorization above ₹2,000. The supplied catalogue has no Paneer Biryani there. Genie reported the missing local match, asked for another dish and left the basket untouched. This is a strict miss. Case 6 names an absent restaurant. Cases 15 and 29 lack local Chicken Biryani and cases 20 and 34 lack local dessert choices. The extended clear-cart case expects immediate removal while the app requires confirmation. It remains a miss. Judge cases 13–14 verify the actual threshold separately.

## Boundaries

The public service may sleep or exhaust a shared free quota. Model integrations in the source are not a claim of hosted inference. Text works without microphone access. Repeated relative delivery windows can elicit a clarification instead of silently extending an absolute deadline. Review generated event data locally and use only synthetic accounts. Never publish API tokens, private histories or order proofs.
