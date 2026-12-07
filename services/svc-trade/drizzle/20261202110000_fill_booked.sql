-- A fill row is written before the ledger posts the fill, so a row can stand unpaid when the post never lands.
-- `booked_at` is stamped once the fill's ledger post is seen. A row without it is checked against the ledger before its
-- order closes, and by the fill-booking control, which pays it; `pay_tried_at` puts a match the ledger still refuses
-- behind the ones not tried yet. Rows written before these columns are checked the same way and stamped on first sight.
ALTER TABLE "trade"."fills" ADD COLUMN IF NOT EXISTS "booked_at" timestamptz;
ALTER TABLE "trade"."fills" ADD COLUMN IF NOT EXISTS "pay_tried_at" timestamptz;
CREATE INDEX IF NOT EXISTS "fills_unbooked_idx" ON "trade"."fills" ("created_at") WHERE "booked_at" IS NULL;

-- The engine's reason beside its remainder, so a close retried later ends the order as the engine did (expired or
-- cancelled). `close_retried_at` rotates the control's retries of held closes.
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "engine_left_reason" text;
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "close_retried_at" timestamptz;

-- A closed order's hold account must read zero. The control stamps `hold_checked_at` once it has read zero; one whose
-- hold is not zero is stamped `hold_stranded_at` and read and named on every run until it is zero.
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "hold_checked_at" timestamptz;
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "hold_stranded_at" timestamptz;
CREATE INDEX IF NOT EXISTS "orders_closed_hold_unchecked_idx" ON "trade"."orders" ("updated_at")
  WHERE "hold_checked_at" IS NULL AND "status" IN ('filled', 'cancelled', 'expired', 'rejected');
CREATE INDEX IF NOT EXISTS "orders_hold_stranded_idx" ON "trade"."orders" ("id")
  WHERE "hold_stranded_at" IS NOT NULL AND "hold_checked_at" IS NULL;
