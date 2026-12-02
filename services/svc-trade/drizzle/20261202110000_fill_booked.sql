-- A fill row is written before the ledger posts the fill, so a row can stand unpaid when the post never lands.
-- `booked_at` is stamped once the fill's ledger post is seen. A row without it is checked against the ledger before its
-- order closes, and by the fill-booking control, which pays it. Rows written before this column are checked the same
-- way and stamped on first sight.
ALTER TABLE "trade"."fills" ADD COLUMN IF NOT EXISTS "booked_at" timestamptz;
CREATE INDEX IF NOT EXISTS "fills_unbooked_idx" ON "trade"."fills" ("created_at") WHERE "booked_at" IS NULL;

-- A closed order's hold account must read zero. The control stamps `hold_checked_at` once it has read zero; an order
-- whose hold is not zero stays unstamped and is named on every run.
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "hold_checked_at" timestamptz;
CREATE INDEX IF NOT EXISTS "orders_closed_hold_unchecked_idx" ON "trade"."orders" ("updated_at")
  WHERE "hold_checked_at" IS NULL AND "status" IN ('filled', 'cancelled', 'expired', 'rejected');
