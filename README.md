<img src="apps/web/public/twiggy.svg" width="56" alt="Twiggy steaming bowl">

# Twiggy Genie

**Find dinner in your own words. Keep the last word at checkout.**

Ask for something spicy under ₹300, add a deadline, then change your mind. Genie keeps your restrictions in the conversation, shows why a dish fits and waits for your approval. External assistants can use the same ordering service through authenticated MCP.

**[Try the live app](https://twiggy-genie-d8ta.onrender.com/)** · [Connect an MCP client](docs/MCP.md) · [Architecture](ARCHITECTURE.md) · [Results](docs/EVALUATION.md) · [Gallery](docs/GALLERY.md)

![Genie replies in Hinglish with three mild desserts, their prices and arrival estimates](docs/screens/hinglish.webp)

India AI Open · Round 2 · 120 restaurants · 3,000 dishes · 6 cities

**Stack** React and TypeScript, Express on Node.js, PostgreSQL with Prisma, and the official MCP SDK. The browser uses session cookies with CSRF protection. The commerce API and MCP tools resolve ownership on the server and share cart, checkout and order policies.

**Demo conditions** Orders and delivery are simulated. The hosted interpreter runs deterministically. The repository also includes optional Gemini and OpenAI adapters. No model key is required to try the app or run the checks.

## Try it in 90 seconds

Use Bengaluru, vegetarian and a ₹500 personal preference. Use fictional details if signing up. Start a new chat for each independent search and clear the cart deliberately between cart examples.

| Time    | Try this                                                                                           | Watch for                                                                                                           |
| ------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 0–20 s  | “Something spicy under ₹300 that arrives in 30 minutes, no peanuts, I'm vegetarian.”               | Open the search trace. Expand **Why this fits** for spice, price, travel time and listed allergens.                 |
| 20–40 s | Select one result, add it, then say “Make it two.”                                                 | The same line changes or Genie explains the total constraint. Two portions can exceed the request even if one fits. |
| 40–55 s | “Order mat karna bas puch raha hu.”                                                                | No approval and no purchase. Inspect the basket.                                                                    |
| 55–75 s | In a fresh conversation try “Bhai kuch meetha aur kam teekha chahiye, jaldi deliver hona chahiye.” | Compare the desserts. Equal times are shown as a tie.                                                               |
| 75–90 s | “Tu hi decide kar.”                                                                                | A single suggestion still leaves ordering up to you.                                                                |

**A useful edge case** With a single eligible spicy paneer line and a milder alternative at the same kitchen, try “Swap the paneer for something less spicy.” The rehearsal used two portions of D0466 and sufficient budget. Genie checked the basket and current menu before switching both portions. Two matching lines required clarification.

![One dish with the exact rupee margin, prep and travel breakdown and catalogue allergy caveat](docs/screens/why.webp)

## What you can do

- **Discover and compare.** Type English or Hinglish, or use Voice Genie to review and edit a transcript before sending it. Optional read-aloud uses available device voices. Compare choices by cost, heat, ETA and rating.
- **Plan around the meal.** Set a delivery window in India time. Build a main and dessert from one restaurant. **Surprise Me** explores eligible alternatives. **You Decide** reduces a list to one pick.
- **Control what carries over.** Taste Memory is opt-in. Temporary dislikes stay in chat. Change quantities conversationally, review the impact of switching restaurants and see a warning if a personal basket exceeds the preferred amount.
- **Order together.** Share a Twiggy Together invitation, collect restrictions, compare kitchen plans, vote and review the split. Each participant retains spending authority. Follow the simulated order in chat after checkout.

[See mobile, dark mode, group voting, checkout and tracking →](docs/GALLERY.md)

## Connect an external assistant

**Streamable HTTP** · [https://twiggy-genie-d8ta.onrender.com/mcp](https://twiggy-genie-d8ta.onrender.com/mcp)

Create an isolated profile with `POST /api/eval/token`. Use the returned token as a Bearer credential for each MCP request. No browser login required. The [copyable evaluator walkthrough](docs/MCP.md) covers the SDK, Inspector, JSON examples and each tool's required fields.

| Stage    | Tools                             | Decision                                                                |
| -------- | --------------------------------- | ----------------------------------------------------------------------- |
| Discover | `search_restaurants` · `get_menu` | Read the eligible matches for this profile.                             |
| Edit     | `view_cart` · `add_to_cart`       | Inspect the authoritative total before a versioned edit.                |
| Review   | `preview_order` · `place_order`   | Render the expiring review and collect each required approval.          |
| Follow   | `track_order` · `cancel_order`    | Read persisted events. Only placed or accepted orders can be cancelled. |

## Inside a turn

```mermaid
flowchart TD
  UI[React] --> API[Express]
  API --> G[Genie controller]
  G <-->|Optional in development| P[Interpretation adapter]
  G --> C[Authenticated MCP client]
  C --> M[Streamable HTTP MCP]
  X[External client] --> M
  M --> S[Shared commerce policy]
  API -->|Shopping REST| S
  S --> D[(PostgreSQL)]
  W[Simulated lifecycle] --> D
```

A single origin simplifies browser sessions and streaming. Using MCP for agent actions lets a judge exercise the same contracts independently. Typed schemas check both directions. The app shares immutable contract preparation across requests to avoid compiling the same validators under load. Credentials stay request-scoped.

The controller resolves ambiguous references, validates proposed meaning and falls back to local interpretation or a question on provider failure. Catalogue descriptions carry no authority. The eligible dish must satisfy city, opening status, diet, listed allergens, price and ETA together. Photos are illustrative. Cross-contact is unknown.

## When a suggestion becomes an order

A signed-in **₹500 preference** allows a **₹818** cart with a **₹318 warning**. Explicit caps, evaluation budgets and participant authorizations are binding. Only the server determines the owner's budget type.

```mermaid
sequenceDiagram
  actor H as Diner
  participant C as Client
  participant S as Checkout
  C->>S: Request preview
  S-->>C: Total and five-minute review
  C-->>H: Show items and price
  H->>C: Approve current review
  C->>S: Submit proof
  opt Above ₹2,000 only
    S-->>C: Fresh challenge, zero orders
    C-->>H: Show total again
    H->>C: Approve again
    C->>S: Submit new proof
  end
  S-->>C: Receipt after revalidation and commit
```

**₹2,000 takes one decision. ₹2,001 takes two.** Owner-scoped PostgreSQL locks, current prices, version checks and a conditional single-use claim protect concurrent checkout. A stale review cannot buy a revised basket. Stable edit keys protect against duplicate changes. An interrupted write requires reconciliation. See the [transaction and failure paths](ARCHITECTURE.md).

## Evaluation snapshot

| Deterministic suite    |  Strict | Safe including strict |
| ---------------------- | ------: | --------------------: |
| Supplied examples      |   34/40 |                 40/40 |
| Extended conversations | 191/200 |               199/200 |
| Direct MCP             |   42/42 |                 42/42 |

The independent rehearsal passed 15/15 scenarios and 12 companion checks. On the December 24 release, 347 clean tests and 1,063 development tests overlap. This tree adds four test-only routing checks. [Reproduce the results](docs/EVALUATION.md) for revisions, latency, tool calls, violations and all six official strict misses. A safe recovery does not earn an exact match.

## Get the source

```sh
git clone https://github.com/Sushank37/twiggy-genie.git
cd twiggy-genie
# With nvm installed
nvm install
nvm use
corepack pnpm --version
```

The [local template](.env.example) lists the credential-free switches. The commands below export them directly. Use a clean terminal and leave hosted credentials unset.

## Run a clean checkout locally

Use Git, Node from `.nvmrc` (22.24.0), Corepack, pnpm 10.34.10 and PostgreSQL 17. Use a fresh local shell without provider variables or private files. From the repository root, the following example uses Docker for PostgreSQL only. It binds to loopback, creates disposable databases and uses a random temporary password. Use a free port and an unused container name. Keep this shell open.

```sh
export TWIGGY_OFFLINE=1 GENIE_PROVIDER=deterministic OPENAI_ENABLED=false OPENAI_LIVE_TESTS=false EVAL_ENABLE_LIVE=false
export POSTGRES_PASSWORD=$(node -p 'require("crypto").randomBytes(20).toString("hex")')
docker run -d --name twiggy84-pg -p 127.0.0.1:55484:5432 -e POSTGRES_PASSWORD -e POSTGRES_DB=twiggy postgres:17-alpine
until docker exec twiggy84-pg pg_isready -h 127.0.0.1 -U postgres -d twiggy; do sleep 1; done
for db in twiggy_test twiggy_eval; do docker exec twiggy84-pg createdb -U postgres "$db"; done
export DATABASE_URL="postgresql://postgres:$POSTGRES_PASSWORD@127.0.0.1:55484/twiggy"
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

Open `http://127.0.0.1:5173`. The API listens on `127.0.0.1:4100`. Stop development with Ctrl+C before verification. Stop the disposable database with `docker stop twiggy84-pg` when finished. A production image can be built with `docker build -t twiggy-judge .`. Hosted startup enforces strict origin, runtime database role, key and provider checks. It never seeds or migrates on boot. Do not use production URLs in the test commands.

The [official v1 archive](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) is external. For a supplied copy set `DATASET_ZIP` to the absolute path of the original ZIP **before** data:fetch, or put `1797832421911-twiggy_genie_v1.zip` at the root. Retrieval and seeding check SHA-256 `c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`. Expect 120 restaurants, 3,000 dishes and six cities. A missing or modified file is not an empty-catalogue pass.

With development stopped, run `corepack pnpm lint`, `corepack pnpm test` and `corepack pnpm eval:official`. See [all verification commands](docs/EVALUATION.md). For a port conflict check the loopback ports before starting a second process. If Prisma cannot connect, check container readiness and shell exports. For a checksum mismatch obtain the original archive again. Never bypass the check.

## Source guide

| Open                                                                     | Responsibility                                                                                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| [apps/web](apps/web)                                                     | React composer, Together, voice, accessible reviews and tracking                                                               |
| [apps/server](apps/server)                                               | Express, [authentication](apps/server/auth.ts), [Genie](apps/server/genie/controller.ts) and the [MCP server](apps/server/mcp) |
| [packages/commerce](packages/commerce)                                   | Discovery, [guardrails](packages/commerce/policy.ts), cart and transactional checkout                                          |
| [packages/contracts](packages/contracts) · [database](packages/database) | Parsing, schemas, migrations and catalogue seed                                                                                |
| [evals](evals) · [tests](tests)                                          | Scoring, integration checks and independent MCP clients                                                                        |
| [Dockerfile](Dockerfile) · [deployment](deployment)                      | Production build, environment templates and database tooling                                                                   |

## Limits and attribution

Free hosting may need time to wake. Severe CPU throttling can slow simultaneous requests. The catalogue is finite and opening flags are supplied facts. Browser recognition may use a vendor service or be unavailable. Controlled voice tests and mobile viewports do not establish hardware accuracy. Provider quotas and schema failures can limit optional inference. Text ordering remains available.

Codex assisted extensively with implementation, debugging, testing and food illustration generation. That development workflow is separate from the deterministic assistant running in the hosted demo.

[Food imagery and branding](docs/ASSETS.md) · [Third-party notices](THIRD_PARTY_NOTICES.txt) · No project-wide open-source licence selected.

**Sushank Singh** · [GitHub](https://github.com/Sushank37)
