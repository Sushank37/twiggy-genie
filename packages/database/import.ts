import { db } from "./index";
import { catalogue } from "./archive";
export async function seed() {
  const { restaurants, dishes } = catalogue();
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`INSERT INTO "Restaurant" SELECT * FROM jsonb_populate_recordset(null::"Restaurant", ${JSON.stringify(restaurants)}::jsonb)
 ON CONFLICT(id) DO UPDATE SET (name,city,cuisine,description,lat,lng,rating,open_hours,is_open,price_band)=(excluded.name,excluded.city,excluded.cuisine,excluded.description,excluded.lat,excluded.lng,excluded.rating,excluded.open_hours,excluded.is_open,excluded.price_band)`;
      await tx.$executeRaw`INSERT INTO "Dish" SELECT * FROM jsonb_populate_recordset(null::"Dish", ${JSON.stringify(dishes)}::jsonb)
 ON CONFLICT(id) DO UPDATE SET (restaurant_id,name,veg_type,jain_friendly,spice_level,allergens,"pricePaise",prep_minutes,rating)=(excluded.restaurant_id,excluded.name,excluded.veg_type,excluded.jain_friendly,excluded.spice_level,excluded.allergens,excluded."pricePaise",excluded.prep_minutes,excluded.rating)`;
      const counts = {
        restaurants: await tx.restaurant.count(),
        dishes: await tx.dish.count(),
      };
      if (counts.restaurants !== 120 || counts.dishes !== 3000)
        throw Error("Unexpected catalogue totals, rolling back");
      return counts;
    },
    { timeout: 30000 },
  );
}
