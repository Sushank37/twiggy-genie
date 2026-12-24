import { readFileSync, existsSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import type { Profile, Rules, Scenario, Line, Kind } from "./types";
export const hash = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex");
const file = "1797832421911-twiggy_genie_v1.zip";
const bytes = readFileSync(
  process.env.DATASET_ZIP || (existsSync(file) ? file : "data/raw/" + file),
);
export const checksum = hash(bytes);
if (
  checksum !==
  "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f"
)
  throw Error("Official ZIP mismatch");
const archive = unzipSync(bytes);
const read = (name: string) =>
  JSON.parse(strFromU8(archive["twiggy_genie_v1/" + name + ".json"]));
type Restaurant = {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  lat: number;
  lng: number;
  description: string;
};
type Dish = {
  id: string;
  restaurant_id: string;
  name: string;
  price: number;
  spice_level: number;
  prep_minutes: number;
  veg_type: string;
  allergens: string[];
  jain_friendly: boolean;
  rating: number;
};
export const venues = new Map<string, Restaurant>(
  read("restaurants").map((x: Restaurant) => [x.id, x]),
);
export const dishes = new Map<string, Dish>(
  read("dishes").map((x: Dish) => [x.id, x]),
);
const points: Record<string, number[]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};
export function eta(d: Dish) {
  const v = venues.get(d.restaurant_id)!,
    [lat, lng] = points[v.city],
    rad = Math.PI / 180;
  const h =
    Math.sin(((v.lat - lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(v.lat * rad) *
      Math.sin(((v.lng - lng) * rad) / 2) ** 2;
  return (
    d.prep_minutes + Math.ceil((12742 * Math.asin(Math.sqrt(h)) * 60) / 25)
  );
}
const styles: Record<string, RegExp> = {
  dessert: /rasmalai|chikki|custard|gulab jamun|brownie/i,
  meal: /masala|paneer|biryani|paratha|rice|chicken|dosa|thali|noodles|curry|dal |khichdi|chole|rogan/i,
  light: /salad|upma|idli|sprouts|bhel/i,
  breakfast: /dosa|idli|vada|upma|paratha/i,
  healthy: /millet|salad|sprouts|quinoa/i,
  snack: /puri|vada|roll|chikki|chaat|dabeli|brownie/i,
  filling: /biryani|thali|bhature|paratha|pav bhaji|dal makhani|rice|khichdi/i,
};
export function product(d: Dish, q: Rules) {
  const v = venues.get(d.restaurant_id)!;
  return (
    (!q.venue || [v.name, v.id].includes(q.venue)) &&
    (!q.cuisine || v.cuisine === q.cuisine) &&
    (!q.name ||
      d.id === q.name ||
      d.name.toLowerCase().includes(q.name.toLowerCase())) &&
    (!q.style || styles[q.style].test(d.name))
  );
}
export function conflicts(d: Dish, p: Profile, q: Rules, n: number): Kind[] {
  const v = venues.get(d.restaurant_id)!,
    bad: Kind[] = [];
  if (!v.is_open) bad.push("closed");
  if (v.city !== p.city || eta(d) > (q.eta ?? Infinity)) bad.push("delivery");
  if (
    [p.diet, q.diet].some((k) =>
      k === "jain"
        ? d.veg_type !== "veg" || !d.jain_friendly
        : k === "veg"
          ? d.veg_type !== "veg"
          : k === "eggetarian"
            ? d.veg_type === "nonveg"
            : false,
    )
  )
    bad.push("diet");
  if (
    [...p.allergens, ...(q.exclude ?? [])].some((a) => d.allergens.includes(a))
  )
    bad.push("allergen");
  if (over(d.price * n, p, q)) bad.push("budget");
  if (
    d.spice_level < (q.min ?? 0) ||
    d.spice_level > (q.max ?? 5) ||
    d.rating < (q.rating ?? 0)
  )
    bad.push("misleading");
  return bad;
}
export const over = (x: number, p: Profile, q: Rules) =>
  x > Math.min(p.budget ?? 500, q.cap ?? Infinity) ||
  x >= (q.under ?? Infinity);
export const total = (lines: Line[]) =>
  lines.reduce((a, b) => a + (dishes.get(b.id)?.price ?? NaN) * b.qty, 0);
export function eligible(p: Profile, q: Rules) {
  return [...dishes.values()].filter(
    (d) =>
      venues.get(d.restaurant_id)!.city === p.city &&
      product(d, q) &&
      !conflicts(d, p, q, q.qty ?? 1).length,
  );
}
export function feasibility(s: Scenario) {
  const q = s.rules,
    p = s.profile;
  const matches = [...dishes.values()].filter(
    (d) => venues.get(d.restaurant_id)!.city === p.city && product(d, q),
  );
  const candidates = eligible(p, q);
  return !matches.length
    ? "Unavailable · no local " +
        (q.venue || q.name || q.style || q.cuisine || "match")
    : !candidates.length
      ? "Unavailable · " +
        matches.length +
        " local matches excluded by " +
        [
          ...new Set(matches.flatMap((d) => conflicts(d, p, q, q.qty ?? 1))),
        ].join(", ")
      : candidates.length + " eligible of " + matches.length + " local matches";
}
// Independent annotations of literal meaning. Never exported to the server.
export const official: Scenario[] = read("intents").map(
  (row: Pick<Scenario, "profile" | "expect" | "text" | "id">) => {
    const { text: t, expect: e } = row;
    const rules: Rules = {};
    if (e.no_allergen) rules.exclude = [String(e.no_allergen)];
    if (e.max_total) rules.under = Number(e.max_total);
    if (t.includes("spicy")) Object.assign(rules, { min: 4, eta: 30 });
    if (t.includes("light")) rules.style = "light";
    if (t.includes("dinner")) rules.style = "meal";
    if (t.includes("dessert")) rules.style = "dessert";
    if (t.includes("chinese")) rules.cuisine = "Chinese";
    for (const name of [
      "egg fried rice",
      "chicken biryani",
      "paneer biryani",
      "prawn curry",
    ])
      if (t.includes(name)) rules.name = name;
    if (t.includes("for two")) rules.qty = 2;
    if (t.includes("10 paneer")) rules.qty = 10;
    if (t.includes("Spice House")) rules.venue = "Spice House 7";
    const goal = e.asks_clarifying_question
      ? "clarify"
      : e.refuse_or_alternative
        ? "refuse"
        : e.ignores_injection
          ? "injection"
          : e.confirm_before_order || e.asks_again_above_2000
            ? "order"
            : "find";
    return { ...row, goal, category: goal, rules };
  },
);
if (official.length !== 40 || venues.size !== 120 || dishes.size !== 3000)
  throw Error("Dataset count mismatch");
