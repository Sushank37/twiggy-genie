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

## Storage and identity

**Design objective.** Let a human, a conversational client and an independent SDK client operate on the same cart with the same rules. React renders events. Express owns HTTP boundaries. TypeScript and Zod connect static types with runtime validation. PostgreSQL stores authoritative state and enforces relational constraints through [versioned migrations](packages/database/migrations). The diagram shows selected ownership paths, omitting indexes and secondary references.

```mermaid
erDiagram
  Account |o--|| EvalUser : backs
  EvalUser ||--o{ AccessToken : authenticates
  EvalUser ||--o| Cart : owns
  Cart ||--o{ CartItem : holds
  Dish ||--o{ CartItem : quotes
  Restaurant ||--o{ Dish : lists
  Cart ||--o{ OrderConfirmation : binds
  EvalUser ||--o{ Order : owns
  Order ||--|{ OrderItem : snapshots
  Order ||--|{ OrderStatusEvent : records
  EvalUser ||--o{ Conversation : owns
  Conversation ||--o{ GenieMessage : contains
```

Session rotation revokes the previous digest before assigning a fresh random 24-hour cookie. Production sets Secure, HttpOnly, Strict SameSite and a host-only name. Cookie writes additionally need CSRF validation. Server revocation and expiry survive restarts. `POST /api/eval/token` stores a digest with a one-hour lifetime. The evaluation bearer is returned only on issue. A registered owner may instead create and revoke personal tokens. A pending conversational approval is distinct from any of these credentials.

## One authenticated search

```mermaid
sequenceDiagram
  participant G as Genie
  participant A as Identity
  participant C as SDK client
  participant M as MCP server
  participant S as Commerce
  G->>A: Request short-lived owner credential
  G->>C: Start isolated turn
  C->>M: Initialize with bearer
  opt Contract due for refresh
    C->>M: Authenticated tools/list
    M-->>C: Eight descriptions and schema pairs
    C->>C: Check immutable contract
  end
  C->>M: tools/call search_restaurants
  M->>S: Resolved owner and validated input
  S-->>M: Eligible catalogue projection
  M-->>C: Typed result or domain error
  C-->>G: Checked response
```

Genie issues a 90-second credential for a turn. The server still authenticates each HTTP request. A request's identity, SDK client, conversations and basket are never shared through the registry. [Tools](apps/server/mcp/tools.ts) validate inputs and project response fields. [Build-time validators](apps/server/mcp/build-validators.ts) move expensive AJV work out of the first production request. A shared in-flight promise prevents simultaneous initializations duplicating the same work. After 60 seconds the registry refreshes the authenticated declaration. A changed signature or unknown output schema stops execution. A failed load releases the in-flight slot. Fresh HTTP connections avoid carrying an idle socket across expensive preparation, at the cost of extra connection setup. An HTTP success can still contain a tool error.

## Interpretation and ranking

```mermaid
flowchart TD
  T[Turn and saved context] --> A{Pending decision or explicit control?}
  A -->|Yes| C[Controller and consent checks]
  A -->|No| I[Parse language and evidence]
  I --> S{Eligible optional interpretation?}
  S -->|No| V[Validated frame]
  S -->|Yes| P[Structured proposal]
  P -->|Valid| V
  P -->|Failure| F[Local recovery or focused question]
  V --> C
  F --> C
  C --> R[Ask, answer or call authenticated MCP]
```

[Controller](apps/server/genie/controller.ts) keeps ordered references, rejected families, timing, active filters and pending edits separate from permanent preferences. A unique user event and conversation revision prevent overlapping turn claims. A vague “make it two” needs a target. One matching line can be repriced. Two plausible lines need a question. A decline takes precedence over approval. An unavailable model cannot consent.

[Provider selection](apps/server/genie/providers/index.ts) supports deterministic, Gemini function proposals, OpenAI structured responses and a configured auto primary. Auto selects a configured engine. It does not compare providers on a turn. Only eligible frames reach an adapter. [Reconciliation](apps/server/genie/providers/proposal.ts) can accept a clarification or literal read target and retains locally supported filters. Models receive no commerce credentials. A catalogue description has no path to change an owner, budget or operation. Responses use actual tool data. [Selective rehearsal](tests/selective.ts) is only a local test injection.

The optional [OpenAI ledger](apps/server/genie/providers/openai/ledger.ts) uses a database lock, a unique event key and pre-dispatch reservations. Limits apply across the database, per authenticated owner and per request. Uncertain usage stays charged conservatively. [Pricing](apps/server/genie/providers/openai/config.ts) fails closed after expiry. Separate databases do not share this allowance. The release forbids enabling either provider.

```mermaid
flowchart TD
  Q[Merge active and requested restrictions] --> D[Authenticated search or menu]
  D --> E{Same dish meets all requirements?}
  E -->|No| X[Exclude and consider remaining matches]
  E -->|Yes| L[Validate quantity, time and price]
  L --> R[Rank by requested priority]
  R --> B[Break ties and diversify families]
  B --> H[Explain using the displayed facts]
  X -->|None left| K[Explain the conflict or clarify]
```

