import { z } from "zod";
export function normalize(s: string) {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .trim()
    .replace(/[_\s-]+/g, " ");
}
const aliases = new Map(
  Object.entries({
    peanuts: "peanut",
    mungphali: "peanut",
    moongphali: "peanut",
    moongfalee: "peanut",
    mongfali: "peanut",
    kaju: "tree_nut",
    badam: "tree_nut",
    badaam: "tree_nut",
    pista: "tree_nut",
    akhrot: "tree_nut",
    doodh: "dairy",
    dudh: "dairy",
    gehu: "gluten",
    gehun: "gluten",
    gehoon: "gluten",
    anda: "egg",
    ande: "egg",
    groundnut: "peanut",
    groundnuts: "peanut",
    moongfali: "peanut",
    "tree nuts": "tree_nut",
    almonds: "tree_nut",
    cashews: "tree_nut",
    walnuts: "tree_nut",
    pistachio: "tree_nut",
    hazelnut: "tree_nut",
    "ground nut": "peanut",
    "ground nuts": "peanut",
    "pea nut": "peanut",
    mungfali: "peanut",
    "soy beans": "soy",
    soybeans: "soy",
    "soy bean": "soy",
    "shell fish": "shellfish",
    crab: "shellfish",
    lobster: "shellfish",
    cashew: "tree_nut",
    almond: "tree_nut",
    walnut: "tree_nut",
    soya: "soy",
    soybean: "soy",
    milk: "dairy",
    wheat: "gluten",
    eggs: "egg",
    shrimp: "shellfish",
    prawn: "shellfish",
    prawns: "shellfish",
  }),
);
export const allergen = z
  .string()
  .max(40)
  .transform(normalize)
  .transform((a) => aliases.get(a) ?? a.replaceAll(" ", "_"))
  .pipe(z.enum(allergens));
// Longest match keeps a specific tree nut or ground nut from expanding to both.
const terms = [
  ...new Set([...aliases.keys(), ...allergens.map(normalize), "nut", "nuts"]),
].sort((a, b) => b.length - a.length);
const allergenMention = new RegExp("\\b(?:" + terms.join("|") + ")\\b", "g");
export function mentionedAllergens(text: string) {
  const found = new Set<z.infer<typeof allergen>>();
  for (const [term] of normalize(text).matchAll(allergenMention)) {
    if (term === "nuts" || term === "nut") {
      found.add("tree_nut");
      found.add("peanut");
    } else found.add(allergen.parse(term));
  }
  return [...found];
}
const exclusions = z
  .array(allergen)
  .max(24)
  .transform((a) => [...new Set(a)]);
const city = z
  .string()
  .max(50)
  .transform((s) => cities.find((c) => normalize(c) === normalize(s)))
  .pipe(z.enum(cities));
const diet = z.string().max(20).transform(normalize).pipe(z.enum(diets));
const money = z.number().min(0).max(1000000).multipleOf(0.01);
export const profile = z
  .strictObject({
    city,
    diet,
    allergens: exclusions.default([]),
    budget: money.default(500),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.lat === undefined) === (p.lng === undefined));
const decimal = z
  .string()
  .regex(/^\d{1,7}(\.\d{1,2})?$/)
  .transform(Number);
const integer = (min: number, max: number) =>
  decimal.pipe(z.int().min(min).max(max));
const term = z.string().max(100).transform(normalize).pipe(z.string().min(1));
export const query = z
  .strictObject({
    city: city.optional(),
    diet: diet.optional(),
    veg: z.enum(["true", "false"]).optional(),
    jain_friendly: z.enum(["true", "false"]).optional(),
    exclude_allergens: z
      .string()
      .max(500)
      .transform((s) => s.split(","))
      .pipe(exclusions)
      .optional(),
    query: term.optional(),
    restaurant: term.optional(),
    dish: term.optional(),
    cuisine: term.optional(),
    min_rating: decimal.pipe(z.number().min(0).max(5)).optional(),
    max_price: decimal.pipe(money).optional(),
    under_price: decimal.pipe(money).optional(),
    min_spice: integer(0, 5).optional(),
    max_spice: integer(0, 5).optional(),
    deliver_by: z.iso.datetime().optional(),
    max_eta_minutes: integer(0, 1440).optional(),
    page: integer(1, 100000).default(1),
    limit: integer(1, 100).default(20),
    sort: z.enum(["rating", "price", "eta", "name"]).default("rating"),
  })
  .refine((q) => (q.min_spice ?? 0) <= (q.max_spice ?? 5));
export type Filters = z.infer<typeof query>;
export const paise = (inr: number) => Math.round(inr * 100);
import { cities, allergens, diets } from "./options";
export * from "./options";

export const address = z
  .strictObject({
    label: z.string().trim().min(1).max(40),
    street: z.string().trim().min(3).max(240),
    city,
    lat: profile.shape.lat,
    lng: profile.shape.lng,
  })
  .refine((a) => (a.lat === undefined) === (a.lng === undefined));
const name = z.string().trim().min(1).max(100);
export const login = z.strictObject({
  email: z.email().max(254).toLowerCase(),
  password: z.string().min(12).max(128),
});
export const register = login.extend({
  fullName: name,
  address,
  diet,
  allergens: exclusions.default([]),
  budget: money.default(500),
});
export const settings = z
  .strictObject({
    preferenceMemory: z.boolean().optional(),
    fullName: name.optional(),
    diet: diet.optional(),
    allergens: exclusions.optional(),
    budget: money.optional(),
    cuisines: z.array(z.string().trim().min(1).max(50)).max(12).optional(),
    spice: z.int().min(0).max(5).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0);
export const limits = z.strictObject({
  diet: diet.optional(),
  exclude_allergens: exclusions.optional(),
  max_price: money.optional(),
  under_price: money.min(0.01).optional(),
  deliver_by: z.iso.datetime().optional(),
  max_eta_minutes: z.int().min(0).max(1440).optional(),
  min_spice: z.int().min(0).max(5).optional(),
  max_spice: z.int().min(0).max(5).optional(),
});
export type Limits = z.infer<typeof limits>;
export const dishId = z.string().regex(/^D\d{4}$/);
const quantity = z.int().min(1).max(50);
export const version = z.strictObject({
  expected_cart_version: z.int().nonnegative().optional(),
});
export const edit = version.extend({ constraints: limits.optional() });
export const addition = edit.extend({
  dish_id: dishId,
  quantity: quantity.default(1),
});
export const change = edit.extend({ quantity });
export const swap = edit.extend({
  replace_dish_id: dishId,
  dish_id: dishId,
  quantity: quantity.optional(),
});
export * from "./together";
export * from "./taste";
