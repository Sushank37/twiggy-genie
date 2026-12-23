BEGIN;
ALTER TABLE "Restaurant"
 ADD CONSTRAINT venue_bounds CHECK (
   lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180
   AND rating BETWEEN 0 AND 5 AND price_band BETWEEN 1 AND 4
 );
ALTER TABLE "Dish"
 ALTER COLUMN allergens SET NOT NULL,
 ADD CONSTRAINT dish_bounds CHECK (
   spice_level BETWEEN 0 AND 5 AND "pricePaise" > 0
   AND prep_minutes > 0 AND rating BETWEEN 0 AND 5
 );
ALTER TABLE "EvalUser"
 ALTER COLUMN allergens SET NOT NULL,
 ADD CONSTRAINT profile_bounds CHECK (
   "budgetPaise" >= 0 AND (lat IS NULL) = (lng IS NULL)
   AND lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180
 );
COMMIT;
