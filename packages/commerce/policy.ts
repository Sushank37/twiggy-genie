import type { Dish, EvalUser, Restaurant, Diet } from "@prisma/client";
import { estimate, points, paise, type Filters } from "@twiggy/contracts";
export type Customer = { account?: { ownerId: string } | null } & Pick<
  EvalUser,
  "city" | "diet" | "allergens" | "budgetPaise" | "lat" | "lng"
>;
type Venue = Omit<Restaurant, "description">;
const radians = Math.PI / 180;
export function delivery(p: Customer, r: Venue) {
  const explicit = p.lat !== null && p.lng !== null;
  const [lat, lng] = explicit
    ? [p.lat!, p.lng!]
    : points[p.city as keyof typeof points];
  const a =
    Math.sin(((r.lat - lat) * radians) / 2) ** 2 +
    Math.cos(lat * radians) *
      Math.cos(r.lat * radians) *
      Math.sin(((r.lng - lng) * radians) / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
  return {
    distance_km: Number(km.toFixed(3)),
    travel_minutes: Math.ceil((km * 60) / 25),
    origin: explicit ? "coordinates" : "city_estimate",
  };
}
type FoodEvidence = Pick<
  Dish,
  "veg_type" | "jain_friendly" | "pricePaise" | "allergens" | "spice_level"
>;
function permits(diet: Diet, d: FoodEvidence) {
  switch (diet) {
    case "jain":
      return d.veg_type === "veg" && d.jain_friendly;
    case "veg":
      return d.veg_type === "veg";
    case "eggetarian":
      return d.veg_type === "veg" || d.veg_type === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}
export function evaluate(
  p: Customer,
  r: Venue,
  d: Dish,
  q: Partial<Filters> = {},
) {
  const trip = delivery(p, r);
  const eta_minutes = trip.travel_minutes + d.prep_minutes;
  return {
    reasons: checkEvidence(p, r, d, eta_minutes, q),
    eta_minutes,
    ...trip,
  };
}
// The same decision on catalogue rows and validated MCP projections.
// A quoted line carries its full amount in paise, including all portions.
export function checkEvidence(
  p: Pick<Customer, "account" | "diet" | "city" | "budgetPaise" | "allergens">,
  r: Pick<Venue, "city" | "is_open">,
  d: FoodEvidence,
  eta_minutes: number,
  q: Partial<Filters> = {},
) {
  const reasons: string[] = [];
  if (!r.is_open) reasons.push("RESTAURANT_CLOSED");
  if (r.city !== p.city || (q.city && q.city !== p.city))
    reasons.push("CITY_MISMATCH");
  if (
    !permits(p.diet, d) ||
    (q.diet && !permits(q.diet, d)) ||
    (q.veg === "true" && !permits("veg", d)) ||
    (q.jain_friendly === "true" && !permits("jain", d))
  )
    reasons.push("DIET_CONFLICT");
  if (
    [...p.allergens, ...(q.exclude_allergens ?? [])].some((a) =>
      d.allergens.includes(a),
    )
  )
    reasons.push("ALLERGEN_CONFLICT");
  if (
    (!p.account && d.pricePaise > p.budgetPaise) ||
    (q.max_price !== undefined && d.pricePaise > paise(q.max_price)) ||
    (q.under_price !== undefined && d.pricePaise >= paise(q.under_price))
  )
    reasons.push("BUDGET_EXCEEDED");
  if (q.deliver_by && !estimate(eta_minutes, q.deliver_by).fits)
    reasons.push("DEADLINE_EXCEEDED");
  if (eta_minutes > (q.max_eta_minutes ?? Infinity))
    reasons.push("ETA_EXCEEDED");
  if (d.spice_level < (q.min_spice ?? 0) || d.spice_level > (q.max_spice ?? 5))
    reasons.push("SPICE_MISMATCH");
  return reasons;
}
