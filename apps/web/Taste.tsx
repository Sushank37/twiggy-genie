import { useEffect, useState } from "react";
import {
  Heart,
  Sparkles,
  SlidersHorizontal,
  Star,
  Undo2,
  Clock3,
  Utensils,
} from "lucide-react";
import type { Taste } from "@twiggy/commerce";
import { knownCuisines, styles, foodWords } from "@twiggy/contracts/options";
import { api, type Person } from "./client";
import { FoodImage } from "./Brand";
import { money, minutes, allergensText, diet } from "./format";
import type { Plan } from "../server/genie/state";
import type { Send } from "./Home";
import { useExpired } from "./useExpired";
import "./taste.css";
export function TasteSettings({
  user,
  sync,
}: {
  user: Person;
  sync: () => Promise<void>;
}) {
  const [p, set] = useState<Taste>(),
    [error, warn] = useState(""),
    [busy, wait] = useState(false);
  useEffect(() => {
    let alive = true;
    api<Taste>("/taste")
      .then((t) => {
        if (alive) set(t);
      })
      .catch(() => {
        if (alive) warn("Reopen Profile to retry.");
      });
    return () => {
      alive = false;
    };
  }, [user]);
  async function change(body: object, refresh = false) {
    wait(true);
    warn("");
    try {
      set(await api<Taste>("/taste", body, user.csrf, "PATCH"));
      window.dispatchEvent(new Event("taste-changed"));
      if (refresh) await sync();
    } catch {
      set(p);
      warn("Couldn’t update that preference. Check your settings and retry.");
    } finally {
      wait(false);
    }
  }
  if (!p) return <p role="status">{error || "Loading taste settings…"}</p>;
  const h = p.history;
  return (
    <section className="taste-panel" aria-label="My Taste Profile" inert={busy}>
      <h3>
        <Heart /> My Taste Profile
      </h3>
      <p>
        Choose what shapes your picks. Chat requests stay in the conversation.
        Diet, allergies and spending limits always apply.
      </p>
      {error && <p role="alert">{error}</p>}
      {(
        [
          [
            "rememberTaste",
            "Use saved preferences",
            "Remember favourites, dislikes and exclusions you choose.",
          ],
          [
            "learnFeedback",
            "Learn from my feedback",
            "Use ratings from dish cards on future searches.",
          ],
          [
            "pauseSuggestions",
            "Pause personalized suggestions",
            "Skip ranking boosts and history. Saved exclusions still apply.",
          ],
        ] as const
      ).map(([key, name, detail]) => (
        <label key={key} className="taste-check">
          <input
            type="checkbox"
            checked={p[key]}
            onChange={(e) => {
              set({ ...p, [key]: e.target.checked });
              void change({
                action: "settings",
                key,
                enabled: e.target.checked,
              });
            }}
          />
          <span>
            {name}
            <small>{detail}</small>
          </span>
        </label>
      ))}
      <details open={p.rememberTaste || p.signals.length > 0}>
        <summary>Saved preferences & feedback ({p.signals.length})</summary>
        {p.rememberTaste && (
          <form
            className="taste-entry"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const [kind, value] = String(data.get("food")).split("|");
              void change({
                action: "save",
                item: { kind, value, weight: data.get("choice") },
              });
            }}
          >
            <select name="choice" aria-label="Preference">
              <option value="like">Prefer</option>
              <option value="dislike">Less often</option>
              <option value="exclude">Exclude</option>
            </select>
            <select name="food" aria-label="Food preference">
              {[
                ["cuisine", knownCuisines],
                [
                  "style",
                  styles.filter(
                    (x) => !["fast", "value", "variety"].includes(x),
                  ),
                ],
                ["dish", foodWords],
              ].map(([key, values]) => (
                <optgroup key={String(key)} label={String(key)}>
                  {[...values].map((x) => (
                    <option key={x} value={key + "|" + x}>
                      {x}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <button>Save taste</button>
          </form>
        )}
        <p>
          Saving the same food again updates your choice. Undo removes saved
          feedback from future searches. Reset chat filters to clear current
          rejections.
        </p>
        {p.signals.map((x) => (
          <div className="taste-signal" key={x.at + x.value}>
            <span>
              <b>
                {p.restaurants.find((y) => y.id === x.value)?.name ??
                  (x.kind === "typical" ? money(Number(x.value)) : x.value)}
              </b>{" "}
              · {x.weight}
              <small>
                {x.source}
                {(x.source === "saved" ? !p.rememberTaste : !p.learnFeedback)
                  ? " · off"
                  : ""}
              </small>
            </span>
            <button onClick={() => change({ action: "remove", item: x })}>
              <Undo2 size={14} /> {x.source === "feedback" ? "Undo" : "Remove"}
            </button>
          </div>
        ))}
      </details>
      <h4>Order insights</h4>
      {!p.preferenceMemory ? (
        <p>Order history is off. You can opt in above.</p>
      ) : !h.count ? (
        <p>No delivered personal orders in this window yet.</p>
      ) : (
        <>
          <p>
            {h.count} delivered personal {h.count === 1 ? "order" : "orders"} ·
            median {money(h.median!)} · latest 20 at most
          </p>
          {h.families[0] && (
            <div className="taste-feature">
              <FoodImage name={h.families[0].name} />
              <span>
                {h.families[0].count >= 3
                  ? "Frequently ordered"
                  : "Previously ordered"}
                <b>{h.families[0].name}</b>
                {h.families[0].count} of {h.count} orders
              </span>
            </div>
          )}
          {h.cuisines.slice(0, 3).map((x) => (
            <div key={x.name} className="taste-bar">
              <span>{x.name}</span>
              <progress value={x.count} max={h.count} />
              {x.count}
            </div>
          ))}
          <p>
            Restaurant · {h.venues[0]?.name}
            <br />
            Meal period · {h.periods[0]?.name}
            <br />
            Estimated delivery · {h.windows[0]?.name}
            <br />
            Spice · {h.spice[0]?.name}/5
            <br />
            Styles ·{" "}
            {h.styles
              .slice(0, 3)
              .map((x) => x.name)
              .join(", ") || "No matching tags"}
          </p>
          <small>
            Recent orders weigh more. Style and spice use current menu metadata.
            These are observations only.
          </small>
        </>
      )}
      <details>
        <summary>Privacy & reset</summary>
        <button onClick={() => change({ action: "disable" }, true)}>
          Disable personalization
        </button>
        {(
          [
            ["feedback", "Clear feedback"],
            ["inferred", "Reset order insights"],
            ["all", "Reset taste profile"],
          ] as const
        ).map(([scope, label]) => (
          <button
            key={scope}
            onClick={() => {
              if (
                confirm(
                  label +
                    "? " +
                    (scope === "all"
                      ? "Clear saved tastes, favourite cuisines, spice and feedback, restart order insights and switch off personalization. "
                      : scope === "inferred"
                        ? "Earlier orders will no longer be used for history or recall. "
                        : "") +
                    "Orders, cart and mandatory restrictions stay intact.",
                )
              )
                void change(
                  { action: "reset", scope, confirmed: true },
                  scope === "all",
                );
            }}
          >
            {label}
          </button>
        ))}
      </details>
    </section>
  );
}
export function Feedback({ id, send }: { id: string; send: Send }) {
  return (
    <details className="taste-feedback">
      <summary>
        <SlidersHorizontal size={15} /> Feedback
      </summary>
      <div>
        {[
          "More like this",
          "Something different",
          "Too expensive",
          "Too spicy",
          "Too mild",
          "Too slow",
          "Already tried",
          "Not interested",
          "Don't recommend this dish again",
          "Don't recommend this restaurant again",
        ].map((x) => (
          <button
            key={x}
            onClick={(e) => {
              e.currentTarget.closest("details")?.removeAttribute("open");
              send(x + " " + id, true);
            }}
          >
            {x}
          </button>
        ))}
      </div>
    </details>
  );
}
export function MealCard({
  p,
  active,
  send,
  confirmSwitch,
}: {
  p: Plan;
  active: boolean;
  send: Send;
  confirmSwitch: boolean;
}) {
  const expired = useExpired(p.created + 300000),
    first = p.lines[0].dish;
  return (
    <section className="g-card meal-plan" aria-label="Your meal">
      <strong>
        <Utensils size={16} /> Your meal
      </strong>
      <h3>{first.restaurant}</h3>
      <div className="stats">
        <Star size={15} /> {first.context?.venueRating} · <Clock3 size={15} />{" "}
        About {minutes(p.eta)}
      </div>
      {p.lines.map(({ dish: d, role, quantity }) => (
        <div key={d.dish_id} className="meal-line">
          <FoodImage name={d.name} />
          <div>
            <small>
              {role} · {diet(d.veg_type)}
              {d.jain_friendly ? " · Jain" : ""}
            </small>
            <b>
              {quantity} × {d.name}
            </b>
            <small>
              {money(d.price_inr)} each · Spice {d.spice_level}/5 ·{" "}
              {d.allergens.length
                ? "Lists " + allergensText(d.allergens)
                : "No listed allergens"}
            </small>
          </div>
          <b>{money(d.price_inr * quantity)}</b>
        </div>
      ))}
      <div className="taste-signal">
        <span>Meal total</span>
        <strong>{money(p.total)}</strong>
      </div>
      {p.existing > 0 && <p>With your cart · {money(p.total + p.existing)}</p>}
      <p>
        One kitchen ·{" "}
        {p.preferred
          ? money(Math.abs(p.remaining)) +
            (p.remaining < 0
              ? " over preferred budget"
              : " left in preferred budget")
          : money(p.remaining) + " left within your limit."}{" "}
        Course labels are suggestions. Serving size and cross-contact are
        unknown.
      </p>
      {p.switching && (
        <p>
          Changing restaurants requires a separate cart replacement decision.
        </p>
      )}
      {active && (
        <div className="meal-actions">
          {expired ? (
            <button onClick={() => send("Build a meal", true)}>
              Refresh meal quote
            </button>
          ) : confirmSwitch ? (
            <>
              <button
                className="primary"
                onClick={() => send("Switch restaurant and add meal", true)}
              >
                Switch restaurant and add meal
              </button>
              <button onClick={() => send("Keep my cart", true)}>
                Keep my cart
              </button>
            </>
          ) : (
            <>
              <button
                className="primary"
                onClick={() => send("Add entire meal", true)}
              >
                Add entire meal
              </button>
              {p.lines.length === 2 && (
                <>
                  {" "}
                  <button onClick={() => send("Change main course", true)}>
                    Change main course
                  </button>
                  <button
                    onClick={() =>
                      send("Replace " + p.lines[1].role.toLowerCase(), true)
                    }
                  >
                    Replace {p.lines[1].role.toLowerCase()}
                  </button>
                  <button onClick={() => send("Cheaper combination", true)}>
                    Cheaper combination
                  </button>
                  <button onClick={() => send("Different combination", true)}>
                    Something different
                  </button>
                </>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
export function TasteHome({ p, send }: { p: Taste; send: Send }) {
  if (p.pauseSuggestions || !p.history.count) return null;
  const item = p.history.families.find((x) => x.count >= 3);
  return (
    <div className="taste-home">
      <Sparkles size={16} />
      <b>
        {item ? "Your usual or something new?" : "Try a different pick today?"}
      </b>
      {item && <button onClick={() => send("My usual", true)}>My usual</button>}
      <button onClick={() => send("Surprise me", true)}>
        Something different
      </button>
      <button onClick={() => send("You decide", true)}>You decide</button>
      <button onClick={() => send("Build a meal", true)}>Build a meal</button>
    </div>
  );
}
