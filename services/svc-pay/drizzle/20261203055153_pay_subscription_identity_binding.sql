-- Bind new subscription creation and execution attempts to original durable
-- business keys and real attempt times while preserving legacy NULL proof.
-- Reversal: 20261203055153_pay_subscription_identity_binding.down.sql
--
-- Populated upgrades MUST NOT fabricate keys or timestamps for historical rows.
-- Existing rows with NULL idempotency_key or NULL last_attempt_at remain NULL
-- and cannot be backfilled or retried under a fabricated identity.

CREATE OR REPLACE FUNCTION "pay"."subscription_create_idempotency_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.subscription_id IS NOT NULL THEN
      RAISE EXCEPTION 'bound subscription creation key cannot be deleted'
        USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF NEW.merchant_id IS DISTINCT FROM OLD.merchant_id
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.request_fingerprint IS DISTINCT FROM OLD.request_fingerprint THEN
    RAISE EXCEPTION 'subscription creation key and fingerprint are immutable'
      USING ERRCODE = '23514';
  END IF;

  IF OLD.subscription_id IS NOT NULL AND NEW.subscription_id IS DISTINCT FROM OLD.subscription_id THEN
    RAISE EXCEPTION 'bound subscription_id cannot be changed'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DO $$
DECLARE
  dup_sub_ids text;
BEGIN
  IF to_regclass('pay.subscription_create_idempotency') IS NULL THEN
    RETURN;
  END IF;

  SELECT string_agg(subscription_id::text, ', ' ORDER BY subscription_id::text)
    INTO dup_sub_ids
    FROM (
      SELECT subscription_id
        FROM pay.subscription_create_idempotency
       WHERE subscription_id IS NOT NULL
       GROUP BY subscription_id
      HAVING count(*) > 1
    ) AS dup;

  IF dup_sub_ids IS NOT NULL THEN
    RAISE EXCEPTION
      'subscription_create_idempotency_subscription_uq: multiple creation keys bind the same subscription(s): %',
      dup_sub_ids;
  END IF;

  CREATE UNIQUE INDEX IF NOT EXISTS "subscription_create_idempotency_subscription_uq"
    ON "pay"."subscription_create_idempotency" ("subscription_id")
    WHERE "subscription_id" IS NOT NULL;

  DROP TRIGGER IF EXISTS "subscription_create_idempotency_immutable_trg" ON "pay"."subscription_create_idempotency";
  CREATE TRIGGER "subscription_create_idempotency_immutable_trg"
    BEFORE UPDATE OR DELETE ON "pay"."subscription_create_idempotency"
    FOR EACH ROW
    EXECUTE FUNCTION "pay"."subscription_create_idempotency_immutable"();
END $$;

-- Runs AFTER CHECK constraints and UNIQUE indexes so amount_positive and
-- duplicate-key checks keep their native error codes first.
CREATE OR REPLACE FUNCTION "pay"."subscription_executions_identity_on_insert"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  expected_key text;
BEGIN
  expected_key := 'pay' || '.subscription:' || NEW.subscription_id::text || ':' || NEW.occurrence::text;
  IF NEW.idempotency_key IS NULL OR NEW.idempotency_key <> expected_key THEN
    RAISE EXCEPTION 'new subscription execution must bind its original period business key (% expected)', expected_key
      USING ERRCODE = '23514';
  END IF;

  IF NEW.last_attempt_at IS NULL THEN
    RAISE EXCEPTION 'new subscription execution must record its real attempt time (last_attempt_at)'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "subscription_executions_identity_insert_trg" ON "pay"."subscription_executions";
CREATE TRIGGER "subscription_executions_identity_insert_trg"
  AFTER INSERT ON "pay"."subscription_executions"
  FOR EACH ROW
  EXECUTE FUNCTION "pay"."subscription_executions_identity_on_insert"();

CREATE OR REPLACE FUNCTION "pay"."subscription_executions_identity_on_update"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  -- Never mutate an existing key and never fabricate a key onto a legacy NULL row.
  IF NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key THEN
    RAISE EXCEPTION 'subscription execution idempotency_key is immutable (legacy NULL cannot be fabricated)'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.attempted_at IS DISTINCT FROM OLD.attempted_at THEN
    RAISE EXCEPTION 'subscription execution attempted_at is immutable'
      USING ERRCODE = '23514';
  END IF;

  -- Never fabricate a timestamp onto a legacy NULL row or erase an existing one.
  IF (OLD.last_attempt_at IS NULL) <> (NEW.last_attempt_at IS NULL) THEN
    RAISE EXCEPTION 'subscription execution last_attempt_at nullability is immutable (legacy NULL cannot be fabricated)'
      USING ERRCODE = '23514';
  END IF;

  -- Legacy rows with unknown business key or attempt time cannot be retried/reused.
  IF (OLD.idempotency_key IS NULL OR OLD.last_attempt_at IS NULL)
     AND (NEW.attempt_count > OLD.attempt_count OR NEW.status = 'pending') THEN
    RAISE EXCEPTION 'legacy subscription execution with NULL identity proof cannot be retried or reused'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "subscription_executions_identity_update_trg" ON "pay"."subscription_executions";
CREATE TRIGGER "subscription_executions_identity_update_trg"
  BEFORE UPDATE ON "pay"."subscription_executions"
  FOR EACH ROW
  EXECUTE FUNCTION "pay"."subscription_executions_identity_on_update"();
