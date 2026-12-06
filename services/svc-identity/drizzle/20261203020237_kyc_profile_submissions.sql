-- svc-identity · per-request sealed guided verification profiles (I-kyc-compliance-08, #6596).
-- When `kyc.profile.submit` records a verification request, it copies the submitted fields here keyed by `record_id`,
-- sealed under the same KYC document key (AES-256-GCM) with a fresh nonce. Starting a new guided request later
-- overwrites the single draft in `kyc_profile_drafts` without touching earlier requests' sent profiles.
-- Never a plaintext personal field here or in `kyc_records`. Retention waits for launch prep (owner decision 27 Oct).
-- Reversal: 20261203020237_kyc_profile_submissions.down.sql
CREATE TABLE IF NOT EXISTS "identity"."kyc_profile_submissions" (
  "record_id"    uuid PRIMARY KEY REFERENCES "identity"."kyc_records" ("id") ON DELETE CASCADE,
  "user_id"      uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  "tier"         text NOT NULL CHECK ("tier" IN ('basic', 'full', 'institutional')),
  "ciphertext"   bytea NOT NULL,
  "nonce"        bytea NOT NULL,
  "key_id"       text NOT NULL DEFAULT 'v1',
  "submitted_at" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "kyc_profile_submissions_user_idx"
  ON "identity"."kyc_profile_submissions" ("user_id", "submitted_at" DESC);
