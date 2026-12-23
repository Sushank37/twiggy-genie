export const points = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
} as const;
export const cities = Object.keys(points) as (keyof typeof points)[];
export const diets = ["veg", "jain", "eggetarian", "nonveg"] as const;
export const allergens = [
  "peanut",
  "tree_nut",
  "soy",
  "dairy",
  "gluten",
  "egg",
  "shellfish",
] as const;
export const cuisines = [
  "South Indian",
  "Chinese",
  "Street Food",
  "Healthy",
  "North Indian",
  "Seafood",
  "Biryani",
  "Desserts",
];

export const dishFamily = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/[_\s-]+/g, " ")
    .replace(/(?: \((?:regular|large|combo|special|coastal)\))+$/, "");
export * from "./comparison";
export * from "./voice";
export * from "./time";
export * from "./occasion";

import type { Preference } from "./taste";
import { mealTags } from "./occasion";
export const styles = [
  "sweet",
  "savoury",
  "spicy",
  "mild",
  "filling",
  "light",
  "fast",
  "value",
  "variety",
] as const;
export const foodWords = [
  "paneer",
  "dosa",
  "rice",
  "chicken",
  "biryani",
  "idli",
  "paratha",
  "noodles",
  "mushroom",
  "salad",
  "chaat",
  "vada",
  "thali",
  "khichdi",
  "dal",
  "roll",
  "rasmalai",
  "gulab jamun",
] as const;
export const knownCuisines = cuisines;

export function matchesTaste(
  item: Preference,
  d: {
    name: string;
    restaurant_id: string;
    cuisine: string;
    price_inr: number;
    spice_level: number;
  },
) {
  const v = dishFamily(item.value),
    key = dishFamily(d.name);
  switch (item.kind) {
    case "restaurant":
      return d.restaurant_id === item.value;
    case "dish":
      return key === v || key.split(" ").includes(v);
    case "cuisine":
      return dishFamily(d.cuisine) === v;
    case "typical":
      return d.price_inr <= Number(v);
    case "style": {
      const tags = mealTags(d.name);
      const dessert = tags.includes("dessert") || d.cuisine === "Desserts";
      return v === "spicy"
        ? d.spice_level >= 4
        : v === "mild"
          ? d.spice_level <= 2
          : v === "sweet"
            ? dessert
            : v === "savoury"
              ? !dessert && tags.length > 0
              : tags.includes(v);
    }
  }
}
