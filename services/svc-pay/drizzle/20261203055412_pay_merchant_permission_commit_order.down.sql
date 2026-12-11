-- intafaced:destructive — reversal of 20261203055412_pay_merchant_permission_commit_order.sql
--
-- Drops the commit-order trigger and function and restores bigserial's default
-- sequence expression. Stored permission rows and their sequences stay untouched.

DROP TRIGGER IF EXISTS "merchant_permission_events_commit_order_trg" ON "pay"."merchant_permission_events";
DROP FUNCTION IF EXISTS "pay"."merchant_permission_events_commit_order"();
ALTER TABLE "pay"."merchant_permission_events"
  ALTER COLUMN "seq" SET DEFAULT nextval('pay.merchant_permission_events_seq_seq'::regclass);
