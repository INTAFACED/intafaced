-- svc-academy · a staff lesson's own reader address and when learners first saw it (AC-articles-02, J-academy-01 #6)
-- Reversal: 20261211120000_lesson_addresses.down.sql
--
-- Staff give a lesson an address (`admin.setLessonAddress`), and with it the decision that a visitor reads it at
-- /academy/<address> without an account. An address is never an Academy tab, a shipped lesson's slug or another
-- lesson's address; clearing it takes the lesson off the public reader. `first_published_at` is set by the lesson's
-- first publish and never moved, so the reader shows the date learners first saw it; a later publish is its update.

ALTER TABLE "academy"."course_items" ADD COLUMN IF NOT EXISTS "address" text;
ALTER TABLE "academy"."course_items" ADD COLUMN IF NOT EXISTS "first_published_at" timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS "course_items_address_uq" ON "academy"."course_items" ("address") WHERE "address" IS NOT NULL;
