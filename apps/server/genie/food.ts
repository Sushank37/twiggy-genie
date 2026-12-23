import { mealTags, normalize, dishFamily as family } from "@twiggy/contracts";
import type { Category } from "./state";
export { family };
const groups: Partial<Record<Category, RegExp>> = {
  healthy: /salad|sprouts|millet|quinoa/,
};
// Style hints only. Never modify recorded diet, allergens, or spice from this table.
export function categoriesFor(name: string, cuisine: string) {
  const base = family(name);
  const styles = mealTags(name);
  const tags = new Set<Category>();
  for (const tag of [
    "light",
    "filling",
    "snack",
    "breakfast",
    "lunch",
    "dinner",
    "comfort",
  ] as const)
    if (styles.includes(tag)) tags.add(tag);
  if (styles.includes("dessert") || normalize(cuisine) === "desserts") {
    tags.add("dessert");
    tags.add("sweet");
  } else if (
    /paneer|chicken|biryani|thali|idli|rice|dosa|puri|pav|bhature|roll|vada|salad|khichdi|paratha|chaat|fried|fry|noodles|masala|curry|makhani|manchurian|upma|dabeli|rogan josh/.test(
      base,
    )
  ) {
    tags.add("savoury");
  }
  for (const [tag, re] of Object.entries(groups))
    if (re.test(base)) tags.add(tag as Category);
  return tags;
}
