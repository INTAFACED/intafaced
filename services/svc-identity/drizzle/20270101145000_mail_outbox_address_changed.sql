-- The notice to the old address after an e-mail change waits in the outbox like the other security notices, so a failed send is tried again.

ALTER TABLE "identity"."mail_outbox" DROP CONSTRAINT IF EXISTS "mail_outbox_purpose_check";
ALTER TABLE "identity"."mail_outbox"
  ADD CONSTRAINT "mail_outbox_purpose_check" CHECK ("purpose" IN ('password-reset', 'reset-no-account', 'handle-recovery', 'handle-recovery-no-account', 'signup-code', 'signup-existing', 'login-code', 'login-no-account', 'new-device-code', 'withdraw-address-approval', 'password-changed', 'mfa-reset-code', 'mfa-reset-started', 'mfa-reset-cancelled', 'mfa-reset-completed', 'factor-changed', 'support-recovery', 'support-recovery-used', 'appeal-decided', 'support-chat-email', 'self-freeze-lift-asked', 'email-change-notice'));
