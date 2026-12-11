-- Reverse 20261211120000_market_listing_review.sql
-- A founders' review decision, or a listing still in review or rejected, is a
-- record a seller and the founders rely on. Do not discard it to make the old
-- status check fit. The runner holds this transaction through its tracking-row delete.

LOCK TABLE "market"."listings" IN ACCESS EXCLUSIVE MODE;
LOCK TABLE "market"."listing_review_decisions" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "market"."listings" WHERE "status" IN ('in_review', 'rejected')) THEN
    RAISE EXCEPTION 'market.listing_review_downgrade_refused: listings in review or rejected cannot be discarded'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM "market"."listing_review_decisions") THEN
    RAISE EXCEPTION 'market.listing_review_downgrade_refused: review decisions cannot be discarded'
      USING ERRCODE = 'check_violation';
  END IF;
END;
$$;

DROP TABLE IF EXISTS "market"."listing_review_decisions";
DROP FUNCTION IF EXISTS "market"."listing_review_decisions_append_only"();
DROP INDEX IF EXISTS "market"."listings_in_review_idx";

ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_rejected_reason_ck";
ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_review_round_ck";
ALTER TABLE "market"."listings" DROP COLUMN IF EXISTS "review_reason";
ALTER TABLE "market"."listings" DROP COLUMN IF EXISTS "review_submitted_at";
ALTER TABLE "market"."listings" DROP COLUMN IF EXISTS "review_round";

ALTER TABLE "market"."listings" DROP CONSTRAINT IF EXISTS "listings_status_ck";
ALTER TABLE "market"."listings"
  ADD CONSTRAINT "listings_status_ck" CHECK ("status" IN ('active', 'archived', 'taken_down'));
