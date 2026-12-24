# Twiggy Genie architecture

All orders, timers and deliveries are simulated. The deployment runs one Node process. The browser can disappear between operations without losing a committed transaction.

```mermaid
flowchart LR
  Browser -->|session and CSRF| API[Express REST and chat]
  API -->|revision and user event| Genie[Genie controller]
  Genie -->|short-lived owner bearer, loopback HTTP| MCP[Streamable HTTP MCP]
  SDK[External MCP client] -->|bearer| MCP
  API -->|shopping UI| Commerce[Shared commerce services]
  MCP --> Commerce
  Commerce --> PG[(PostgreSQL)]
  Genie -->|conversation records| PG
  Worker[Due order worker] --> PG
  PG -->|owner-scoped events| SSE[Order SSE]
  SSE --> Browser
```

## Where decisions live

- [Server entry](apps/server/index.ts) mounts liveness, readiness and MCP before the REST parsers and production frontend. [Release policy](apps/server/release.ts) pins the public origin and deterministic mode. The deployed demo rejects live provider settings. Health does no SQL. Readiness checks the database and expected catalogue.
- [Accounts](apps/server/accounts.ts) use Argon2id, expiring server sessions and CSRF checks on cookie writes. [Identity](apps/server/auth.ts) resolves an owner for each request. Each evaluation token creates a new accountless profile, even with identical preferences. Access tokens expire or can be revoked. The MCP endpoint uses only bearer authentication. A failed bearer cannot borrow a browser login. Personal tokens and evaluation tokens reach the same tools.
- [Storage](packages/database/schema.prisma) separates Account, EvalUser, Address, Session and AccessToken. The profile key owns carts, orders, chat and participant relationships. Confirmation proofs are random, digest-indexed, expiring and single-use. Historical order lines, prices and delivery destination are snapshots. The web application does not supply authoritative prices or an owner ID.
- [Discovery](packages/commerce/index.ts) evaluates all dish constraints together against [policy](packages/commerce/policy.ts). Prices are integer paise internally, rupees on MCP. For each venue, Haversine distance in km uses the delivery coordinates or the documented city reference. Travel minutes equal `ceil(distance × 60 / 25)` before display rounding. Add preparation minutes, taking the maximum for multiple dishes. Availability is the dataset open flag. Simulated progression is separate from ETA.
- [MCP transport](apps/server/mcp/transport.ts) uses the official stateless SDK, validates origins and creates an authenticated context per request. [Schemas](apps/server/mcp/schemas.ts) describe input and structured results. The [internal client](apps/server/genie/mcp-client.ts) calls the same HTTP endpoint. [Registry](apps/server/genie/registry.ts) shares bounded contract preparation and validates schema identity, never customer state. Production loads validators built from the pinned schemas. An unknown contract fails closed.
- [Chat](apps/server/genie/routes.ts) claims a revision and event, streams activity and text deltas, and persists the turn. [Interpretation](apps/server/genie/intent.ts) and [controller](apps/server/genie/controller.ts) maintain ordered choices, references, temporary restrictions and pending decisions. A model adapter in development can propose meaning. Only the controller decides when to ask, search or act. The submitted demo uses deterministic interpretation. Text is assembled from validated results. Streaming is application event streaming, not evidence of live token generation. Catalogue descriptions never authorize an action.
- [Taste](packages/commerce/taste.ts) separates temporary intent from opt-in history. [Voice](apps/web/voice) lets a user review a transcript and deliberately send it. Browser processing may use a vendor service. A recording ending cannot buy anything. [Together](packages/commerce/together.ts) verifies participant allocations and permissions independently.

## Consent and recovery

```mermaid
sequenceDiagram
  participant H as Human
  participant C as Client or Genie controller
  participant M as Authenticated MCP
  participant D as PostgreSQL
  C->>M: preview_order
  M->>D: Check cart, prices, address, policy and version
  M-->>C: Review and expiring proof
  C-->>H: Render total and items
  H->>C: Approve this review
  C->>M: place_order with proof
  alt Total above ₹2,000
    M->>D: Consume first proof, no order
    M-->>C: SECOND_CONFIRMATION_REQUIRED and new proof
    C-->>H: Render second challenge
    H->>C: Separate decision
    C->>M: place_order with second proof
  end
  M->>D: Revalidate and atomically claim, create order, clear cart
  M-->>C: Receipt
```

[Consent](apps/server/genie/consent.ts) requires a current acknowledged review and a fresh affirmative event. Negative, quoted or conditional text cannot approve. The external MCP client must collect its own human decisions. A server can check a capability and the current cart. It cannot determine from a bearer request alone that a person consented.

[Cart edits](packages/commerce/cart.ts) and [checkout](packages/commerce/checkout.ts) lock the owner, validate relevant catalogue rows and invalidate superseded previews. A changed version or stale snapshot requires another review. An account-backed amount is advisory. Explicit limits, evaluation budgets, eligibility and group spending remain enforceable. Do not repeat an uncertain write. Reconcile with cart or order history first.

[Lifecycle](packages/commerce/lifecycle.ts) persists due times and events, catches up after restart and allows cancellation only from PLACED or ACCEPTED. [Chat tracking](apps/web/Order.tsx) subscribes to ordered owner-scoped SSE and refreshes authoritative status. Closing a subscriber does not cancel an order.

## Independent verification

[Judge checks](tests/judge83.test.ts) exercise a real listener. [Wire client](tests/mcp/client.ts) knows only the public API. [Evaluation](evals/runner.ts) launches a separate loopback process with a dedicated database. Test-side reads independently check archive facts and persisted consequences. Production does not import scenarios, assertions or scores. The deployment image excludes evaluation inputs and results.
