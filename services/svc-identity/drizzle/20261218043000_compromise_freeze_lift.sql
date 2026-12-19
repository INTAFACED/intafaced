-- A freeze set because someone else got in (reason compromise) lifts only after the owner asked for it, every contact was
-- told, the wait passed from that ask, and the password was replaced through the mailed reset link (#16087).
-- "lift_asked_at" is the open ask; "password_renewed_at" is the last mailed reset during this freeze. A "this was not me"
-- link clears both. Reversal: 20261218043000_compromise_freeze_lift.down.sql

ALTER TABLE "identity"."account_self_freezes" ADD COLUMN IF NOT EXISTS "lift_asked_at" timestamptz;
ALTER TABLE "identity"."account_self_freezes" ADD COLUMN IF NOT EXISTS "password_renewed_at" timestamptz;

ALTER TABLE "identity"."mail_outbox" DROP CONSTRAINT IF EXISTS "mail_outbox_purpose_check";
ALTER TABLE "identity"."mail_outbox"
  ADD CONSTRAINT "mail_outbox_purpose_check" CHECK ("purpose" IN (
    'password-reset', 'reset-no-account', 'handle-recovery', 'handle-recovery-no-account', 'signup-code', 'signup-existing',
    'login-code', 'login-no-account', 'new-device-code', 'withdraw-address-approval', 'password-changed',
    'mfa-reset-code', 'mfa-reset-started', 'mfa-reset-cancelled', 'mfa-reset-completed', 'factor-changed',
    'support-recovery', 'support-recovery-used', 'appeal-decided', 'support-chat-email',
    'self-freeze-lift-asked'
  ));
