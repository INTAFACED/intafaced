-- Reverses 20261203020237_kyc_profile_submissions.sql.
-- intafaced:destructive drops every per-request submitted guided-verification profile; kyc_records, cases, drafts and documents stay.
DROP TABLE IF EXISTS "identity"."kyc_profile_submissions";
