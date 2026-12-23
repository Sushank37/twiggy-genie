import { Feedback } from "./Taste";
import { comparison, leaders, type Metric } from "@twiggy/contracts/options";
import { Wallet, ShieldCheck, Leaf, Flame, Utensils } from "lucide-react";
import {
  money,
  diet,
  allergensText,
  displayText,
  minutes,
  spice,
  orderStatus,
} from "./format";
import { useState } from "react";
import { useExpired } from "./useExpired";
import { motion } from "framer-motion";
import {
  CheckCircle2,
  Clock3,
  GitCompareArrows,
  Minus,
  Plus,
  Star,
  LoaderCircle,
  AlertCircle,
  ChevronDown,
} from "lucide-react";
import type { Choice, Event, Trace } from "../server/genie/state";
import { FoodImage } from "./Brand";
import type { Basket } from "./client";
import { preferences, type Send, type Filters } from "./Home";
export function ToolActivity({
  events,
  pending,
}: {
  events: Event[];
  pending?: Pick<Trace, "purpose" | "tool" | "args">;
}) {
  const done = events.flatMap((e) =>
    e.type === "tool_completed" ? [e.data] : [],
  );
  if (!done.length && !pending) return null;
  const last = done.at(-1);
  const summary = (t: Trace) =>
    !t.success
      ? "Couldn’t finish this step"
      : t.tool === "search_restaurants" && /^\d+ matches$/.test(t.summary)
        ? t.summary === "1 matches"
          ? "1 restaurant found"
          : t.summary.split(" ")[0] + " restaurants found"
        : t.tool === "get_menu"
          ? t.summary === "1 matches"
            ? "1 eligible dish"
            : t.summary.replace("matches", "eligible dishes")
          : ["track_order", "cancel_order", "place_order"].includes(t.tool) &&
              !t.summary.startsWith("₹")
            ? orderStatus(t.summary)
            : displayText(t.summary);
  return (
    <details className="g-trace">
      <summary>
        {pending ? (
          <LoaderCircle className="pulse" />
        ) : done.some((t) => !t.success) ? (
          <AlertCircle />
        ) : (
          <CheckCircle2 />
        )}
        {pending?.purpose ??
          (last &&
            (done.some((d) => !d.success)
              ? "One step needs attention"
              : !last.summary.startsWith("₹")
                ? summary(last)
                : last.purpose + " · " + summary(last)))}
        {!pending &&
          " · " +
            done.reduce((sum, d) => sum + d.duration, 0) +
            "\u00a0ms"}{" "}
        <small>MCP</small>
        <ChevronDown />
      </summary>
      {done.map((d, i) => (
        <div key={i}>
          <p>{d.purpose}</p>
          <b>
            {d.tool} · {d.duration} ms
          </b>
          <p className={d.success ? undefined : "failed"}>
            {d.success ? "Complete" : "Failed"} ·{" "}
            {d.success ? summary(d) : d.summary}
          </p>
          <code>{JSON.stringify(d.args)}</code>
        </div>
      ))}
      {pending && <p>{pending.tool} · In progress</p>}
    </details>
  );
}
export function Quantity({
  id,
  name,
  quantity,
  send,
  busy,
}: {
  id: string;
  name: string;
  quantity: number;
  send: Send;
  busy: boolean;
}) {
  return (
    <div className="qty">
      <button
        disabled={busy}
        aria-label={"Decrease " + name}
        onClick={() =>
          send(
            quantity === 1
              ? "Remove " + id
              : "Set quantity to " + (quantity - 1) + " " + id,
            true,
          )
        }
      >
        <Minus />
      </button>
      {quantity}
      <button
        disabled={busy || quantity >= 50}
        aria-label={"Increase " + name}
        onClick={() =>
          send("Set quantity to " + (quantity + 1) + " " + id, true)
        }
      >
        <Plus />
      </button>
    </div>
  );
}
export function SpiceScale({ value }: { value: number }) {
  return (
    <span className="spices" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} className={value >= i ? "lit" : ""} />
      ))}
    </span>
  );
}
import { Arrival } from "./Arrival";
function WhyThisFits({ d }: { d: Choice }) {
  const { budget, portions = 1, filters: f, exclusions } = d.context ?? {};
  const cost = (Math.round(d.price_inr * 100) * portions) / 100;
  const delta =
    budget === undefined ? undefined : Math.round((budget - cost) * 100) / 100;
  const deadline = f?.deliver_by ? undefined : f?.max_eta_minutes;
  const first = f?.priority === "eta";
  const taste = d.why.filter((x) =>
    /^(Likely sweet|Meetha|Inferred style|Inferred occasion|Ordered before|Saved |Your feedback|Order history|Name-based)/.test(
      x,
    ),
  );
  const valid =
    (f?.min_spice ?? 0) <= d.spice_level &&
    d.spice_level <= (f?.max_spice ?? 5);
  const lower = f?.min_spice,
    upper = f?.max_spice;
  const oldNote =
    exclusions === undefined
      ? d.why.find((v) => v.startsWith("Not listed"))
      : null;
  const delivery = (
    <div>
      <Clock3 />
      <div>
        <b>Delivery</b>
        <p>
          {minutes(d.eta_minutes)}
          {deadline !== undefined &&
            (deadline === d.eta_minutes
              ? " · At your deadline"
              : deadline > d.eta_minutes
                ? " · " +
                  minutes(deadline - d.eta_minutes) +
                  " before your deadline"
                : " · Outside your deadline")}
        </p>
        <small>
          <Arrival
            eta={d.eta_minutes}
            deadline={f?.deliver_by}
            hours={d.context?.posted}
          />
          {minutes(d.prep_minutes)} prep + {minutes(d.travel_minutes)} travel
        </small>
      </div>
    </div>
  );
  return (
    <details className="why">
      <summary>
        Why this fits
        <ChevronDown />
      </summary>
      <div className="facts">
        {first && delivery}
        {delta !== undefined && (
          <div>
            <Wallet />
            <div>
              <b>Budget</b>
              <p>
                {money(cost)}
                {portions > 1 ? " for " + portions : ""} ·{" "}
                {delta > 0
                  ? money(delta) +
                    (d.context?.preferred
                      ? " below your preferred budget"
                      : " below your limit")
                  : delta === 0
                    ? d.context?.preferred
                      ? "Preferred budget reached"
                      : "At your limit"
                    : money(-delta) +
                      (d.context?.preferred
                        ? " above your preferred budget"
                        : " above your limit")}
              </p>
            </div>
          </div>
        )}
        {!first && delivery}
        {!!taste.length && (
          <div>
            <Utensils />
            <div>
              <b>Taste</b>
              <p>{taste.join(" · ")}</p>
            </div>
          </div>
        )}
        <div>
          <Flame />
          <div>
            <b>{spice(d.spice_level)}</b>
            <SpiceScale value={d.spice_level} />
            {!valid ? (
              <p>Outside your preference</p>
            ) : (
              <>
                {upper !== undefined && (
                  <p>
                    {upper === 0
                      ? "No heat"
                      : upper <= 2
                        ? "Mild"
                        : "Within range"}{" "}
                    · maximum {upper}/5
                  </p>
                )}
                {lower !== undefined && (
                  <p>
                    {lower >= 4 ? "Spicy" : "Within range"} · minimum {lower}/5
                  </p>
                )}
              </>
            )}
          </div>
        </div>
        <div>
          <Leaf />
          <div>
            <b>Diet</b>
            <p>
              {diet(d.veg_type)}
              {d.jain_friendly ? " · Jain friendly" : ""}
            </p>
          </div>
        </div>
        {!!exclusions?.length && (
          <div>
            <ShieldCheck />
            <div>
              <b>{allergensText(exclusions)}</b>
              <p>
                {exclusions.some((a) => d.allergens.includes(a))
                  ? "Listed allergen conflict."
                  : "Not listed by the catalogue. Cross-contact is unknown."}
              </p>
            </div>
          </div>
        )}
        {oldNote && <p>{displayText(oldNote)}</p>}
      </div>
    </details>
  );
}
type Props = {
  latest?: boolean;
  replace?: { version: number; expires: number; quantity: number };
  profileRevision?: number;
  options: Choice[];
  active: boolean;
  send: Send;
  cart?: Basket;
  filters: Filters;
  compare: boolean;
};
function Comparison({
  items,
  filters,
  active,
  send,
  cart,
  showSummary,
}: { items: Choice[]; showSummary: boolean } & Pick<
  Props,
  "filters" | "active" | "send" | "cart"
>) {
  const hot = (filters.min_spice ?? 0) >= 4;
  const badge = (key: Metric, d: Choice, text: string) => {
    const winners = leaders(items, key, hot);
    return winners.length === items.length || !winners.includes(d) ? null : (
      <strong>
        {winners.length > 1 ? "Joint " : ""}
        {text}
      </strong>
    );
  };
  const rows: [string, (d: Choice) => React.ReactNode][] = [
    ["Restaurant", (d) => d.restaurant],
    [
      "Price",
      (d) => (
        <>
          <b>{money(d.price_inr)}</b>
          {badge("price_inr", d, "Lowest price")}
        </>
      ),
    ],
    [
      "Delivery",
      (d) => (
        <>
          <b>{minutes(d.eta_minutes)}</b>
          {badge("eta_minutes", d, "Fastest")}
        </>
      ),
    ],
    [
      "Rating",
      (d) => (
        <>
          {d.rating} / 5{badge("rating", d, "Highest rating")}
        </>
      ),
    ],
    [
      "Spice",
      (d) => (
        <>
          {d.spice_level}/5
          <SpiceScale value={d.spice_level} />
          {badge("spice_level", d, hot ? "Spiciest" : "Mildest")}
        </>
      ),
    ],
    ["Diet", (d) => diet(d.veg_type) + (d.jain_friendly ? " · Jain" : "")],
    ["Allergens", (d) => allergensText(d.allergens) || "None listed"],
  ];
  return (
    <section className="compare">
      <h3>Side by side</h3>
      <small>{preferences(filters)}</small>
      {showSummary && (
        <p className="insight">
          {comparison(items, filters, items[0].context?.language === "hi")}
        </p>
      )}
      <div
        className="tableBox"
        role="region"
        aria-label="Meal comparison"
        tabIndex={0}
      >
        <table>
          <thead>
            <tr>
              <th scope="col">Dish</th>
              {items.map((d) => (
                <th scope="col" key={d.dish_id}>
                  <FoodImage name={d.name} />
                  {d.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <th scope="row">{label}</th>
                {items.map((d) => (
                  <td key={d.dish_id}>{value(d)}</td>
                ))}
              </tr>
            ))}
          </tbody>
          {active && (
            <tfoot>
              <tr>
                <th scope="row">Cart</th>
                {items.map((d) => {
                  const n = cart?.items.find(
                    (i) => i.dish_id === d.dish_id,
                  )?.quantity;
                  return (
                    <td key={d.dish_id}>
                      {n ? (
                        <Quantity
                          id={d.dish_id}
                          name={d.name}
                          quantity={n}
                          busy={false}
                          send={send}
                        />
                      ) : (
                        <button
                          className="add"
                          aria-label={"Add " + d.name}
                          onClick={() => send("Add " + d.dish_id, true)}
                        >
                          <Plus />
                          Add
                        </button>
                      )}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}
export function Recommendations({
  latest,
  profileRevision,
  options,
  active,
  cart,
  send,
  filters,
  compare,
  replace,
}: Props) {
  const expired = useExpired(active ? replace?.expires : undefined);
  if (replace && (expired || cart?.version !== replace.version)) active = false;
  const [marked, set] = useState<string[]>([]);
  if (
    profileRevision !== undefined &&
    options.some(
      (d) =>
        d.context?.profileRevision !== undefined &&
        d.context.profileRevision !== profileRevision,
    )
  )
    return (
      <div className="update">
        Your profile or address changed.{" "}
        <button
          disabled={!active}
          onClick={() => send("Suggest food with my current preferences", true)}
        >
          Refresh eligible options
        </button>
      </div>
    );
  const items = compare
    ? options.slice(0, 3)
    : options.filter((d) => marked.includes(d.dish_id));
  return (
    <>
      <h2 className="sr-only">
        {compare ? "Dish comparison" : "Recommended dishes"}
      </h2>
      {items.length >= 2 && (
        <Comparison
          items={items}
          active={active && !replace}
          send={send}
          cart={cart}
          showSummary={!compare}
          filters={items[0].context?.filters ?? filters}
        />
      )}
      <div
        className="recommendations"
        data-count={options.length}
        hidden={compare && items.length >= 2}
      >
        {options.map((d, index) => {
          const qty =
            cart?.items.find((i) => i.dish_id === d.dish_id)?.quantity ?? 0;
          const included = marked.includes(d.dish_id);
          return (
            <motion.section
              key={d.dish_id}
              initial={{ y: 4 }}
              animate={{ y: 0 }}
              className="g-card option"
            >
              <FoodImage name={d.name} />
              <div className="details">
                <div className="row">
                  <span
                    role="img"
                    className={"dot " + d.veg_type}
                    aria-label={diet(d.veg_type)}
                  />
                  <h3 className="grow">{d.name}</h3>
                  <b>{money(d.price_inr)}</b>
                </div>
                <p>
                  {d.restaurant} · {d.cuisine}
                </p>
                <div className="stats">
                  <Clock3 />
                  {minutes(d.eta_minutes)} · {spice(d.spice_level)} <Star />
                  {d.rating}
                </div>
                <small>
                  {diet(d.veg_type)} {d.jain_friendly ? "· Jain " : ""}·{" "}
                  {d.allergens.length
                    ? "Lists " + allergensText(d.allergens)
                    : "No allergens listed"}
                </small>
                <Arrival
                  compact
                  eta={d.eta_minutes}
                  deadline={d.context?.filters.deliver_by}
                />
                <WhyThisFits d={d} />
                {active && latest && <Feedback id={d.dish_id} send={send} />}
              </div>
              <div className="row actions">
                {!compare && options.length > 1 && (
                  <button
                    aria-pressed={included}
                    disabled={!included && marked.length >= 3}
                    onClick={() =>
                      set(
                        included
                          ? marked.filter((id) => id !== d.dish_id)
                          : [...marked, d.dish_id],
                      )
                    }
                  >
                    <GitCompareArrows />
                    {included ? "Selected" : "Compare"}
                  </button>
                )}
                {active &&
                  (qty ? (
                    <Quantity
                      id={d.dish_id}
                      name={d.name}
                      quantity={qty}
                      busy={false}
                      send={send}
                    />
                  ) : (
                    <button
                      className="add"
                      onClick={() =>
                        send(
                          replace
                            ? "Option " + (index + 1)
                            : "Add " + d.dish_id,
                          true,
                        )
                      }
                    >
                      <Plus />
                      {replace
                        ? "Replace · " + replace.quantity + " ×"
                        : "Add to cart"}
                    </button>
                  ))}
              </div>
            </motion.section>
          );
        })}
      </div>
      {active && (
        <div className="options">
          {latest && (
            <details className="taste-feedback">
              <summary>Surprise me</summary>
              <div>
                {[
                  "Fastest surprise",
                  "Best value surprise",
                  "Hidden gems",
                  "Outside my usual cuisine",
                  "Random eligible dish",
                ].map((t) => (
                  <button key={t} onClick={() => send(t, true)}>
                    {t}
                  </button>
                ))}
              </div>
            </details>
          )}
          {[
            "Find cheaper",
            "Find faster",
            "Make it milder",
            ...(options.length > 1 ? ["Compare options"] : []),
          ].map((t) => (
            <button key={t} onClick={() => send(t, true)}>
              {t}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
