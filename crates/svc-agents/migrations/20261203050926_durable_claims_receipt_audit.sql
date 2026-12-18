-- svc-agents · immutable charge receipt and durable unknown/payload-bound request and place claims (#4549)
-- Reversal: 20261203050926_durable_claims_receipt_audit.down.sql
--
-- Forward-only hardening on existing and fresh books:
--   1. `usage_windows_seal_once` freezes `charge_tx_id` (and payment receipt columns) once recorded,
--      in addition to `sealed_at`, `charged_amount`, `charged_asset`, and `charge_key`.
--   2. `agent_place_intents` records optional canonical `request_digest` and durable `outcome_state`
--      (`claimed`, `unknown`, `executed`) so an unknown external outcome (e.g. lost ACK) is preserved
--      and exact payload/tool conflicts refuse.
--   3. `think_claims` records optional canonical `request_digest` and durable `outcome_state`
--      (`claimed`, `unknown`, `completed`) so a lost provider ACK preserves the claim.
--   4. `agent_runs` records optional canonical `request_digest` so a same-requestId retry with a
--      different payload refuses even when the task name matches.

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

  IF OLD."charge_tx_id" IS NOT NULL AND (
       NEW."charge_tx_id" IS DISTINCT FROM OLD."charge_tx_id"
    OR NEW."paid_by" IS DISTINCT FROM OLD."paid_by"
    OR NEW."payment_ref" IS DISTINCT FROM OLD."payment_ref"
    OR NEW."payment_label" IS DISTINCT FROM OLD."payment_label"
  ) THEN
    RAISE EXCEPTION 'usage window % for session % already recorded charge transaction % and cannot be changed',
      OLD."window_id", OLD."session_id", OLD."charge_tx_id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

ALTER TABLE "agents"."agent_place_intents" ADD COLUMN IF NOT EXISTS "request_digest" text;
ALTER TABLE "agents"."agent_place_intents" ADD COLUMN IF NOT EXISTS "outcome_state" text;

UPDATE "agents"."agent_place_intents"
   SET "outcome_state" = CASE
     WHEN "action_id" IS NOT NULL AND "result_json" IS NOT NULL THEN 'executed'
     ELSE 'unknown'
   END
 WHERE "outcome_state" IS NULL;

ALTER TABLE "agents"."agent_place_intents" ALTER COLUMN "outcome_state" SET DEFAULT 'claimed';
ALTER TABLE "agents"."agent_place_intents" ALTER COLUMN "outcome_state" SET NOT NULL;

ALTER TABLE "agents"."agent_place_intents" DROP CONSTRAINT IF EXISTS "agent_place_intents_digest_len_ck";
ALTER TABLE "agents"."agent_place_intents" ADD CONSTRAINT "agent_place_intents_digest_len_ck"
  CHECK ("request_digest" IS NULL OR char_length("request_digest") = 64);

ALTER TABLE "agents"."agent_place_intents" DROP CONSTRAINT IF EXISTS "agent_place_intents_outcome_ck";
ALTER TABLE "agents"."agent_place_intents" ADD CONSTRAINT "agent_place_intents_outcome_ck"
  CHECK (
    ("outcome_state" IN ('claimed', 'unknown') AND "action_id" IS NULL AND "result_json" IS NULL)
    OR ("outcome_state" = 'executed' AND "action_id" IS NOT NULL AND "result_json" IS NOT NULL)
  );

ALTER TABLE "agents"."think_claims" ADD COLUMN IF NOT EXISTS "request_digest" text;
ALTER TABLE "agents"."think_claims" ADD COLUMN IF NOT EXISTS "outcome_state" text NOT NULL DEFAULT 'claimed';

ALTER TABLE "agents"."think_claims" DROP CONSTRAINT IF EXISTS "think_claims_digest_len_ck";
ALTER TABLE "agents"."think_claims" ADD CONSTRAINT "think_claims_digest_len_ck"
  CHECK ("request_digest" IS NULL OR char_length("request_digest") = 64);

ALTER TABLE "agents"."think_claims" DROP CONSTRAINT IF EXISTS "think_claims_outcome_ck";
ALTER TABLE "agents"."think_claims" ADD CONSTRAINT "think_claims_outcome_ck"
  CHECK ("outcome_state" IN ('claimed', 'unknown', 'completed'));

ALTER TABLE "agents"."agent_runs" ADD COLUMN IF NOT EXISTS "request_digest" text;

ALTER TABLE "agents"."agent_runs" DROP CONSTRAINT IF EXISTS "agent_runs_digest_len_ck";
ALTER TABLE "agents"."agent_runs" ADD CONSTRAINT "agent_runs_digest_len_ck"
  CHECK ("request_digest" IS NULL OR char_length("request_digest") = 64);
