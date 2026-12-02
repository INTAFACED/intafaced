ALTER TABLE "trade"."funding_period_membership"
  ADD COLUMN IF NOT EXISTS "last_attempt_at" timestamptz;
