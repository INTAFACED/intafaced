-- intafaced:destructive — guarded reversal of 20261203050926_durable_claims_receipt_audit.sql: refuses to drop unresolved or unknown durable claims
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM "agents"."agent_place_intents"
     WHERE "outcome_state" IN ('claimed', 'unknown')
  ) THEN
    RAISE EXCEPTION 'cannot reverse 20261203050926_durable_claims_receipt_audit while unresolved place claims exist'
      USING ERRCODE = 'restrict_violation';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "agents"."think_claims"
     WHERE "outcome_state" = 'unknown'
  ) THEN
    RAISE EXCEPTION 'cannot reverse 20261203050926_durable_claims_receipt_audit while unknown think claims exist'
      USING ERRCODE = 'restrict_violation';
  END IF;
END $$;

ALTER TABLE "agents"."agent_runs" DROP CONSTRAINT IF EXISTS "agent_runs_digest_len_ck";
ALTER TABLE "agents"."agent_runs" DROP COLUMN IF EXISTS "request_digest";

ALTER TABLE "agents"."think_claims" DROP CONSTRAINT IF EXISTS "think_claims_outcome_ck";
ALTER TABLE "agents"."think_claims" DROP CONSTRAINT IF EXISTS "think_claims_digest_len_ck";
ALTER TABLE "agents"."think_claims" DROP COLUMN IF EXISTS "outcome_state";
ALTER TABLE "agents"."think_claims" DROP COLUMN IF EXISTS "request_digest";

ALTER TABLE "agents"."agent_place_intents" DROP CONSTRAINT IF EXISTS "agent_place_intents_outcome_ck";
ALTER TABLE "agents"."agent_place_intents" DROP CONSTRAINT IF EXISTS "agent_place_intents_digest_len_ck";
ALTER TABLE "agents"."agent_place_intents" DROP COLUMN IF EXISTS "outcome_state";
ALTER TABLE "agents"."agent_place_intents" DROP COLUMN IF EXISTS "request_digest";

CREATE OR REPLACE FUNCTION "agents"."usage_windows_seal_once"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD."sealed_at" IS NOT NULL AND (
       NEW."sealed_at" IS DISTINCT FROM OLD."sealed_at"
    OR NEW."charged_amount" IS DISTINCT FROM OLD."charged_amount"
    OR NEW."charged_asset" IS DISTINCT FROM OLD."charged_asset"
    OR NEW."charge_key" IS DISTINCT FROM OLD."charge_key"
  ) THEN
    RAISE EXCEPTION 'usage window % for session % is already settled and cannot be re-settled',
      OLD."window_id", OLD."session_id"
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
