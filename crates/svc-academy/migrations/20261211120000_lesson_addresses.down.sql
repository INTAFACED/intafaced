-- intafaced:destructive — reversal of 20261211120000_lesson_addresses.sql
-- The lessons' public addresses and first publish times go; every lesson stays, readable as before by its course.
DROP INDEX IF EXISTS "academy"."course_items_address_uq";
ALTER TABLE "academy"."course_items" DROP COLUMN IF EXISTS "first_published_at";
ALTER TABLE "academy"."course_items" DROP COLUMN IF EXISTS "address";
