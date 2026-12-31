import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { accessEnds } from './end-access.js';

// These tables keep history, profile data, sign-in factors or other state. None grants a
// program continuing access on its own. New permissions belong in accessEnds instead.
const otherTables = new Set(
  `
account_appeals account_closures account_limit_events account_limit_overrides account_security_locks
account_self_freezes account_tier_assignments agent_key_approvals anti_phishing_audit anti_phishing_codes
api_key_action_audit api_key_create_requests api_key_operator_revocations api_key_rotation_requests
api_limit_requests api_version_defaults auth_attempts auth_flows birth_dates blueprint_lifecycle
compromise_case_notes compromise_cases contact_change_audit contact_change_proofs customer_detail_events
customer_detail_reviews customer_details customer_step_ups developer_sandboxes device_authorisations
device_signing_keys email_confirmation_attempts email_confirmation_audit email_confirmation_proofs
extra_controls founder_invites_used founder_operator_entitlements founder_session_scope_audit
handle_audit handle_lookup_budget kyc_capabilities kyc_capability_events kyc_cases kyc_documents
kyc_poa_submissions kyc_profile_drafts kyc_profile_submissions kyc_records kyc_selfie_handoffs
kyc_selfies location_consent_events mail_outbox mfa_resets navigator_session_projections
org_developer_role_changes org_developer_roles organization_member_invites organization_members
partner_applications password_reset_proofs pay_step_up_mints pay_step_up_proofs payee_search_audit
profile_audit profiles rank_state receive_contact_audit receive_contacts recovery_keys recovery_plans
referral_activity referral_codes referral_edges referral_lapses referral_rebind_requests retired_handles
saved_recipient_commands saved_recipients security_factor_events self_freeze_links
sign_in_location_signals signin_phones social_flows social_identities staff_account_freezes staff_members
step_up_audit sub_account_label_audit support_account_freezes support_recovery_cases
support_withdrawal_freezes totp_pending_enrolments trading_checks trading_restrictions trusted_devices
user_phones user_preference_receipts user_preferences wallet_identities webauthn_challenges xp_events
`
    .trim()
    .split(/\s+/),
);
function ownedTables(sql: string) {
  const owned = new Set<string>();
  for (const [, table, definition] of sql.matchAll(/CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:identity\.)?"?(\w+)"?\s*\(([\s\S]*?)\)\s*;/gi)) {
    if (table && definition && /\b(user_id|owner_id|owner_user_id)\b/i.test(definition)) owned.add(table);
  }
  return [...owned].filter((t) => !otherTables.has(t)).sort();
}
it('classifies each owner table and gives every form of ongoing access an end', () => {
  const path = new URL('../../drizzle/', import.meta.url);
  const ddl = readdirSync(path)
    .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
    .map((name) => readFileSync(new URL(name, path), 'utf8'))
    .join('\n');
  const kinds = Object.keys(accessEnds).sort();
  expect(kinds).toEqual(['api_keys', 'assistant_invites', 'assistant_jobs', 'oauth_codes', 'oauth_tokens', 'sessions']);
  expect(ownedTables(ddl)).toEqual(kinds);
  expect(ownedTables(ddl + '\nCREATE TABLE identity.next_program (user_id uuid);')).toContain('next_program');
});
