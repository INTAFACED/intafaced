-- Reverses 20261203052254_blueprint_lifecycle_ordering.sql.
-- intafaced:destructive drops stored blueprint lifecycle tombstones and the profile blueprint event watermark; profiles.blueprint_id stays.
DROP TABLE IF EXISTS "identity"."blueprint_lifecycle";
ALTER TABLE "identity"."profiles" DROP COLUMN IF EXISTS "blueprint_event_at";
