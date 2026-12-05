-- KYC REVIEWER CONSTRAINT (§4.1, §9).
--
-- 0001_identity_kyc_review.sql added `reviewed_by` and `kyc_reviewed_by_ck`,
-- but its CHECK required only `reviewed_at IS NOT NULL`, allowing a non-pending
-- row with a NULL or blank `reviewed_by`.
--
-- Tighten `kyc_reviewed_by_ck` as NOT VALID so historical reviewerless rows
-- remain intact without inventing an accountable operator, while every new
-- non-pending insert or update requires both a timestamp and a non-blank reviewer.

ALTER TABLE "identity"."kyc_records" DROP CONSTRAINT IF EXISTS "kyc_reviewed_by_ck";
ALTER TABLE "identity"."kyc_records" ADD CONSTRAINT "kyc_reviewed_by_ck"
  CHECK (
    "status" = 'pending'
    OR (
      "reviewed_at" IS NOT NULL
      AND "reviewed_by" IS NOT NULL
      AND btrim("reviewed_by") <> ''
    )
  ) NOT VALID;
