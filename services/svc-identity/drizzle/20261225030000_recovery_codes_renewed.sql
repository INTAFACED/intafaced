-- The security log gains one kind of change: a person made new recovery codes, and the ones from before stopped working.

ALTER TABLE "identity"."security_factor_events" DROP CONSTRAINT IF EXISTS "security_factor_events_change_check";
ALTER TABLE "identity"."security_factor_events"
  ADD CONSTRAINT "security_factor_events_change_check" CHECK ("change" IN ('totp_added', 'totp_removed', 'totp_replaced', 'recovery_codes_renewed', 'passkey_added', 'passkey_removed', 'password_changed', 'new_device', 'api_key_revoked'));
