-- A withdrawal approval request freezes every term its send needs. A send out of the platform names its network and the
-- fee quote the person accepted (`withdrawal.create` takes both); without them the send-out door refuses the request's
-- withdrawal, so they are kept with the request and run with the rest of its frozen terms. Null for any other withdrawal.
ALTER TABLE "pay"."withdrawal_approval_requests" ADD COLUMN IF NOT EXISTS "network_id" text;
ALTER TABLE "pay"."withdrawal_approval_requests" ADD COLUMN IF NOT EXISTS "quote_ref" text;
