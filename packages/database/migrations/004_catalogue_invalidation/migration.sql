BEGIN;
-- Retire authorizations even if the venue reopens or the price is restored
-- before the next request. Re-importing identical records is a no-op.
CREATE FUNCTION expire_catalogue_previews() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "OrderConfirmation" AS oc SET "invalidatedAt"=CURRENT_TIMESTAMP
 WHERE oc."usedAt" IS NULL AND oc."invalidatedAt" IS NULL
 AND EXISTS (
   SELECT 1 FROM "CartItem" AS ci JOIN "Dish" AS d ON d.id=ci."dishId"
   WHERE ci."cartId"=oc."cartId" AND
     ((TG_TABLE_NAME='Restaurant' AND d.restaurant_id=NEW.id)
       OR (TG_TABLE_NAME='Dish' AND d.id=NEW.id))
 );
 RETURN NEW;
END $$;
CREATE TRIGGER dish_recheck AFTER UPDATE ON "Dish" FOR EACH ROW
 WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION expire_catalogue_previews();
CREATE TRIGGER venue_recheck AFTER UPDATE ON "Restaurant" FOR EACH ROW
 WHEN ((OLD.is_open,OLD.city,OLD.lat,OLD.lng,OLD.name) IS DISTINCT FROM
       (NEW.is_open,NEW.city,NEW.lat,NEW.lng,NEW.name))
 EXECUTE FUNCTION expire_catalogue_previews();
CREATE INDEX item_lookup ON "CartItem" ("dishId");
COMMIT;
