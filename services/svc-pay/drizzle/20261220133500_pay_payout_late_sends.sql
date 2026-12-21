-- A PAYOUT ATTEMPT THE RAIL SAID WAS NOT SENT, FOUND SENT LATER (PH-pay-01).
--
-- The payout reconciler reverses a dispatched payout when the rail's status query says the original key was not sent.
-- A provider that was down or slow can still send that key afterwards (a replayed request, a queue drained after an
-- outage). The next attempt uses a new rail key, so the provider's own idempotency cannot stop a second send. Before a
-- later attempt is admitted, svc-pay asks the rail again about every earlier attempt reversed that way. A row here is
-- that question answered "sent": the merchant was paid by the earlier attempt, the ledger still shows the amount in
-- the merchant's proceeds, and no further attempt is admitted for the settlement.
--
-- Not a money book: these are facts the rail reported. Booking the late send is a ledger decision left to the owner.
CREATE TABLE IF NOT EXISTS "pay"."payout_late_sends" (
  "id" bigserial PRIMARY KEY,
  "admission_id" uuid NOT NULL REFERENCES "pay"."payout_admissions"("id"),
  "settlement_id" uuid NOT NULL,
  "attempt" integer NOT NULL,
  "rail_id" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "rail_ref" text NOT NULL,
  "amount" numeric(38, 18),
  "asset_id" text,
  "found_by" text NOT NULL,
  "found_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "payout_late_sends_admission_uq" UNIQUE ("admission_id"),
  CONSTRAINT "payout_late_sends_attempt_ck" CHECK ("attempt" >= 0),
  CONSTRAINT "payout_late_sends_amount_ck" CHECK ("amount" IS NULL OR "amount" > 0),
  CONSTRAINT "payout_late_sends_ref_ck" CHECK (btrim("rail_ref") <> '' AND btrim("idempotency_key") <> '' AND btrim("rail_id") <> ''),
  CONSTRAINT "payout_late_sends_found_by_ck" CHECK ("found_by" IN ('failover_guard'))
);

CREATE INDEX IF NOT EXISTS "payout_late_sends_settlement_idx" ON "pay"."payout_late_sends" ("settlement_id", "attempt");

DROP TRIGGER IF EXISTS "pay_payout_late_sends_immutable" ON "pay"."payout_late_sends";
CREATE TRIGGER "pay_payout_late_sends_immutable" BEFORE UPDATE OR DELETE ON "pay"."payout_late_sends"
  FOR EACH ROW EXECUTE FUNCTION "pay"."founder_control_records_immutable"();
