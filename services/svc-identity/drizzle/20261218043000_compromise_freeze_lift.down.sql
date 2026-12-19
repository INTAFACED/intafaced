-- Reverses 20261218043000_compromise_freeze_lift.sql.
DELETE FROM "identity"."mail_outbox" WHERE "purpose" = 'self-freeze-lift-asked';
ALTER TABLE "identity"."mail_outbox" DROP CONSTRAINT IF EXISTS "mail_outbox_purpose_check";
ALTER TABLE "identity"."mail_outbox"
  ADD CONSTRAINT "mail_outbox_purpose_check" CHECK ("purpose" IN (
    'password-reset', 'reset-no-account', 'handle-recovery', 'handle-recovery-no-account', 'signup-code', 'signup-existing',
    'login-code', 'login-no-account', 'new-device-code', 'withdraw-address-approval', 'password-changed',
    'mfa-reset-code', 'mfa-reset-started', 'mfa-reset-cancelled', 'mfa-reset-completed', 'factor-changed',
    'support-recovery', 'support-recovery-used', 'appeal-decided', 'support-chat-email'
  ));

ALTER TABLE "identity"."account_self_freezes" DROP COLUMN IF EXISTS "password_renewed_at";
ALTER TABLE "identity"."account_self_freezes" DROP COLUMN IF EXISTS "lift_asked_at";
