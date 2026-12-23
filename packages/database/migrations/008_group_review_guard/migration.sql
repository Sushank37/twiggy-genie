BEGIN;
-- Any catalogue edit affecting a table permanently retires its old proof,
-- even if the catalogue value is later restored.
CREATE FUNCTION retire_group_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "DiningGroup" AS g SET
    state='OPEN', version=version+1, proof=NULL, ack=NULL, binding=NULL, until=NULL
 WHERE state IN ('LOCKED','REVIEW','SECOND')
 AND EXISTS (SELECT 1 FROM jsonb_array_elements(g.lines) l
    JOIN "Dish" AS d ON d.id=l->>'dish'
    WHERE (TG_TABLE_NAME='Dish' AND d.id=NEW.id)
       OR (TG_TABLE_NAME='Restaurant' AND d.restaurant_id=NEW.id));
 RETURN NEW;
END $$;
CREATE TRIGGER together_dish AFTER UPDATE ON "Dish" FOR EACH ROW
 WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION retire_group_review();
CREATE TRIGGER together_venue AFTER UPDATE ON "Restaurant" FOR EACH ROW
 WHEN ((OLD.is_open,OLD.city,OLD.lat,OLD.lng,OLD.name,OLD.rating,OLD.cuisine)
   IS DISTINCT FROM (NEW.is_open,NEW.city,NEW.lat,NEW.lng,NEW.name,NEW.rating,NEW.cuisine))
 EXECUTE FUNCTION retire_group_review();
COMMIT;
