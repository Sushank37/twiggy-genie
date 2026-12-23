import type { Dish, Restaurant, EvalUser } from "@prisma/client";
import { paise, type Limits } from "@twiggy/contracts";
import { evaluate } from "./policy";
import { Fault } from "./core";
type Venue = Omit<Restaurant, "description">;
export type Selection = Dish & { restaurant: Venue };
export type Line = { dish: Selection; quantity: number };
const rank = ["jain", "veg", "eggetarian", "nonveg"];
export function tighten(a: Limits, b: Limits = {}): Limits {
  const result = { ...a };
  if (b.diet && (!a.diet || rank.indexOf(b.diet) < rank.indexOf(a.diet)))
    result.diet = b.diet;
  result.exclude_allergens = [
    ...new Set([
      ...(a.exclude_allergens ?? []),
      ...(b.exclude_allergens ?? []),
    ]),
  ];
  for (const k of [
    "max_eta_minutes",
    "max_price",
    "under_price",
    "max_spice",
  ] as const) {
    if (b[k] !== undefined) result[k] = Math.min(b[k], a[k] ?? Infinity);
  }
  if (
    b.deliver_by &&
    (!a.deliver_by || Date.parse(b.deliver_by) < Date.parse(a.deliver_by))
  )
    result.deliver_by = b.deliver_by;
  if (b.min_spice !== undefined)
    result.min_spice = Math.max(b.min_spice, a.min_spice ?? 0);
  return result;
}
export function ceiling(
  profile: EvalUser & { account?: { ownerId: string } | null },
  q: Limits,
) {
  return Math.min(
    profile.account ? Infinity : profile.budgetPaise,
    q.max_price === undefined ? Infinity : paise(q.max_price),
    q.under_price === undefined ? Infinity : paise(q.under_price) - 1,
  );
}
export function bill(
  p: EvalUser & { account?: { ownerId: string } | null },
  lines: Line[],
  q: Limits,
) {
  const r = lines[0]?.dish.restaurant;
  if (lines.some((l) => l.dish.restaurant_id !== r.id))
    throw new Fault("RESTAURANT_CONFLICT", {
      current_restaurant: r.name,
      action: "Clear the current cart first to switch restaurants.",
    });
  const total = lines.reduce(
    (sum, l) => sum + l.quantity * l.dish.pricePaise,
    0,
  );
  const cap = ceiling(p, q);
  const items = lines
    .map(({ dish: d, quantity }) => {
      const { reasons, eta_minutes } = evaluate(p, d.restaurant, d, q);
      return {
        dish_id: d.id,
        name: d.name,
        quantity,
        unit_inr: d.pricePaise / 100,
        line_inr: (d.pricePaise * quantity) / 100,
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        allergens: d.allergens,
        spice_level: d.spice_level,
        prep_minutes: d.prep_minutes,
        eta_minutes,
        reasons,
      };
    })
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  const reasons = [...new Set(items.flatMap((i) => i.reasons))];
  if (total > cap && !reasons.includes("BUDGET_EXCEEDED"))
    reasons.push("BUDGET_EXCEEDED");
  return {
    restaurant: r ? { id: r.id, name: r.name } : null,
    items,
    constraints: q,
    subtotal_inr: total / 100,
    total_inr: total / 100,
    ...(p.account
      ? {
          preferred_budget_inr: p.budgetPaise / 100,
          over_preferred_inr: Math.max(0, total - p.budgetPaise) / 100,
        }
      : {}),
    budget_inr: (Number.isFinite(cap) ? cap : p.budgetPaise) / 100,
    remaining_inr: ((Number.isFinite(cap) ? cap : p.budgetPaise) - total) / 100,
    eta_minutes: Math.max(0, ...items.map((i) => i.eta_minutes)),
    reasons,
  };
}
export type Bill = ReturnType<typeof bill>;
export function recovery(
  p: EvalUser,
  lines: Line[],
  q: Limits,
  focus: Line,
  candidates: Selection[],
) {
  const rest = lines.filter((l) => l !== focus);
  const room =
    ceiling(p, q) -
    rest.reduce((s, l) => s + l.quantity * l.dish.pricePaise, 0);
  const lower = Math.floor(room / focus.dish.pricePaise);
  const allowed = (dish: Selection, quantity: number) =>
    !bill(p, [...rest, { dish, quantity }], q).reasons.length;
  const alternatives = candidates
    .filter(
      (d) =>
        !lines.some((l) => l.dish.id === d.id) && allowed(d, focus.quantity),
    )
    .sort((a, b) => b.rating - a.rating || a.id.localeCompare(b.id))
    .slice(0, 3)
    .map((d) => ({
      dish_id: d.id,
      name: d.name,
      quantity: focus.quantity,
      unit_inr: d.pricePaise / 100,
      total_inr: (ceiling(p, q) - room + d.pricePaise * focus.quantity) / 100,
    }));
  return {
    dish_id: focus.dish.id,
    lower_quantity:
      lower > 0 && lower < focus.quantity && allowed(focus.dish, lower)
        ? lower
        : null,
    alternatives,
  };
}
