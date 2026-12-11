-- Reversal of the matching up migration: approval requests no longer keep a send's network and quote.
ALTER TABLE "pay"."withdrawal_approval_requests" DROP COLUMN IF EXISTS "quote_ref";
ALTER TABLE "pay"."withdrawal_approval_requests" DROP COLUMN IF EXISTS "network_id";
