-- Reversal of 20261203051957_kyc_reviewed_by_ck.sql.
--
-- Restores the original 0001_identity_kyc_review.sql CHECK constraint
-- (non-pending rows require `reviewed_at IS NOT NULL`) as NOT VALID so
-- historical rows remain untouched. Runs inside the migration runner's
-- per-file transaction, so drop and re-add commit atomically.

ALTER TABLE "identity"."kyc_records" DROP CONSTRAINT IF EXISTS "kyc_reviewed_by_ck";
ALTER TABLE "identity"."kyc_records" ADD CONSTRAINT "kyc_reviewed_by_ck"
  CHECK ("status" = 'pending' OR "reviewed_at" IS NOT NULL) NOT VALID;
