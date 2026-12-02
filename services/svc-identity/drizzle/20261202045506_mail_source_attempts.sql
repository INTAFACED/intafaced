-- svc-identity · per-source sliding-window attempt log for mail-sending doors.
-- Shared across replicas and restarts; stores only an HMAC of the normalized caller IP under
-- IDENTITY_FLOW_SUBJECT_KEY, never the raw address. Reversal: 20261202045506_mail_source_attempts.down.sql.
CREATE TABLE IF NOT EXISTS "identity"."mail_source_attempts" (
  "id"          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "door"        text NOT NULL CHECK ("door" IN ('signup', 'email_confirm', 'login_code', 'password_reset')),
  "source_hash" text NOT NULL,
  "created_at"  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "mail_source_attempts_door_source_created_idx"
  ON "identity"."mail_source_attempts" ("door", "source_hash", "created_at");
