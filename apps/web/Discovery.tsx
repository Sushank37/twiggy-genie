import {
  money,
  diet,
  minutes,
  allergen,
  allergensText,
  spiceLimit,
} from "./format";
import { useEffect, useRef, useState } from "react";
import { FoodImage, LoadingState } from "./Brand";
import type { Person } from "./client";
type Props = {
  user: Person | null;
  ask: (query: string) => void;
  settings: () => void;
  add: (id: string, constraints: object) => void;
};
import { motion } from "framer-motion";
import {
  Sparkles,
  Search,
  Star,
  Clock3,
  SlidersHorizontal,
  X,
  ChevronDown,
  Flame,
} from "lucide-react";
import { cities, diets, allergens, cuisines } from "@twiggy/contracts/options";
import type { Results } from "@twiggy/commerce";

const initial = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [] as string[],
  budget: "500",
  query: "",
  cuisine: "",
  min_spice: "",
  max_eta_minutes: "",
  sort: "rating",
};
const label = (s: string) => s[0].toUpperCase() + s.slice(1).replace("_", " ");
function Card({
  ask,
  r,
  add,
}: {
  ask: Props["ask"];
  r: Results["restaurants"][number];
  add: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <motion.article
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.18 }}
    >
      <FoodImage name={r.dishes[0].name} />
      <div className="flex justify-between items-start gap-2">
        <div>
          <h3>{r.name}</h3>
          <p>
            {r.cuisine} · {r.dishes[0].distance_km.toFixed(1)} km
          </p>
        </div>
        <strong className="score">
          <Star size={13} fill="currentColor" />
          {r.rating}
        </strong>
      </div>
      {r.dishes.slice(0, open ? undefined : 2).map((d) => (
        <div key={d.id} className="dish">
          <div className="flex items-start gap-2">
            <span
              role="img"
              aria-label={diet(d.veg_type)}
              className={"dot " + d.veg_type}
            />
            <b>{d.name}</b>
            <b className="ml-auto">{money(d.price_inr)}</b>
          </div>
          <div className="meta">
            <Clock3 size={14} />
            {minutes(d.eta_minutes)} <span>·</span>
            <Flame size={14} />
            {d.spice_level}/5 <span>·</span>
            <Star size={13} />
            {d.rating}
            {d.jain_friendly ? " · Jain" : ""}
          </div>
          <p>
            {d.allergens.length
              ? "Listed: " + allergensText(d.allergens)
              : "No allergens listed"}
          </p>
          {
            <button
              className="add"
              aria-label={"Add " + d.name + " " + money(d.price_inr)}
              data-dish={d.id}
              onClick={() => add(d.id)}
            >
              + Add
            </button>
          }
        </div>
      ))}
      {r.dishes.length > 2 && (
        <button
          className="more"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? "Show fewer" : `See all ${r.dishes.length} matches`}{" "}
          <ChevronDown size={16} className={open ? "rotate-180" : ""} />
        </button>
      )}
      <button className="ask" onClick={() => ask("Get menu for " + r.id)}>
        <Sparkles /> Ask Genie about this restaurant
      </button>
    </motion.article>
  );
}
export function Discovery({ user, ask, settings, add }: Props) {
  const filtersDialog = useRef<HTMLDialogElement>(null);
  const [f, set] = useState(
    user
      ? {
          ...initial,
          city: user.city,
          budget: user.account ? "" : String(user.budget),
          diet: user.diet,
          allergens: user.allergens,
        }
      : initial,
  );
  const [data, show] = useState<Results>();
  const [error, fail] = useState("");
  const [revision, retry] = useState(0);
  const session = useRef({ body: "", token: "" });
  const change = (patch: Partial<typeof f>) => {
    show(undefined);
    fail("");
    set({ ...f, ...patch });
  };
  useEffect(() => {
    const controller = new AbortController(),
      signal = controller.signal;
    const run = async () => {
      const { city, diet, allergens, budget, ...filters } = f;
      if (
        !(user?.account && budget === "") &&
        (!budget ||
          Number(budget) < 0 ||
          Number(budget) > 1000000 ||
          !/^\d+(\.\d{1,2})?$/.test(budget))
      ) {
        fail(
          "Enter a budget from ₹0 to ₹10,00,000 with up to two decimal places.",
        );
        return;
      }
      const body = JSON.stringify({
        city,
        diet,
        allergens,
        budget: Number(budget),
      });
      if (!user && session.current.body !== body) {
        const auth = await fetch("/api/eval/token", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal,
        });
        if (!auth.ok)
          throw Error(
            "Profile unavailable. Check your preferences or retry shortly.",
          );
        const { token } = await auth.json();
        if (signal.aborted) return;
        session.current = { body, token };
      }
      const params = new URLSearchParams(
        Object.entries(filters)
          .map(([k, v]) => [k, v.trim()])
          .filter(([, v]) => v),
      );
      if (user) {
        if (budget) params.set("max_price", budget);
        params.set("diet", diet);
        if (allergens.length)
          params.set("exclude_allergens", allergens.join(","));
      }
      const response = await fetch("/api/restaurants?" + params, {
        headers: user
          ? {}
          : { Authorization: "Bearer " + session.current.token },
        signal,
      });
      if (response.status === 401) session.current.body = "";
      if (!response.ok) throw Error("Search unavailable. Please retry.");
      const result = await response.json();
      if (!signal.aborted) show(result);
    };
    const timer = setTimeout(
      () =>
        run().catch((e) => {
          if (!signal.aborted) fail(e.message);
        }),
      session.current.token || f.query ? 230 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [f, revision, user]);
  function select(
    key: "city" | "diet" | "cuisine" | "min_spice" | "max_eta_minutes" | "sort",
    title: string,
    values: readonly string[],
    labels?: string[],
  ) {
    return (
      <select
        aria-label={title}
        value={f[key]}
        onChange={(e) => change({ [key]: e.target.value })}
      >
        {values.map((v, i) => (
          <option key={v} value={v}>
            {labels?.[i] ?? (v ? label(v) : title)}
          </option>
        ))}
      </select>
    );
  }
  return (
    <main className="explore">
      <div className="row">
        <h1>Explore food</h1>
        {!user && select("city", "City", cities)}
      </div>
      <div className="finder">
        <Search />
        <input
          aria-label="Search"
          type="search"
          placeholder="Search dishes or restaurants"
          maxLength={100}
          value={f.query}
          onChange={(e) => change({ query: e.target.value })}
        />
        <button onClick={() => filtersDialog.current?.showModal()}>
          <SlidersHorizontal />
          Filters
        </button>
      </div>
      <div className="categoryBar">
        {["", ...cuisines].map((c) => (
          <button
            key={c}
            aria-pressed={f.cuisine === c}
            onClick={() => change({ cuisine: c })}
          >
            {c || "All cuisines"}
          </button>
        ))}
      </div>
      <dialog ref={filtersDialog} aria-label="Filters" className="filters">
        <div className="panel">
          <button
            className="close"
            aria-label="Close filters"
            onClick={() => filtersDialog.current?.close()}
          >
            <X />
          </button>
          <div className="flex items-center gap-2">
            <SlidersHorizontal size={18} />
            <h2>Filters</h2>
            <button
              className="ml-auto"
              onClick={() =>
                change(
                  user
                    ? {
                        ...initial,
                        city: user.city,
                        diet: user.diet,
                        budget: user.account ? "" : String(user.budget),
                        allergens: user.allergens,
                        query: "",
                        min_spice: "",
                        max_eta_minutes: "",
                        sort: "rating",
                        cuisine: "",
                      }
                    : { ...initial, city: f.city },
                )
              }
            >
              Reset
            </button>
          </div>
          {user && (
            <div className="preferences">
              <b>
                {diet(user.diet)} · {money(user.budget)}{" "}
                {user.account ? "preferred budget" : "limit"}
              </b>
              <p>
                {user.allergens.length
                  ? "Excluding " + allergensText(user.allergens)
                  : "No exclusions"}
              </p>
              <button
                onClick={() => {
                  filtersDialog.current?.close();
                  settings();
                }}
              >
                Edit preferences
              </button>
            </div>
          )}
          <div className="controls">
            {
              <>
                <label>
                  Diet
                  {select("diet", "Diet", diets, diets.map(diet))}
                </label>
                <label>
                  {user?.account ? "Max price per dish (₹)" : "Budget (₹)"}
                  <input
                    type="number"
                    min="0"
                    max="1000000"
                    step=".01"
                    placeholder={user?.account ? "Any price" : undefined}
                    value={f.budget}
                    onChange={(e) => change({ budget: e.target.value })}
                  />
                </label>
              </>
            }
            <label>
              Cuisine{select("cuisine", "All cuisines", ["", ...cuisines])}
            </label>
            <label>
              Spice
              {select(
                "min_spice",
                "Spice",
                ["", "2", "3", "4", "5"],
                [
                  "Any spice",
                  ...[2, 3, 4, 5].map((value) => spiceLimit(value, false)),
                ],
              )}
            </label>
            <label>
              Delivery time
              {select(
                "max_eta_minutes",
                "Delivery time",
                ["", "20", "30", "45", "60"],
                [
                  "Any time",
                  "Within 20 min",
                  "Within 30 min",
                  "Within 45 min",
                  "Within 60 min",
                ],
              )}
            </label>
          </div>
          {
            <fieldset>
              <legend>Exclude allergens</legend>
              {allergens.map((a) => (
                <button
                  key={a}
                  disabled={user?.allergens.includes(a)}
                  aria-pressed={f.allergens.includes(a)}
                  onClick={() =>
                    change({
                      allergens: f.allergens.includes(a)
                        ? f.allergens.filter((x) => x !== a)
                        : [...f.allergens, a],
                    })
                  }
                >
                  {allergen(a)}
                </button>
              ))}
            </fieldset>
          }
          <p>
            Based on listed ingredients only. Check cross-contact risks with the
            restaurant.
          </p>
          <button
            className="primary"
            onClick={() => filtersDialog.current?.close()}
          >
            Show matches
          </button>
        </div>
      </dialog>
      <section>
        <div className="results">
          <h2>
            {data
              ? data.total +
                " open " +
                (data.total === 1 ? "restaurant" : "restaurants")
              : "Restaurants"}
          </h2>
          {select(
            "sort",
            "Sort by",
            ["rating", "price", "eta", "name"],
            ["Top rated", "Lowest price", "Fastest", "A to Z"],
          )}
        </div>
        <p className="mb-5">
          {user?.addresses.some((a) => a.selected && a.lat !== null)
            ? "Times estimated to your address"
            : "Times estimated from central " + f.city}{" "}
          · Prices per dish · Illustrative photos
        </p>
        <div aria-live="polite">
          {error ? (
            <div role="alert">
              {error}{" "}
              <button
                onClick={() => {
                  fail("");
                  retry((n) => n + 1);
                }}
              >
                Retry
              </button>
            </div>
          ) : !data ? (
            <LoadingState />
          ) : !data.total ? (
            <article>
              <h3>No matching dishes</h3>
              <p>Try another dish or a broader delivery window.</p>
              <button
                className="primary"
                onClick={() =>
                  change({
                    query: "",
                    cuisine: "",
                    max_eta_minutes: "",
                    min_spice: "",
                  })
                }
              >
                Browse eligible meals
              </button>
            </article>
          ) : (
            <div className="cards">
              {data.restaurants.map((r) => (
                <Card
                  ask={ask}
                  key={r.id}
                  r={r}
                  add={(id) =>
                    add(id, {
                      max_price: user?.account ? undefined : Number(f.budget),
                      exclude_allergens: f.allergens,
                      diet: f.diet,
                      min_spice: f.min_spice ? Number(f.min_spice) : undefined,
                      max_eta_minutes: f.max_eta_minutes
                        ? Number(f.max_eta_minutes)
                        : undefined,
                    })
                  }
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
