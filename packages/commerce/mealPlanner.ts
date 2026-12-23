import type { Dish, EvalUser, Restaurant } from "@prisma/client";
import {
  type Line,
  type Bill,
  type Preferences,
  type Config,
  type Plan,
  type Food,
  normalize,
  currentMeal,
  mealHint,
  estimate,
  dishFamily,
} from "@twiggy/contracts";
import { evaluate } from "./policy";
import { fingerprint } from "./core";
export type Diner = { id: string; owner: EvalUser; p: Preferences | null };
export type Table = {
  members: Diner[];
  host: Diner;
  c: Config;
  foods: Map<string, Food>;
  allowed: Map<string, Set<string>>;
  issues: Map<string, string[]>;
};
type Venue = Omit<Restaurant, "description"> & { dishes: Dish[] };
export function prepare(
  members: Diner[],
  host: Diner,
  c: Config,
  venues: Venue[],
): Table {
  const foods = new Map<string, Food>(),
    allowed = new Map<string, Set<string>>(),
    issues = new Map<string, string[]>();
  for (const m of members) allowed.set(m.id, new Set());
  for (const r of venues)
    for (const d of r.dishes) {
      const eta = evaluate(host.owner, r, d).eta_minutes;
      foods.set(d.id, {
        dish: d.id,
        name: d.name,
        restaurant: r.id,
        venue: r.name,
        cuisine: r.cuisine,
        rating: d.rating,
        stars: r.rating,
        spice: d.spice_level,
        diet: d.veg_type,
        jain: d.jain_friendly,
        allergens: d.allergens,
        price: d.pricePaise,
        eta,
      });
      for (const m of members) {
        const p = m.p;
        if (!p || p.unresolved) continue;
        const reasons = evaluate(
          {
            ...m.owner,
            city: host.owner.city,
            lat: host.owner.lat,
            lng: host.owner.lng,
          },
          r,
          d,
          { diet: p.diet, exclude_allergens: p.allergens },
        ).reasons;
        if (
          p.avoid
            .split(/[,;]/)
            .some(
              (t) => normalize(t) && normalize(d.name).includes(normalize(t)),
            )
        )
          reasons.push("FOOD_EXCLUDED");
        if (reasons.length) issues.set(m.id + d.id, reasons);
        else allowed.get(m.id)!.add(d.id);
      }
    }
  return { members, host, c, foods, allowed, issues };
}
export function limit(t: Table, m: Diner) {
  return Math.min(
    m.owner.budgetPaise,
    m.p?.limit ?? Infinity,
    t.c.cap ?? Infinity,
  );
}
export function ceiling(t: Table) {
  return Math.min(t.c.budget, t.host.owner.budgetPaise);
}
export function divide(total: number, ids: string[]) {
  const ordered = [...ids].sort();
  return Object.fromEntries(
    ordered.map((id, i) => [
      id,
      Math.floor(total / ids.length) + Number(i < total % ids.length),
    ]),
  );
}
export function quoteGroup(t: Table, lines: Line[]): Bill {
  const ids = t.members.map((m) => m.id),
    costs = divide(0, ids),
    issues = new Set<string>(),
    qty = new Map<string, number>();
  let total = 0,
    eta = 0,
    restaurant = "",
    pool = 0;
  const items: Bill["items"] = [];
  for (const l of lines) {
    const d = t.foods.get(l.dish);
    if (!d) {
      issues.add("UNAVAILABLE");
      continue;
    }
    if (restaurant && restaurant !== d.restaurant)
      issues.add("RESTAURANT_CONFLICT");
    restaurant = d.restaurant;
    if (
      new Set(l.to).size !== l.to.length ||
      !ids.includes(l.owner) ||
      l.to.some((id) => !ids.includes(id))
    )
      issues.add("INVALID_RECIPIENT");
    for (const id of l.to)
      if (!t.allowed.get(id)?.has(l.dish)) issues.add("RECIPIENT_CONFLICT");
    qty.set(d.dish, (qty.get(d.dish) ?? 0) + l.quantity);
    if (qty.get(d.dish)! > 50) issues.add("INVALID_QUANTITY");
    const price = d.price * l.quantity;
    if (l.sponsor) costs[t.host.id] += price;
    else if (t.c.equal) pool += price;
    else
      for (const [k, v] of Object.entries(divide(price, l.to))) costs[k] += v;
    total += price;
    eta = Math.max(eta, d.eta);
    items.push({ ...l, ...d });
  }
  if (total > ceiling(t)) issues.add("BUDGET_EXCEEDED");
  const shares = divide(pool, ids);
  for (const m of t.members) {
    costs[m.id] += shares[m.id];
    if (costs[m.id] > limit(t, m)) issues.add("INDIVIDUAL_LIMIT");
  }

  if (t.c.deadline && !estimate(eta, t.c.deadline).fits) issues.add("DEADLINE");
  return { total, eta, costs, items, issues: [...issues] };
}
const sweet =
  /rasmalai|gulab jamun|chikki|custard|brownie|jalebi|kheer|ice cream|halwa|kulfi/;
