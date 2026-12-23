import { useExpired } from "./useExpired";
import { ArrowRightLeft, ShieldAlert, Wallet, ListFilter } from "lucide-react";
import type { CardData } from "../server/genie/state";
import { FoodImage } from "./Brand";
import { money, allergensText } from "./format";
import "./transaction.css";

type Props = {
  data: CardData;
  last: boolean;
  busy: boolean;
  version?: number;
  budget?: number;
  send: (text: string, button: boolean) => void;
  profile: () => void;
};
export function TransactionCard({
  data: p,
  last,
  busy,
  version,
  budget,
  send,
  profile,
}: Props) {
  const expired = useExpired(last ? p.expires : undefined);
  const updated =
    p.kind === "budget" &&
    p.request !== undefined &&
    p.request === budget &&
    version === p.version + 1;
  const stale = version !== undefined && version !== p.version && !updated;
  const line = (x: CardData["items"][number]) => (
    <div className="tx-line" key={x.dish_id}>
      <FoodImage name={x.name} />
      <span>
        {x.quantity} × {x.name}
      </span>
      <strong>{money(x.line_inr)}</strong>
    </div>
  );
  const action = (label: string, text = label) => (
    <button type="button" disabled={busy} onClick={() => send(text, true)}>
      {label}
    </button>
  );
  const options = () => {
    switch (p.kind) {
      case "clear":
        return (
          <>
            {action("Clear cart", "Confirm clearing cart")}
            {action("Keep items")}
          </>
        );
      case "switch":
        return (
          <>
            {action("Switch restaurant")}
            {action("Keep current cart")}
          </>
        );
      case "budget":
        return (
          <>
            {p.lower !== null && action("Keep affordable quantity")}
            {action("Find alternatives")}
            {p.request === undefined ? (
              action("Review budget")
            ) : p.request <= (budget ?? p.profileBudget) ? (
              action("Resume change")
            ) : (
              <button type="button" disabled={busy} onClick={profile}>
                Review budget
              </button>
            )}
            {action("Cancel change")}
          </>
        );
      case "allergy":
        return (
          <>
            {action("Find eligible alternatives")}
            {action("Review cart")}
            {action("Review restrictions")}
          </>
        );
      case "line":
        return (
          <>
            {p.items.map((i, j) => (
              <button
                key={i.dish_id}
                disabled={busy}
                onClick={() => send("Option " + (j + 1), true)}
              >
                {i.name} · {money(i.line_inr)}
              </button>
            ))}
            {action("Cancel change")}
          </>
        );
      default:
        return action("Cancel change");
    }
  };
  const Icon =
    p.kind === "switch"
      ? ArrowRightLeft
      : p.kind === "budget"
        ? Wallet
        : p.kind === "allergy"
          ? ShieldAlert
          : ListFilter;
  const title = {
    clear: "Clear your personal cart?",
    switch: "Replace your entire cart?",
    budget: updated ? "Budget saved · review change" : "Over your limit",
    allergy: "Allergen conflict",
    quantity: "Choose a quantity",
    line: "Which cart item?",
    replacement: "Choose a replacement",
  }[p.kind];
  return (
    <section
      className={"transaction g-card" + (p.kind === "budget" ? " warning" : "")}
      aria-label={title}
    >
      <h3>
        <Icon size={19} />
        {title}
      </h3>
      {p.kind === "clear" && (
        <>
          {p.items.map(line)}
          <div className="tx-total">Remove all · {money(p.total)}</div>
        </>
      )}
      {p.kind === "switch" && (
        <>
          <div className="tx-caption">
            Remove all · {p.source} · {money(p.total)}
          </div>
          {p.items.map(line)}
          <div className="tx-caption">New cart · {p.target}</div>
          {line(p.item)}
          <div className="tx-total">
            New total {money(p.item.line_inr)} ·{" "}
            {money(Math.abs(p.item.line_inr - p.total))}{" "}
            {p.item.line_inr === p.total
              ? "difference"
              : p.item.line_inr > p.total
                ? "more"
                : "less"}
          </div>
        </>
      )}
      {p.kind === "budget" && (
        <>
          {line(p.item)}
          <div>
            {money(p.item.unit_inr)} each · {money(p.proposed)} cart total ·{" "}
            {money(p.cap)} {updated ? "previous limit" : "limit"}
          </div>
          {updated ? (
            <strong>Current budget · {money(budget!)}</strong>
          ) : (
            <strong>{money(p.gap)} over budget</strong>
          )}
          <p>
            {updated
              ? "Your quantity has not changed. Resume to check the cart again."
              : p.lower
                ? "Affordable quantity · " + p.lower
                : "No full portion fits this cart."}
          </p>
          {!updated && p.request !== undefined && (
            <p>Requested limit · {money(p.request)}</p>
          )}
          <small>
            Saving in Profile affects future orders. Existing cart limits still
            apply.
          </small>
        </>
      )}
      {p.kind === "allergy" && (
        <>
          {line(p.item)}
          <strong>Listed and excluded · {allergensText(p.excluded)}</strong>
          <p>Cross-contact information is unavailable.</p>
        </>
      )}
      {last &&
        (expired || stale ? (
          <p role="status">
            {expired ? "This change expired." : "Your cart has changed."}{" "}
            Request a new change.
          </p>
        ) : (
          <div className="tx-actions" aria-busy={busy}>
            {options()}
          </div>
        ))}
    </section>
  );
}
