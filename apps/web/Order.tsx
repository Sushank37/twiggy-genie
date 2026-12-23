import {
  money,
  minutes,
  allergensText,
  diet,
  expiry,
  orderStatus,
} from "./format";
import { useEffect, useState } from "react";
import type { Order, Card } from "../server/genie/state";
import { api, sessionHeaders, type Basket } from "./client";
import { FoodImage, BudgetIndicator, Milestone } from "./Brand";
import type { Send } from "./Home";
import { Quantity } from "./Results";
import { ReviewTitle, Timeline } from "./Timeline";
import { Trash2 } from "lucide-react";
import { Arrival } from "./Arrival";
import { estimate } from "@twiggy/contracts/options";
import { serverNow } from "./client";
export function Approval({
  card,
  active,
  ack,
  send,
}: {
  card: Card;
  active: boolean;
  ack?: string;
  send: Send;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  const missed = !estimate(
    card.eta_minutes,
    card.constraints.deliver_by,
    serverNow(),
  ).fits;
  const countdown = expiry(card.expires_at, now);
  return (
    <section
      data-render={active && countdown ? card.renderId : undefined}
      className={"g-card g-preview " + (card.stage === 2 ? "high" : "")}
    >
      <ReviewTitle
        stage={card.stage}
        double={card.requires_second_confirmation}
      />
      <h3>{card.restaurant?.name}</h3>
      {card.preferred_budget_inr !== undefined && (
        <BudgetIndicator
          total={card.total_inr}
          cap={card.budget_inr}
          preferred={card.preferred_budget_inr}
        />
      )}
      {card.items.map((i) => (
        <div className="g-between" key={i.dish_id}>
          <FoodImage name={i.name} />
          <span className="grow">
            {i.quantity} × {i.name} · {money(i.unit_inr)}
            <small>
              {diet(i.veg_type)} ·{" "}
              {allergensText(i.allergens) || "No allergens listed"}
            </small>
          </span>
          <b>{money(i.line_inr)}</b>
        </div>
      ))}
      <p>
        {card.address.label} · {card.address.city} · {minutes(card.eta_minutes)}
      </p>
      <p>
        {diet(card.diet)} · Exclusions ·{" "}
        {allergensText([
          ...new Set(
            card.allergens.concat(card.constraints.exclude_allergens ?? []),
          ),
        ]) || "None"}
      </p>
      <div className="g-between">
        <strong>Payable</strong>
        <strong>{money(card.total_inr)}</strong>
      </div>
      {active && (
        <Arrival
          eta={card.eta_minutes}
          deadline={card.constraints.deliver_by}
        />
      )}
      {active && missed ? (
        <div role="status">
          This estimate no longer fits. Your cart is saved.{" "}
          <button onClick={() => send("Find faster options", true)}>
            Find faster options
          </button>{" "}
          <button onClick={() => send("Remove delivery deadline", true)}>
            Remove delivery deadline
          </button>
        </div>
      ) : active && countdown ? (
        <>
          <small>
            Simulation · No payment · Expires in <b>{countdown}</b>
          </small>
          <div className="g-actions">
            <button
              className="g-main"
              disabled={!ack}
              onClick={() => send("Confirm", true)}
            >
              {card.stage === 2
                ? "Confirm again"
                : card.requires_second_confirmation
                  ? "Approve first step"
                  : "Confirm order"}{" "}
              · {money(card.total_inr)}
            </button>
            <button onClick={() => send("Not yet", true)}>
              {card.stage === 2 || card.requires_second_confirmation
                ? "Cancel & edit"
                : "Back to edit"}
            </button>
          </div>
        </>
      ) : active ? (
        <div role="status">
          Review expired.{" "}
          <button onClick={() => send("Review order", true)}>
            Request a fresh review
          </button>
        </div>
      ) : (
        <small>Previous review</small>
      )}
    </section>
  );
}

export function useTracking(
  id: string | undefined,
  path: string | undefined,
  csrf: string,
  revision?: number,
) {
  const [order, track] = useState<Order>(),
    [pending, set] = useState(false);
  useEffect(() => {
    track(undefined);
    set(false);
    if (!id || !path) return;
    const controller = new AbortController();
    const signal = controller.signal;
    let cursor = 0;
    async function follow() {
      while (!signal.aborted) {
        try {
          const fresh = await api<Order>(path + "/status");
          if (signal.aborted || fresh.order_id !== id) return;
          track(fresh);
          set(false);
          cursor = Math.max(cursor, ...fresh.events.map((e) => e.id));
          if (["DELIVERED", "CANCELLED"].includes(fresh.status)) return;
          const stream = await fetch(
            "/api/orders/" + id + "/events?after=" + cursor,
            { headers: sessionHeaders(csrf), signal },
          );
          if (!stream.ok || !stream.body) throw Error();
          const reader = stream.body
            .pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "";
          while (!signal.aborted) {
            const { done, value } = await reader.read();
            if (done) throw Error();
            buffer += value;
            const parts = buffer.split("\n\n");
            buffer = parts.pop() ?? "";
            if (
              parts.some(
                (line) => Number(line.match(/^id: (\d+)/m)?.[1]) > cursor,
              )
            ) {
              await reader.cancel();
              break;
            }
          }
        } catch {
          if (signal.aborted) return;
          set(true);
          await new Promise((r) => setTimeout(r, 2500));
        }
      }
    }
    void follow();
    return () => controller.abort();
  }, [id, path, csrf, revision]);
  return { order, pending };
}
export function Status({
  order,
  send,
  active,
  orders,
}: {
  orders?: () => void;
  order: Order;
  send: Send;
  active: boolean;
}) {
  return (
    <section className="g-card tracker" aria-live="polite">
      <Milestone status={order.status} />
      <small>Simulated delivery · {order.order_id.slice(0, 8)}</small>
      <h3>
        {order.restaurant.name} · {money(order.total_inr)}
      </h3>
      <p>
        {orderStatus(order.status)} · Estimated delivery{" "}
        {minutes(order.eta_minutes)}
      </p>
      {order.items.map((i) => (
        <p key={i.dish_id}>
          {i.quantity} × {i.name}
        </p>
      ))}
      {order.address && (
        <p>
          {order.address.label} · {order.address.city}
        </p>
      )}
      <Timeline
        status={order.status}
        events={order.events.map((e) => ({
          status: e.status,
          createdAt: e.created_at,
        }))}
      />
      {orders && order.status === "DELIVERED" && (
        <button onClick={orders}>Reorder from Orders</button>
      )}
      {!order.can_cancel && order.status !== "CANCELLED" && (
        <small>Cancellation closed</small>
      )}
      {active && order.can_cancel && (
        <button onClick={() => send("Cancel order", true)}>Cancel order</button>
      )}
    </section>
  );
}
export function LiveCart({
  cart,
  send,
  busy,
  open,
  reviewing,
}: {
  reviewing: boolean;
  cart: Basket;
  send: Send;
  busy: boolean;
  open: () => void;
}) {
  return (
    <aside className="live">
      <div className="row">
        <h2>Your cart</h2>
        <button onClick={open}>Details</button>
      </div>
      <h3>{cart.restaurant?.name}</h3>
      {cart.items.map((i) => (
        <div key={i.dish_id} className="blockRow">
          <div className="row">
            <FoodImage name={i.name} />
            <b className="grow">{i.name}</b>
            <b>{money(i.line_inr)}</b>
          </div>
          <div className="row">
            <Quantity
              quantity={i.quantity}
              id={i.dish_id}
              name={i.name}
              send={send}
              busy={busy}
            />
            <button
              disabled={busy}
              aria-label={"Remove " + i.name}
              onClick={() => send("Remove " + i.dish_id, true)}
            >
              <Trash2 />
            </button>
          </div>
        </div>
      ))}
      <div className="row">
        <h3>Payable</h3>
        <strong>{money(cart.total_inr)}</strong>
      </div>
      <BudgetIndicator
        total={cart.total_inr}
        cap={cart.budget_inr}
        preferred={cart.preferred_budget_inr}
      />
      <p>
        {cart.address.label} · {cart.address.city} · {minutes(cart.eta_minutes)}
      </p>
      <Arrival eta={cart.eta_minutes} deadline={cart.constraints.deliver_by} />
      {cart.constraints.deliver_by && (
        <button
          disabled={busy}
          onClick={() => send("Remove delivery deadline", true)}
        >
          Remove delivery deadline
        </button>
      )}
      {!reviewing && (
        <button
          className="primary"
          disabled={busy || !!cart.reasons.length}
          onClick={() => send("Review order", true)}
        >
          Review order
        </button>
      )}
    </aside>
  );
}