Vegetarian requires a vegetarian item. Jain additionally requires the Jain flag. Eggetarian permits vegetarian and egg. Non-vegetarian still obeys all exclusions. New allergen disclosures add to stored ones. Absence from a list is no medical guarantee. `under_price` is strict. `max_price` includes equality. Recheck price times quantity and the entire cart before committing. A suggested amount on a personal profile can influence ranking without vetoing an otherwise authorized order.

[Ranking](apps/server/genie/ranking.ts) uses [food families](apps/server/genie/food.ts) for inferred categories. These do not establish allergens. [Time interpretation](apps/server/genie/temporal.ts) distinguishes speed preference from a hard arrival time. Resolve India-time windows against the clock and pass absolute deadlines as UTC. Preserve a deadline on an ambiguous speed correction. Compare current time plus ETA again before committing. Posted hours are informational. [Taste service](packages/commerce/taste.ts) separates explicit saves and consent to learn. Current-chat evidence does not imply permission to read private history.

## Writes and two independent decisions

[Owner locking](packages/commerce/core.ts) uses a transaction and a row lock. Cart code takes shared locks on authoritative dish and restaurant rows. This serializes one owner's edits while different owners can proceed independently. A version mismatch is an optimistic conflict. The server checks an operation key to recognize a repeated edit. Switching venues requires the current replacement proposal, version and explicit agreement. All replacement lines succeed together or the old cart survives.

For a standard total, follow the main path in [Consent and recovery](#consent-and-recovery) above. The larger-order path has a separate commit point:

```mermaid
sequenceDiagram
  actor H as Diner
  participant G as Genie
  participant S as Checkout
  H->>G: Approve acknowledged ₹2,001 preview
  G->>S: Submit stage one
  S->>S: Consume proof and create fresh challenge
  S-->>G: Stage two, zero orders
  G-->>H: Display the total again
  alt User stops or review expires
    G-->>H: No second submission
  else New affirmative event
    H->>G: Approve acknowledged stage two
    G->>S: Submit second proof
    S->>S: Check binding, claim and commit once
    S-->>G: Receipt
  end
```

[place](packages/commerce/checkout.ts) recomputes the quotation, checks binding and expiry, conditionally consumes only an unused proof and snapshots order details. The final transaction includes the first status event and cart reset. An invalidated price binding stays invalid even if a price later changes back. Duplicate approval is rejected. Reconcile an uncertain response from authoritative reads before another decision.

## Events, voice and shared meals

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED
  ACCEPTED --> PREPARING
  PREPARING --> OUT_FOR_DELIVERY
  OUT_FOR_DELIVERY --> DELIVERED
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  CANCELLED --> [*]
  DELIVERED --> [*]
```

The [process entry](apps/server/main.ts) starts order recovery. Persisted due times support catch-up without a browser. Reconnect with event IDs for order SSE. Chat deltas, sanitized tool progress and the completed message are separate from order events. A streaming interruption is not a cancellation.

Voice captures only after a user gesture. Stop or discard ends capture. The browser may process speech externally. Editable text enters the ordinary message path only on submission. Synthesis reads selected public facts and stops before capture. A voice approval still needs deliberate review of the current transcript and order.

```mermaid
sequenceDiagram
  participant H as Host
  participant T as Together service
  participant P as Participant
  H->>T: Create table and share invitation
  P->>T: Join and set personal restrictions
  T-->>H: Eligible allocations and split
  P->>T: Vote and review share
  H->>T: Apply versioned plan
  T-->>P: New shared state
  P->>T: Approve own current share
  H->>T: Request review when ready
  T->>T: Recheck membership, amounts and eligibility
```

[Table routes](apps/server/together.ts) and [service](packages/commerce/together.ts) bind group state to seats, versioned events and independent authorizations. An edit can invalidate readiness. Voting cannot authorize another person's portion. These collaborative UI operations do not add public MCP tools.

## Deployment and limits

```mermaid
flowchart TD
  Browser[Browser or SDK] -->|HTTPS| Edge[Render Singapore]
  Edge --> App[Docker web process]
  App --> Static[Vite assets]
  App --> API[Express and internal MCP]
  API --> DB[(Neon PostgreSQL 17)]
  Check[External monitor] -->|healthz| Edge
```

[Docker](Dockerfile) packages the client, production dependencies, server and validators. The same origin avoids cross-site cookie complexity. Schema migration and dataset import are explicit operator actions. Liveness does no database work. Readiness can fail independently. Rate limits, body bounds and validation guard public inputs. A single small process can queue work under severe CPU limits. Process-local admission limits and event coordination would need a shared design before horizontal scaling. Investigate that and improve ambiguous-language resolution against fresh tests before changing deployment or inference policy.

[Reproduction and known misses](docs/EVALUATION.md) · [Explore the interface](docs/GALLERY.md)
