-- svc-notify · how often a new device address was asked before its push service knew it
--
-- A push service can answer 410 for the first seconds of a new address. Such a try gives the person's own try back, and is
-- counted here instead, so that asking again stays bounded.

ALTER TABLE "notify"."target_rate_windows" DROP CONSTRAINT IF EXISTS "target_rate_windows_op_ck";
ALTER TABLE "notify"."target_rate_windows" ADD CONSTRAINT "target_rate_windows_op_ck" CHECK ("op" IN ('register', 'verify', 'early'));
