import { checkEvidence } from "@twiggy/commerce";
import { normalize } from "@twiggy/contracts";
import type { Memory, Profile } from "./state";
import type { Frame } from "./intent";
import { constraints } from "./intent";
import { categoriesFor } from "./food";
import { rejected } from "./diversity";
import type { z } from "zod";
import type { discovery } from "../mcp/schemas";

type Venue = z.infer<typeof discovery>["restaurants"][number];
type Dish = Venue["dishes"][number];
export function eligibleCard(
  v: Venue,
  d: Dish,
  m: Memory,
  p: Profile,
  frame: Frame,
  n: number,
) {
  const f = m.filters;
  if (
    !v.city ||
    v.is_open !== true ||
    !["veg", "nonveg", "egg"].includes(d.veg_type) ||
    !Number.isFinite(v.rating) ||
    !Number.isFinite(d.rating) ||
    d.spice_level < 0 ||
    d.spice_level > 5 ||
    !Number.isInteger(d.travel_minutes) ||
    d.travel_minutes < 0 ||
    !Number.isInteger(d.prep_minutes) ||
    d.prep_minutes < 0 ||
    !Array.isArray(d.allergens) ||
    typeof d.jain_friendly !== "boolean" ||
    !Number.isSafeInteger(n) ||
    n < 1 ||
    n > 50 ||
    !Number.isFinite(d.price_inr) ||
    d.price_inr < 0 ||
    !Number.isInteger(d.spice_level) ||
    !Number.isInteger(d.eta_minutes) ||
    d.eta_minutes !== d.travel_minutes + d.prep_minutes ||
    !d.name ||
    !d.dish_id ||
    !v.restaurant_id ||
    !v.cuisine ||
    !v.name
  )
    return false;
  if (
    checkEvidence(
      p,
      v,
      { ...d, pricePaise: Math.round(100 * d.price_inr) * n },
      d.eta_minutes,
      constraints(f),
    ).length
  )
    return false;
  if (
    m.rejectedCuisines?.includes(normalize(v.cuisine)) ||
    (f.cuisine && normalize(v.cuisine) !== normalize(f.cuisine)) ||
    // MCP filters venue stars. A venue cannot vouch for a lower-rated dish.
    v.rating < (f.min_rating ?? 0) ||
    d.rating < (f.min_rating ?? 0)
  )
    return false;
  if (
    frame.venue &&
    frame.venue !== v.restaurant_id &&
    normalize(frame.venue) !== normalize(v.name)
  )
    return false;
  if (m.pinnedVenue && v.restaurant_id !== m.pinnedVenue) return false;
  const name = normalize(d.name);
  if (
    frame.dish &&
    !(frame.dish === d.dish_id || name.includes(normalize(frame.dish)))
  )
    return false;
  if (frame.dish === "egg" && d.veg_type !== "egg") return false;
  if (m.variant && !name.endsWith("(" + m.variant + ")")) return false;
  if (
    m.excludedTerms?.some((k) => name.includes(k)) ||
    rejected(m, { ...d, restaurant_id: v.restaurant_id })
  )
    return false;
  const tags = f.taste_preferences ?? [],
    styles = categoriesFor(d.name, v.cuisine);
  // A starter or side can suit dinner without being a standalone main.
  // Keep named requests and explicitly light meals eligible.
  if (
    !frame.dish &&
    tags.some((t) => t === "lunch" || t === "dinner") &&
    !tags.includes("light") &&
    /\b(?:manchurian|chilli paneer|jeera rice|salad)\b/.test(name)
  )
    return false;
  // Breakfast staples can be a light lunch only when both attributes were requested.
  return tags.every(
    (tag) =>
      styles.has(tag) ||
      (tag === "lunch" && tags.includes("light") && styles.has("light")),
  );
}