function match(t: Table, m: Diner, d: Food) {
  const s = normalize(m.p!.taste + " " + t.c.meal),
    name = normalize(d.name);
  let score = 0;
  if (
    /mild|less spicy|kam teekha/.test(s)
      ? d.spice <= 2
      : /extra|extreme/.test(s)
        ? d.spice === 5
        : /spicy|teekha/.test(s)
          ? d.spice >= 4
          : /medium/.test(s) && d.spice >= 2 && d.spice <= 3
  )
    score += 2;
  if (
    (/sweet|meetha|dessert/.test(s) && sweet.test(name)) ||
    (/savoury/.test(s) && !sweet.test(name))
  )
    score += 2;
  if (
    (/light/.test(s) && /idli|salad|soup|poha/.test(name)) ||
    (/filling|dinner|lunch/.test(s) && /biryani|thali|rice|bhature/.test(name))
  )
    score++;
  if (s.split(/\s+/).some((x) => x.length > 3 && name.includes(x))) score += 2;
  if (
    [t.c.cuisine, m.p!.cuisine].some(
      (x) => x && normalize(d.cuisine).includes(normalize(x)),
    )
  )
    score += 2;
  return score;
}
// One labelled portion per seat. Reserve the minimum feasible completion cost
// before spending any slack. Evaluate slowest-item ETA at each distinct cutoff.
export function optimize(t: Table, restaurant?: string) {
  if (t.members.some((m) => !m.p)) return [];
  const cap = ceiling(t),
    byVenue = new Map<string, Food[]>();
  for (const d of t.foods.values())
    if (!restaurant || d.restaurant === restaurant) {
      if (!byVenue.has(d.restaurant)) byVenue.set(d.restaurant, []);
      byVenue.get(d.restaurant)!.push(d);
    }
  // A family match adds at most one tie preference. Never count it as a participant vote.
  const explicit = normalize(t.c.meal).match(
    /\b(breakfast|brunch|lunch|dinner|snack|late night)\b/,
  )?.[0];
  const meal = explicit ?? currentMeal();
  const occasion = t.c.meal
    .match(/family|friends|match|movie|birthday|study/i)?.[0]
    ?.toLowerCase();
  const affinity = (d: Food) =>
    mealHint(d.name, meal, occasion).length ? (explicit ? 1 : 0.35) : 0;
  const candidates = new Map<string, { plan: Plan; score: number }>();
  for (const foods of byVenue.values()) {
    const people = t.members
      .map((m) => ({
        m,
        choices: foods
          .filter(
            (d) =>
              t.allowed.get(m.id)!.has(d.dish) &&
              (t.c.equal || d.price <= limit(t, m)),
          )
          .map((d) => ({ d, fit: match(t, m, d) }))
          .sort(
            (a, b) =>
              a.d.price - b.d.price ||
              a.d.eta - b.d.eta ||
              b.d.rating - a.d.rating ||
              a.d.dish.localeCompare(b.d.dish),
          ),
      }))
      .sort(
        (a, b) =>
          a.choices.length - b.choices.length || a.m.id.localeCompare(b.m.id),
      );
    if (people.some((p) => !p.choices.length)) continue;
    const build = (chosen: Food[]) => {
      const lines = chosen.map((d, i) => ({
        dish: d.dish,
        id: people[i].m.id,
        owner: people[i].m.id,
        to: [people[i].m.id],
        quantity: 1,
        sponsor: false,
      }));
      const bill = quoteGroup(t, lines);
      if (bill.issues.length) return;
      const key = fingerprint(bill);
      const fits = chosen.map((d, i) => match(t, people[i].m, d)),
        matches = fits.filter(Boolean).length;
      const targetPenalty = t.c.target
        ? Math.abs(bill.total / t.members.length - t.c.target) / cap
        : 0;
      const score =
        -targetPenalty +
        matches * 5 +
        Math.min(...fits) * 2 +
        fits.reduce((a, b) => a + b, 0) +
        chosen.reduce((a, d) => a + affinity(d) + d.rating + d.stars / 2, 0) +
        new Set(chosen.map((d) => dishFamily(d.name))).size * 0.8 -
        bill.eta * (t.c.fast ? 0.5 : 0.07) -
        bill.total / cap;
      candidates.set(key, {
        plan: { ...bill, key, labels: [], matches, votes: 0 },
        score,
      });
    };
    for (const eta of new Set(foods.map((f) => f.eta))) {
      const cheapest = people
        .map((p) => p.choices.find((a) => a.d.eta <= eta)?.d)
        .filter((d): d is Food => !!d);
      if (cheapest.length === people.length) build(cheapest);
    }
    const chosen = people.map((p) => p.choices[0].d);
    for (let i = 0; i < people.length; i++) {
      const options = people[i].choices
        .map(({ d, fit }) => ({
          d,
          weight:
            fit * 4 +
            affinity(d) +
            d.rating -
            d.price / cap -
            d.eta * (t.c.fast ? 0.18 : 0.02) +
            (chosen.some((x) => dishFamily(x.name) === dishFamily(d.name))
              ? 0
              : 0.6),
        }))
        .sort((a, b) => b.weight - a.weight);
      const original = chosen[i];
      for (const { d } of options) {
        chosen[i] = d;
        const count = chosen.reduce((sum, x) => sum + x.price, 0);
        if (
          count <= cap &&
          (!t.c.equal ||
            t.members.every(
              (m) =>
                divide(
                  count,
                  t.members.map((p) => p.id),
                )[m.id] <= limit(t, m),
            ))
        )
          break;
        chosen[i] = original;
      }
    }
    build(chosen);
  }
  const ranked = [...candidates.values()]
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.plan.total - b.plan.total ||
        a.plan.key.localeCompare(b.plan.key),
    )
    .map((p) => p.plan);
  if (!ranked.length) return [];
  const best = ranked[0],
    cheap = [...ranked].sort((a, b) => a.total - b.total)[0],
    fast = [...ranked].sort((a, b) => a.eta - b.eta)[0];
  best.labels.push("Genie’s pick");
  cheap.labels.push("Best value");
  fast.labels.push("Fastest delivery");
  const out = [...new Set([best, cheap, fast])];
  for (const p of ranked)
    if (
      out.length < 3 &&
      !out.some((x) => x.items[0].restaurant === p.items[0].restaurant)
    ) {
      p.labels.push("Another kitchen");
      out.push(p);
    }
  return out;
}
