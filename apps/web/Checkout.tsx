import {
  money,
  minutes,
  expiry,
  diet,
  allergensText,
  orderStatus,
} from "./format";
import { Arrival } from "./Arrival";
import { estimate } from "@twiggy/contracts/options";
import { serverNow } from "./client";
import { ReviewTitle, Timeline } from "./Timeline";
import { FoodImage, BudgetIndicator, Milestone, Mascot } from "./Brand";
import { useEffect, useState } from "react";
import {
  api,
  words,
  type Basket,
  type Preview,
  type Receipt,
  type Problem,
} from "./client";
export function Warning({ error }: { error: Problem }) {
  return (
    <div role="alert" className="warning">
      <b>{words(error.code)}</b>{" "}
      {error.action ??
        (
          {
            RESTAURANT_CLOSED: "Explore other open restaurants.",
            ITEM_UNAVAILABLE: "Refresh the menu for current options.",
            CONNECTION_ERROR:
              "Check the cart and order history when you reconnect.",
            DEADLINE_EXCEEDED:
              "Your cart is saved. Ask Genie to find faster options or change your deadline.",
            CONFIRMATION_EXPIRED: "Open the cart to request a new review.",
            CART_NOT_EMPTY: "Review your cart before reordering.",
          } as Record<string, string>
        )[error.code]}
      {error.shortfall_inr !== undefined && (
        <>
          <div>
            {money(error.proposed_inr!)} proposed · {money(error.budget_inr!)}{" "}
            limit · {money(error.shortfall_inr!)} over
          </div>
          {error.lower_quantity && (
            <div>Try a quantity of {error.lower_quantity}.</div>
          )}
          {error.alternatives?.map((a) => (
            <div key={a.dish_id}>
              Try {a.quantity} × {a.name} · {money(a.total_inr)} total
            </div>
          ))}
        </>
      )}
      {error.items?.map((i) => (
        <div key={i.dish_id}>
          {i.name} · {i.reasons.map(words).join(", ")}
        </div>
      ))}
      {error.code === "CART_CHANGED" &&
        " · Check the updated cart and review again."}
      {error.code === "UNAUTHORIZED" && (
        <button onClick={() => window.location.reload()}>Sign in again</button>
      )}
    </div>
  );
}
export function Bill({
  cart,
  edit,
}: {
  cart: Basket;
  edit?: (path: string, body: object, method: string) => void;
}) {
  if (!cart.items.length)
    return (
      <div className="empty">
        <Mascot />
        <p>Your cart is empty. Add a dish to get started.</p>
      </div>
    );
  return (
    <>
      <h3>{cart.restaurant?.name}</h3>
      {cart.items.map((i) => (
        <div className="blockRow" key={i.dish_id}>
          <div className="row">
            <FoodImage name={i.name} />
            <b className="grow">{i.name}</b>
            <b>{money(i.line_inr)}</b>
          </div>
          <p>
            {i.quantity} × {money(i.unit_inr)} · {diet(i.veg_type)}
            {i.jain_friendly ? " · Jain" : ""} ·{" "}
            {i.allergens.length
              ? "Listed: " + allergensText(i.allergens)
              : "No allergens listed"}
          </p>
          {i.reasons.length > 0 && (
            <div className="warning">{i.reasons.map(words).join(", ")}</div>
          )}
          {edit && (
            <div className="row">
              <div className="qty">
                <button
                  disabled={i.quantity === 1}
                  aria-label={"Decrease " + i.name}
                  onClick={() =>
                    edit(
                      "/cart/items/" + i.dish_id,
                      { quantity: i.quantity - 1 },
                      "PATCH",
                    )
                  }
                >
                  −
                </button>
                {i.quantity}
                <button
                  disabled={i.quantity >= 50}
                  aria-label={"Increase " + i.name}
                  onClick={() =>
                    edit(
                      "/cart/items/" + i.dish_id,
                      { quantity: i.quantity + 1 },
                      "PATCH",
                    )
                  }
                >
                  +
                </button>
              </div>
              <button
                onClick={() => edit("/cart/items/" + i.dish_id, {}, "DELETE")}
              >
                Remove
              </button>
            </div>
          )}
        </div>
      ))}
      {cart.price_changes?.map((c) => (
        <p key={c.dish_id}>
          {c.dish_id} changed from {money(c.old_inr)} to {money(c.new_inr)}
        </p>
      ))}
      <div className="row">
        Subtotal <span>{money(cart.subtotal_inr)}</span>
      </div>
      <div className="row">
        <h3>Payable</h3>
        <h3>{money(cart.total_inr)}</h3>
      </div>
      <BudgetIndicator
        total={cart.total_inr}
        cap={cart.budget_inr}
        preferred={cart.preferred_budget_inr}
      />
      <div className="delivery">
        <b>
          {cart.address.label} · {minutes(cart.eta_minutes)} estimated
        </b>
        <div>
          {cart.address.street}, {cart.address.city}
        </div>
        <p>
          {diet(cart.diet)} ·{" "}
          {cart.allergens.length
            ? "Exclude " + allergensText(cart.allergens)
            : "No profile exclusions"}
        </p>
        <Arrival
          eta={cart.eta_minutes}
          deadline={cart.constraints.deliver_by}
        />
        {!cart.constraints.deliver_by &&
          cart.constraints.max_eta_minutes !== undefined && (
            <p>Within {cart.constraints.max_eta_minutes} min</p>
          )}
      </div>
      {cart.reasons.length > 0 && (
        <div role="alert" className="warning">
          Checkout blocked · {cart.reasons.map(words).join(", ")}
        </div>
      )}
    </>
  );
}
export function Review({
  review,
  place,
  back,
}: {
  review: Preview;
  place: () => void;
  back: () => void;
}) {
  const [time, set] = useState(Date.now());
  const [enabledAt] = useState(
    () => Date.now() + (review.stage === 2 ? 900 : 0),
  );
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const remaining = expiry(review.expires_at, time);
  return (
    <>
      <ReviewTitle
        stage={review.stage}
        double={review.requires_second_confirmation}
      />
      <Bill cart={review} />
      <p>Simulated checkout · No payment taken</p>
      {!estimate(review.eta_minutes, review.constraints.deliver_by, serverNow())
        .fits ? (
        <p role="alert">
          This estimate is too late. Ask Genie to find faster options or change
          your delivery deadline.
        </p>
      ) : remaining ? (
        <>
          <p>Confirmation expires in {remaining}</p>
          <button
            className="primary"
            disabled={time < enabledAt}
            onClick={place}
          >
            {review.stage === 2
              ? "Confirm again"
              : review.requires_second_confirmation
                ? "Confirm amount"
                : "Confirm order"}{" "}
            · {money(review.total_inr)}
          </button>
        </>
      ) : (
        <div role="alert">Confirmation expired. Review again.</div>
      )}
      <button onClick={back}>
        {review.stage === 2 || review.requires_second_confirmation
          ? "Cancel review & edit cart"
          : "Back to cart"}
      </button>
    </>
  );
}
export function Tracking({
  order,
  update,
  cancel,
  reorder,
}: {
  order: Receipt;
  update: (o: Receipt) => void;
  cancel: () => void;
  reorder: () => void;
}) {
  const [live, setLive] = useState("Connecting");
  const terminal = ["DELIVERED", "CANCELLED"].includes(order.status);
  useEffect(() => {
    if (terminal) return;
    let active = true;
    const stream = new EventSource(
      "/api/orders/" +
        order.id +
        "/events?after=" +
        (order.events.at(-1)?.id ?? 0),
    );
    stream.onopen = () => setLive("Live");
    stream.onerror = () => setLive("Reconnecting");
    stream.onmessage = async () => {
      try {
        const current = await api<Receipt>("/orders/" + order.id + "/track");
        if (active) update(current);
      } catch {
        if (active) setLive("Refresh order history to reconnect");
      }
    };
    return () => {
      active = false;
      stream.close();
    };
  }, [order.id, terminal, order.events.length]);
  const address = order.address as { street: string; city: string };
  return (
    <>
      <h2>
        {order.status === "PLACED" ? "Order placed" : order.restaurantName}
      </h2>
      <p>
        Order {order.id.slice(0, 8)} · {order.restaurantName}
      </p>
      <Milestone status={order.status} />
      <div className="delivery" aria-live="polite">
        <b>
          {orderStatus(order.status)} · {terminal ? "Complete" : live}
        </b>
        <p>
          Simulated steps every {order.simulation_step_ms / 1000}s · Estimated
          delivery {minutes(order.etaMinutes)}
        </p>
        <p>
          {address.street}, {address.city}
        </p>
      </div>
      <Timeline status={order.status} events={order.events} />
      {order.items.map((i) => (
        <div key={i.dishId} className="row">
          <FoodImage name={i.name} />
          <span className="grow">
            {i.quantity} × {i.name}
          </span>
          <b>{money(i.line_inr)}</b>
        </div>
      ))}
      <h3>Order total · {money(order.total_inr)}</h3>
      {["PLACED", "ACCEPTED"].includes(order.status) && (
        <button onClick={cancel}>Cancel order</button>
      )}
      <button onClick={reorder}>Reorder at current prices</button>
    </>
  );
}
