DROP INDEX IF EXISTS "trade"."orders_hold_stranded_idx";
DROP INDEX IF EXISTS "trade"."orders_closed_hold_unchecked_idx";
ALTER TABLE "trade"."orders" DROP COLUMN IF EXISTS "hold_stranded_at";
ALTER TABLE "trade"."orders" DROP COLUMN IF EXISTS "hold_checked_at";
ALTER TABLE "trade"."orders" DROP COLUMN IF EXISTS "close_retried_at";
ALTER TABLE "trade"."orders" DROP COLUMN IF EXISTS "engine_left_reason";
DROP INDEX IF EXISTS "trade"."fills_unbooked_idx";
ALTER TABLE "trade"."fills" DROP COLUMN IF EXISTS "pay_tried_at";
ALTER TABLE "trade"."fills" DROP COLUMN IF EXISTS "booked_at";
