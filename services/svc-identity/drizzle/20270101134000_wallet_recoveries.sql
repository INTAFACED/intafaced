-- Somebody who lost the device that opens the wallet we made with them gets back in with a code mailed by the wallet's provider. Nobody has that code sent
-- before the wait is over, and until it is done they stop it from any device where they are signed in.
CREATE TABLE "identity"."wallet_recoveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "user_id" uuid NOT NULL REFERENCES "identity"."users" ("id") ON DELETE CASCADE,
  -- The wallet it is for, by the provider's own id.
  "organization_id" text NOT NULL,
  "state" text NOT NULL,
  "wait_seconds" integer NOT NULL,
  "waiting_since" timestamptz NOT NULL,
  "due_at" timestamptz NOT NULL,
  -- After this nobody can go on with it, and it begins anew.
  "ends_at" timestamptz NOT NULL,
  "codes_sent" integer NOT NULL DEFAULT 0,
  -- The provider's name for the last code, which isn't the code. We never see that one.
  "otp_id" text,
  -- Since then the page has proof that the code was right, and its owner was told.
  "opened_at" timestamptz,
  "stopped_by_session" uuid,
  "over_at" timestamptz,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "wallet_recoveries_state_check" CHECK ("state" IN ('waiting', 'stopped', 'done', 'expired')),
  CONSTRAINT "wallet_recoveries_wait_check" CHECK ("wait_seconds" >= 0 AND "due_at" >= "waiting_since" AND "ends_at" > "due_at"),
  CONSTRAINT "wallet_recoveries_over_check" CHECK (("state" = 'waiting') = ("over_at" IS NULL))
);
CREATE UNIQUE INDEX "wallet_recoveries_one_open" ON "identity"."wallet_recoveries" ("user_id") WHERE "state" = 'waiting';
CREATE INDEX "wallet_recoveries_of" ON "identity"."wallet_recoveries" ("user_id", "created_at");

ALTER TABLE "identity"."security_factor_events" DROP CONSTRAINT IF EXISTS "security_factor_events_change_check";
ALTER TABLE "identity"."security_factor_events"
  ADD CONSTRAINT "security_factor_events_change_check" CHECK ("change" IN ('totp_added', 'totp_removed', 'totp_replaced', 'recovery_codes_renewed', 'passkey_added', 'passkey_removed', 'password_changed', 'new_device', 'api_key_revoked', 'wallet_recovery_started', 'wallet_recovery_stopped', 'wallet_recovery_done'));
