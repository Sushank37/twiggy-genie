# Connect a Model Context Protocol client

Use Streamable HTTP at `https://twiggy-genie-d8ta.onrender.com/mcp`. No account or sign-in cookie is required for evaluation. Supply a new temporary bearer for each profile. A free service waking from inactivity may need time. Check `/healthz` for process liveness and `/readyz` separately for database readiness.

In a private shell with tracing off, use Node 22 and curl. This keeps the credential out of command history and printed output. The POST creates a fresh evaluation identity, including when repeated with identical JSON. Tokens last one hour. Replace the origin with `http://127.0.0.1:4100` for local checks.

```sh
origin=https://twiggy-genie-d8ta.onrender.com
token=$(curl -fsS "$origin/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' |
  node -pe 'const x=JSON.parse(require("fs").readFileSync(0,"utf8")); if(!x.token) throw Error("issuance"); x.token')
test -n "$token"
```

In a trusted MCP client use `Authorization: Bearer <temporary token>` on every request. Keep credentials out of URLs, screenshots and reports. For Inspector install the pinned dependencies from the README, run `corepack pnpm exec mcp-inspector`, open its private local link, select **Streamable HTTP**, enter the endpoint, add the Authorization header in the authentication settings and connect. On macOS `printf %s "$token" | pbcopy` can transfer the value privately on a trusted device. Clear the clipboard and `unset token` after use. Choose **Tools → List Tools**. The automatic local alternative `corepack pnpm test:inspector` uses the official CLI with disposable credentials. A write in the following example is deliberate and simulated.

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

## Contract at a glance

[Start the app and install dependencies](../README.md#run-a-clean-checkout-locally) before running Inspector locally. [Zod definitions](../apps/server/mcp/schemas.ts) are the source for both sides of the wire. The official SDK negotiates a protocol version at initialize. List tools, validate their schemas and call them by name over the same HTTP endpoint. REST paths for the eight names are unnecessary. The Genie controller is another client of this server.

Every row needs the owner bearer. The JSON above is a sequence of individual inputs. Use the actual IDs returned for your city. In particular, confirm the venue and price before editing. A new token starts a different basket. Do not paste the credential into a chat.

| Tool               | Required and optional fields                                                                                                                                                          | Effect and structured result                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| search_restaurants | No fields required. Supports query, cuisine, veg, min_rating, limit, cursor and restrictions below.                                                                                   | Read. restaurants with matching dishes, total, limit, next_cursor and reasons.                                                                             |
| get_menu           | restaurant_id plus optional search filters                                                                                                                                            | Read. Same envelope for one venue. Check is_open, prep_minutes, travel_minutes and eta_minutes.                                                            |
| add_to_cart        | dish_id for a normal edit. Optional operation (add, set, remove, swap), quantity (1–50, default 1), replace_dish_id for swap, constraints, expected_cart_version and idempotency_key. | Write only on explicit instruction. Returns versioned basket. See special operations below.                                                                |
| view_cart          | {}                                                                                                                                                                                    | Read. cart_id, version, restaurant, items with unit_inr and line_inr, total_inr, address summary, constraints, eta_minutes, reasons and checkout_eligible. |
| preview_order      | {}                                                                                                                                                                                    | Creates a review for the current cart. Basket plus confirmation_id, expires_at, stage, instruction and requires_second_confirmation. No purchase.          |
| place_order        | confirmation_id only                                                                                                                                                                  | Consumes an approved review. Returns a new stage-two challenge or a receipt with order_id, status, items, total_inr, events, eta_minutes and can_cancel.   |
| track_order        | order_id                                                                                                                                                                              | Read the owner's receipt.                                                                                                                                  |
| cancel_order       | order_id and optional reason (1–240 characters)                                                                                                                                       | Owner-authorized cancellation. Receipt plus cancelled. Check can_cancel at execution.                                                                      |

Restrictions are diet, exclude_allergens, max_price, under_price, max_eta_minutes, deliver_by (UTC ISO), min_spice and max_spice. Pass at the top level for discovery, nested in constraints for supported edits. Search caps are per match, edit caps apply to the whole cart. A tighter request cannot relax stored restrictions.

For advanced edits supply operation, expected_cart_version and a fresh idempotency_key for each new decision. Keep the key stable across a retry of that decision. The other required inputs are:

- **clear** needs a prior decision to remove everything. **limit** takes max_price. **deadline** takes deliver_by or explicit null to remove it.
- **switch** requires the returned proposal, dish_id and quantity after explicit replacement review. **reorder** needs order_id and an empty cart. **meal** takes 1–6 items with dish_id, quantity and expected_unit_inr. A replacement proposal may also be required. Prices are checked on the server.
- For **retain**, supply dish_id to keep only that existing line. Set requires quantity. Swap replaces replace_dish_id with dish_id. Remove takes neither quantity nor constraints. For a normal edit, read version first and fill it in, for example `{"operation":"set","dish_id":"D2114","quantity":1,"expected_cart_version":1,"idempotency_key":"demo-set-01"}`. A stale version requires a fresh read. A conflict such as `BUDGET_EXCEEDED` or `ALLERGEN_CONFLICT` means the proposed edit was rejected. Never replay placement on an uncertain response.

[Independent SDK exercise](../tests/mcp/client.ts) · [Transport](../apps/server/mcp/transport.ts) · [Consent sequence](../ARCHITECTURE.md#consent-and-recovery)
