import { dishFamily } from "./options";
import { periodMeal, localTime } from "./time";

// Soft suitability only. Unknown families get no boost. Never infer ingredients or servings.
const styles: Record<string, RegExp> = {
  breakfast: /idli|dosa|upma|paratha|medu vada|vada pav|poha/,
  brunch: /bhature|dosa|paratha|idli|pav bhaji|upma/,
  lunch:
    /paneer|chicken|biryani|rice|thali|dosa|bhature|khichdi|paratha|noodles|masala|curry|makhani|rogan josh|salad|fish fry/,
  dinner:
    /paneer|chicken|biryani|rice|thali|dosa|khichdi|paratha|noodles|masala|curry|makhani|rogan josh|manchurian|fish fry/,
  snack: /puri|chikki|chaat|vada|dabeli|roll|brownie/,
  "street food": /puri|chaat|vada pav|dabeli|roll|pav bhaji/,
  dessert:
    /^(rasmalai|gulab jamun|fruit custard|chocolate brownie|peanut chikki)$/,
  light: /salad|idli|sprouts|upma|bhel puri|poha/,
  filling: /biryani|thali|bhature|paratha|pav bhaji|dal makhani|rice|khichdi/,
  comfort: /khichdi|makhani|paratha|rice|idli|pav bhaji|butter masala/,
  "quick bite": /puri|vada|roll|dabeli|chikki|dosa|idli|chaat/,
  "late night":
    /roll|noodles|biryani|khichdi|brownie|jamun|custard|rasmalai|dabeli|pav bhaji/,
  shareable: /biryani|paneer|manchurian|chaat|jamun|brownie|noodles/,
};
export function mealTags(name: string) {
  const base = dishFamily(name);
  return Object.keys(styles).filter((x) => styles[x].test(base));
}
export const currentMeal = (now?: number) => periodMeal[localTime(now).period];
export function mealHint(name: string, meal: string, occasion?: string) {
  const tags = mealTags(name);
  const style =
    occasion === "birthday"
      ? "dessert"
      : occasion === "friends" || occasion === "family"
        ? "shareable"
        : occasion === "study" || occasion === "movie" || occasion === "match"
          ? "snack"
          : occasion === "college" ||
              occasion === "travel" ||
              occasion === "break"
            ? "quick bite"
            : undefined;
  return [meal, style].filter((x): x is string => !!x && tags.includes(x));
}
