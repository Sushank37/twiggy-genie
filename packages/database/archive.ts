import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { z } from "zod";
import { cities, allergens, paise } from "@twiggy/contracts";
export const filename = "1797832421911-twiggy_genie_v1.zip";
export const local = () =>
  process.env.DATASET_ZIP ||
  (existsSync(filename) ? filename : "data/raw/" + filename);
const rating = z.number().min(0).max(5);
const restaurant = z.strictObject({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(cities),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  rating,
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.int().min(1).max(4),
});
const dish = z.strictObject({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: restaurant.shape.id,
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.int().min(0).max(5),
  allergens: z.array(z.enum(allergens)),
  price: z.int().positive().max(1000000),
  prep_minutes: z.int().positive(),
  rating,
});
export function decode(bytes: Uint8Array) {
  if (
    createHash("sha256").update(bytes).digest("hex") !==
    "c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f"
  )
    throw Error("Unexpected dataset checksum");
  const root = "twiggy_genie_v1/";
  const entries = unzipSync(bytes, {
    filter: (e) =>
      [root + "restaurants.json", root + "dishes.json"].includes(e.name) &&
      e.originalSize <= 1000000,
  });
  const read = (name: string): unknown =>
    JSON.parse(strFromU8(entries[root + name + ".json"]));
  const restaurants = restaurant.array().length(120).parse(read("restaurants"));
  const dishes = dish
    .array()
    .length(3000)
    .parse(read("dishes"))
    .map(({ price, ...d }) => ({ ...d, pricePaise: paise(price) }));
  if (
    new Set(restaurants.map((r) => r.id)).size !== 120 ||
    new Set(dishes.map((d) => d.id)).size !== 3000 ||
    cities.some((c) => restaurants.filter((r) => r.city === c).length !== 20) ||
    restaurants.some(
      (r) => dishes.filter((d) => d.restaurant_id === r.id).length !== 25,
    )
  )
    throw Error("Invalid catalogue references or counts");
  return { restaurants, dishes };
}
export function catalogue() {
  const path = local();
  if (statSync(path).size > 2000000) throw Error("Archive too large");
  return decode(readFileSync(path));
}
