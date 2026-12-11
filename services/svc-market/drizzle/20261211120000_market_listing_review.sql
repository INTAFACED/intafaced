-- svc-market · the founders' listing review (MC-market-03)
-- Reversal: 20261211120000_market_listing_review.down.sql
--
-- A listing submitted for review is written `in_review`: it holds its slot and is
-- in no public list (every public read takes `status = 'active'` only). Two
-- founders decide it through an identity approval: approve makes it `active`,
-- reject makes it `rejected` with the reason on the row for its seller. Each
-- decision is one append-only row, keyed `market:review:<listing>:<round>`, so a
-- decision delivered twice is one row. Nothing here posts a ledger entry.

ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_status_ck";
ALTER TABLE "market"."listings"
  ADD CONSTRAINT "listings_status_ck"
  CHECK ("status" IN ('in_review', 'rejected', 'active', 'archived', 'taken_down'));

-- Which submission the listing is on. A listing created live (createListing) is round 1 and never reviewed.
ALTER TABLE "market"."listings" ADD COLUMN IF NOT EXISTS "review_round" integer NOT NULL DEFAULT 1;
ALTER TABLE "market"."listings" ADD COLUMN IF NOT EXISTS "review_submitted_at" timestamptz;
-- The founders' reason for a rejection, shown to the seller.
ALTER TABLE "market"."listings" ADD COLUMN IF NOT EXISTS "review_reason" text;

ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_review_round_ck";
ALTER TABLE "market"."listings" ADD CONSTRAINT "listings_review_round_ck" CHECK ("review_round" >= 1);

ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_rejected_reason_ck";
ALTER TABLE "market"."listings"
  ADD CONSTRAINT "listings_rejected_reason_ck" CHECK (
    "status" <> 'rejected' OR ("review_reason" IS NOT NULL AND length(btrim("review_reason")) >= 10)
  );

CREATE TABLE IF NOT EXISTS "market"."listing_review_decisions" (
  "id"           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "business_key" text NOT NULL UNIQUE
    CONSTRAINT "listing_review_decisions_key_ck" CHECK (length("business_key") BETWEEN 1 AND 160),
  "listing_id"   uuid NOT NULL REFERENCES "market"."listings"("id"),
  "round"        integer NOT NULL CONSTRAINT "listing_review_decisions_round_ck" CHECK ("round" >= 1),
  "decision"     text NOT NULL CONSTRAINT "listing_review_decisions_decision_ck" CHECK ("decision" IN ('approved', 'rejected')),
  "reason"       text NOT NULL
    CONSTRAINT "listing_review_decisions_reason_ck" CHECK (length(btrim("reason")) >= 10 AND length("reason") <= 2000),
  -- Who ran the decision, who asked for it at identity, and the different operator who approved it there.
  "actor_id"     uuid NOT NULL,
  "requester_id" text NOT NULL,
  "approver_id"  text NOT NULL,
  "approval_id"  text NOT NULL,
  "criteria"     jsonb NOT NULL,
  "decided_at"   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "listing_review_decisions_two_people_ck" CHECK ("requester_id" <> "approver_id"),
  CONSTRAINT "listing_review_decisions_round_uq" UNIQUE ("listing_id", "round")
);

CREATE INDEX IF NOT EXISTS "listings_in_review_idx"
  ON "market"."listings" ("review_submitted_at", "id") WHERE "status" = 'in_review';

-- Append-only: a decision is never rewritten or removed.
CREATE OR REPLACE FUNCTION "market"."listing_review_decisions_append_only"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'market.listing_review_decisions is append-only'
    USING ERRCODE = 'check_violation';
END;
$$;

DROP TRIGGER IF EXISTS "listing_review_decisions_append_only_trg" ON "market"."listing_review_decisions";
CREATE TRIGGER "listing_review_decisions_append_only_trg"
  BEFORE UPDATE OR DELETE ON "market"."listing_review_decisions"
  FOR EACH ROW EXECUTE FUNCTION "market"."listing_review_decisions_append_only"();
