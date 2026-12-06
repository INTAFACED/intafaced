-- A PAYMENT CAPTURED ON A LINK THAT HAD NOTHING LEFT TO TAKE (M-bill-07, N7).
--
-- A capture never refuses money that has already arrived (`completeCheckoutSession`). When it lands on a link already
-- used `max_uses` times, a capped link switched off (`void`, `reissueLink`), or a link whose invoice is void, paid by
-- another payment, or past the link's expiry, the payment is captured as any payment is and recorded here, in the same
-- transaction, for an operator to review and refund; the service also raises an alert. One row per payment, never
-- removed.

CREATE TABLE IF NOT EXISTS "pay"."link_overpayments" (
  "payment_id"   uuid PRIMARY KEY REFERENCES "pay"."payments"("id"),
  "link_id"      uuid NOT NULL REFERENCES "pay"."payment_links"("id"),
  "merchant_id"  uuid NOT NULL REFERENCES "pay"."merchants"("id"),
  "reason"       text NOT NULL CONSTRAINT "link_overpayments_reason" CHECK (
                   "reason" IN ('invoice_void', 'invoice_paid', 'link_inactive', 'link_used_up', 'invoice_link_expired')),
  -- The link's completed uses before this capture counted, and its cap (null: no cap).
  "uses_before"  integer NOT NULL CONSTRAINT "link_overpayments_uses_before" CHECK ("uses_before" >= 0),
  "max_uses"     integer,
  -- What the capture booked. Decimal, never a float.
  "amount"       numeric(38, 18) NOT NULL CONSTRAINT "link_overpayments_amount_positive" CHECK ("amount" > 0),
  "currency"     text NOT NULL,
  -- Open until a review decides; the review's outcomes arrive with the review.
  "status"       text NOT NULL DEFAULT 'open' CONSTRAINT "link_overpayments_status" CHECK ("status" IN ('open')),
  "recorded_at"  timestamptz NOT NULL DEFAULT now()
);

-- The review queue reads the oldest open first.
CREATE INDEX IF NOT EXISTS "link_overpayments_queue_idx" ON "pay"."link_overpayments" ("status", "recorded_at");

CREATE OR REPLACE FUNCTION "pay"."link_overpayments_kept"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'pay.link_overpayments: an overpayment record is never removed.' USING ERRCODE = 'restrict_violation';
END;
$$;

DROP TRIGGER IF EXISTS "link_overpayments_kept_trg" ON "pay"."link_overpayments";
CREATE TRIGGER "link_overpayments_kept_trg" BEFORE DELETE ON "pay"."link_overpayments"
  FOR EACH ROW EXECUTE FUNCTION "pay"."link_overpayments_kept"();
