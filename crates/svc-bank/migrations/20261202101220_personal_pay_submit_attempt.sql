-- Record rail submit attempts and confirmed refusals on global sends and bill payments (#12417).
--
-- Before the first submit to an outside rail, the row records submit_attempted_at.
-- After that, a plain Refused answer on retry never reverses the forward ledger entry
-- unless the rail confirms nothing was paid under that key (recording submit_refused_at).
--
-- Reversal: 20261202101220_personal_pay_submit_attempt.down.sql

ALTER TABLE "bank"."global_sends"
  ADD COLUMN IF NOT EXISTS "submit_attempted_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "submit_refused_at" timestamptz;

ALTER TABLE "bank"."global_sends" DROP CONSTRAINT IF EXISTS "global_sends_submit_refused_ck";
ALTER TABLE "bank"."global_sends" ADD CONSTRAINT "global_sends_submit_refused_ck" CHECK (
  "submit_refused_at" IS NULL OR "submit_attempted_at" IS NOT NULL
);

-- Pre-upgrade rows that already posted a forward ledger entry while still `submitted`
-- may have already submitted to the rail and lost the reply; treat them as attempted so
-- a duplicate-key Refused after upgrade never reverses blind.
UPDATE "bank"."global_sends"
   SET "submit_attempted_at" = COALESCE("updated_at", "created_at", now())
 WHERE "status" = 'submitted'
   AND "ledger_tx_id" IS NOT NULL
   AND "submit_attempted_at" IS NULL;

ALTER TABLE "bank"."bill_payments"
  ADD COLUMN IF NOT EXISTS "submit_attempted_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "submit_refused_at" timestamptz;

ALTER TABLE "bank"."bill_payments" DROP CONSTRAINT IF EXISTS "bill_payments_submit_refused_ck";
ALTER TABLE "bank"."bill_payments" ADD CONSTRAINT "bill_payments_submit_refused_ck" CHECK (
  "submit_refused_at" IS NULL OR "submit_attempted_at" IS NOT NULL
);

UPDATE "bank"."bill_payments"
   SET "submit_attempted_at" = COALESCE("updated_at", "created_at", now())
 WHERE "status" = 'submitted'
   AND "ledger_tx_id" IS NOT NULL
   AND "submit_attempted_at" IS NULL;
