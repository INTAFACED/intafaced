-- Reverses 20261202101220_personal_pay_submit_attempt.sql.

ALTER TABLE "bank"."global_sends" DROP CONSTRAINT IF EXISTS "global_sends_submit_refused_ck";
ALTER TABLE "bank"."global_sends" DROP COLUMN IF EXISTS "submit_refused_at";
ALTER TABLE "bank"."global_sends" DROP COLUMN IF EXISTS "submit_attempted_at";

ALTER TABLE "bank"."bill_payments" DROP CONSTRAINT IF EXISTS "bill_payments_submit_refused_ck";
ALTER TABLE "bank"."bill_payments" DROP COLUMN IF EXISTS "submit_refused_at";
ALTER TABLE "bank"."bill_payments" DROP COLUMN IF EXISTS "submit_attempted_at";
