DROP INDEX IF EXISTS "trade"."orders_closed_hold_unchecked_idx";
ALTER TABLE "trade"."orders" DROP COLUMN IF EXISTS "hold_checked_at";
DROP INDEX IF EXISTS "trade"."fills_unbooked_idx";
ALTER TABLE "trade"."fills" DROP COLUMN IF EXISTS "booked_at";
