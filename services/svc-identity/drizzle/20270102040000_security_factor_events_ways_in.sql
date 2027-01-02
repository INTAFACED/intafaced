ALTER TABLE "identity"."security_factor_events" DROP CONSTRAINT IF EXISTS "security_factor_events_change_check";
ALTER TABLE "identity"."security_factor_events"
  ADD CONSTRAINT "security_factor_events_change_check" CHECK ("change" IN ('totp_added', 'totp_removed', 'totp_replaced', 'recovery_codes_renewed', 'passkey_added', 'passkey_removed', 'signin_method_added', 'signin_method_removed', 'passkey_step_on', 'passkey_step_off', 'password_changed', 'new_device', 'api_key_revoked', 'wallet_recovery_started', 'wallet_recovery_stopped', 'wallet_recovery_done'));
