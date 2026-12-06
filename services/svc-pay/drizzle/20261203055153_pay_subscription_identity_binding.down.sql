-- Reversal of 20261203055153_pay_subscription_identity_binding.sql.
-- Drops the forward identity-binding triggers and unique subscription binding index
-- while leaving subscription and execution rows untouched.
LOCK TABLE "pay"."subscription_executions", "pay"."subscription_create_idempotency" IN ACCESS EXCLUSIVE MODE;
DROP TRIGGER IF EXISTS "subscription_executions_identity_update_trg" ON "pay"."subscription_executions";
DROP FUNCTION IF EXISTS "pay"."subscription_executions_identity_on_update"();
DROP TRIGGER IF EXISTS "subscription_executions_identity_insert_trg" ON "pay"."subscription_executions";
DROP FUNCTION IF EXISTS "pay"."subscription_executions_identity_on_insert"();
DROP TRIGGER IF EXISTS "subscription_create_idempotency_immutable_trg" ON "pay"."subscription_create_idempotency";
DROP FUNCTION IF EXISTS "pay"."subscription_create_idempotency_immutable"();
DROP INDEX IF EXISTS "pay"."subscription_create_idempotency_subscription_uq";
