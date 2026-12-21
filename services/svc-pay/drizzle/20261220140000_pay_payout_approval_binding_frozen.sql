-- svc-pay · a payout approval for amount A never becomes an approval for amount B (PH-merchant-19).
-- Reversal: 20261220140000_pay_payout_approval_binding_frozen.down.sql
--
-- 0053 binds each row of pay.control_payout_approvals to one payload hash over merchant, settlement, asset, amount,
-- rail and destination, and the checker approves the amount and destination stored beside it. Nothing stopped an
-- UPDATE of those columns after the request: a rewritten payload_hash would let an approved row admit another amount,
-- and a rewritten amount would show the checker one figure while the hash binds another. This migration refuses both.
--
-- Status, the decision columns, consumed_attempt, void_reason, decided_at and expires_at still change as the approval
-- moves through its life. It does not rewrite or insert any row.

CREATE OR REPLACE FUNCTION "pay"."control_payout_approvals_binding_frozen"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."merchant_id" IS DISTINCT FROM OLD."merchant_id"
     OR NEW."settlement_id" IS DISTINCT FROM OLD."settlement_id"
     OR NEW."asset_code" IS DISTINCT FROM OLD."asset_code"
     OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."rail_id" IS DISTINCT FROM OLD."rail_id"
     OR NEW."destination_kind" IS DISTINCT FROM OLD."destination_kind"
     OR NEW."destination_ref" IS DISTINCT FROM OLD."destination_ref"
     OR NEW."payload_hash" IS DISTINCT FROM OLD."payload_hash" THEN
    RAISE EXCEPTION 'control_approvals_binding_frozen: a payout approval keeps the merchant, settlement, asset, amount, rail, destination and payload hash it was requested for'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "control_payout_approvals_binding_frozen_trg" ON "pay"."control_payout_approvals";
CREATE TRIGGER "control_payout_approvals_binding_frozen_trg"
  BEFORE UPDATE ON "pay"."control_payout_approvals"
  FOR EACH ROW EXECUTE FUNCTION "pay"."control_payout_approvals_binding_frozen"();
