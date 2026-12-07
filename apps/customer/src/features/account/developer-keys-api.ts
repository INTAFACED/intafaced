import {
  API_KEY_CHANGE_REFUSALS,
  API_KEY_REVOKE_REASON_MAX,
  apiKeyCreateOutputSchema,
  apiKeyCreateRequestId,
  apiKeySetExpiryOutputSchema,
  type DeveloperRole,
  type DeveloperTeam,
  apiKeyRotateOutputSchema,
  type ApiKeyRotateOutput,
  type ApiKeyCreateInput,
  type ApiKeyCreateOutput,
  type ApiKeyDetail,
  type ApiKeyList,
  type ApiKeyRecord,
  type ApiKeyRevokeOutput,
  type ApiKeyScopeEntry,
} from '@intafaced/contracts/api-keys';
import {
  IDENTITY_DEVELOPER_KEYS_GET,
  IDENTITY_DEVELOPER_KEYS_LIST,
  IDENTITY_DEVELOPER_KEYS_REVOKE,
  IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST,
  IDENTITY_DEVELOPER_KEYS_SCOPES,
  IDENTITY_DEVELOPER_KEYS_SET_TEAM_ROLE,
  IDENTITY_DEVELOPER_KEYS_TEAM,
} from '@intafaced/contracts/identity-developer-keys-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import { requestPasskeyAssertion } from '../session';
import type { ApiKeysCopyKey } from './api-keys-copy';
import { subaccountsIn, type Subaccount } from './subaccount-guards';
import { callAs } from '../../shared/api';
import { IDENTITY_SUB_ACCOUNTS_LIST } from '@intafaced/contracts/identity-sub-accounts-procedures';
import { IDENTITY_WEBAUTHN_LIST } from '@intafaced/contracts/identity-webauthn-procedures';
import { passkeysIn } from './security-guards';
import { IDENTITY_LIST_ORGS } from '@intafaced/contracts/identity-list-orgs-procedures';
import {
  IDENTITY_DEVELOPER_KEYS_CREATE,
  IDENTITY_DEVELOPER_KEYS_ROTATE,
  IDENTITY_DEVELOPER_KEYS_APPROVE_ROTATION,
  IDENTITY_DEVELOPER_KEYS_SET_EXPIRY,
} from '@intafaced/contracts/identity-developer-keys-records';
import { orgsOut } from '@intafaced/contracts/customer-account-developer-keys-api';

/** The most keys the room reads at once; the owner's cap is far below it. */
const LIST_LIMIT = 200;

export function readDeveloperKeys(api: ApiClient, signal: AbortSignal): Promise<ApiResult<ApiKeyList>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_LIST, { limit: LIST_LIMIT }, { signal });
}

export function capRefusal(cap: ApiKeyList['cap']): 'capUnset' | 'capFull' | null {
  if (cap.limit === null) return 'capUnset';
  return cap.live >= cap.limit ? 'capFull' : null;
}

export function readKeyScopes(api: ApiClient, signal: AbortSignal): Promise<ApiResult<{ scopes: ApiKeyScopeEntry[] }>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_SCOPES, undefined, { signal });
}

/** The most sub-accounts the key form offers at once; the owner's sub-account cap is far below it. */
const SUBACCOUNT_LIMIT = 50;

/**
 * The master's live sub-accounts, offered on the create form so a key can be bound to one (DV-sub-accounts-01). A
 * revoked one is left out: identity refuses a key for it (`identity.key_account_denied`).
 */
export async function readKeySubaccounts(api: ApiClient, signal: AbortSignal): Promise<ApiResult<Subaccount[]>> {
  const rows = await callAs(api, IDENTITY_SUB_ACCOUNTS_LIST, { limit: SUBACCOUNT_LIMIT }, subaccountsIn(SUBACCOUNT_LIMIT), { signal });
  return rows.ok ? { ok: true, data: rows.data.filter((row) => !row.revoked) } : rows;
}

export async function readHasPasskey(api: ApiClient, signal: AbortSignal): Promise<ApiResult<boolean>> {
  const rows = await callAs(api, IDENTITY_WEBAUTHN_LIST, { limit: 1 }, passkeysIn(1), { signal });
  return rows.ok ? { ok: true, data: rows.data.length > 0 } : rows;
}

export function readMyOrgs(api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof orgsOut>>> {
  return callAs(api, IDENTITY_LIST_ORGS, undefined, orgsOut, { signal });
}

/** One organisation's developer area as the person sees it: their role, why they may not manage keys, and its keys. */
export function readDeveloperTeam(api: ApiClient, orgId: string, signal: AbortSignal): Promise<ApiResult<DeveloperTeam>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_TEAM, { orgId }, { signal });
}

/** The owner gives a member a developer role, or takes it away. The request id is new per press; a repeat changes nothing. */
/**
 * A role change's request id is a business key: the organisation, the member, how many changes the page saw, and the
 * role asked. Pressing again after a lost answer repeats it (the service answers `changed: false`); a change made from
 * a stale page names an old version, and a different role at that version refuses.
 */
export function developerRoleRequestId(orgId: string, userId: string, roleVersion: number, role: DeveloperRole | null): string {
  return `dev-role:${orgId}:${userId}:v${roleVersion}:${role ?? 'none'}`;
}

export function setDeveloperRole(api: ApiClient, orgId: string, userId: string, role: DeveloperRole | null, requestId: string) {
  return api.call(IDENTITY_DEVELOPER_KEYS_SET_TEAM_ROLE, { orgId, userId, role, requestId });
}

/** Revokes an organisation's key; only its owner or a key admin may, and the service decides. */
export function revokeOrgKey(api: ApiClient, orgId: string, keyId: string, reason: string): Promise<ApiResult<ApiKeyRevokeOutput>> {
  const trimmed = reason.trim();
  if ([...trimmed].length > API_KEY_REVOKE_REASON_MAX) {
    const code = 'identity.key_revoke_reason_invalid';
    return Promise.resolve({ ok: false, reason: 'error', code, message: code });
  }
  return api.call(IDENTITY_DEVELOPER_KEYS_REVOKE, { keyId, orgId, ...(trimmed ? { reason: trimmed } : {}) });
}

export type Preset = 'read' | 'trade' | 'lead' | 'copy' | 'custom';

/** The scopes a preset ticks, from those this sign-in may put on a key. */
export function presetScopes(preset: Exclude<Preset, 'custom'>, offered: readonly ApiKeyScopeEntry[]): string[] {
  const allowed = offered.filter((entry) => entry.onKey);
  if (preset === 'read') return allowed.filter((entry) => entry.access === 'read').map((entry) => entry.scope);
  // A lead key and a copier key (J-copy-bots-otc-07) also place orders, so each carries trade:read and trade:write.
  const extra = preset === 'lead' ? 'copy:lead' : preset === 'copy' ? 'copy:follow' : null;
  return allowed
    .filter((entry) => entry.scope === 'trade:read' || entry.scope === 'trade:write' || entry.scope === extra)
    .map((entry) => entry.scope);
}

/** One address per line; blank lines dropped. The service checks each one. */
export const ipLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/** A chosen calendar day (`YYYY-MM-DD`) becomes the first instant of the next day, UTC: the key works through that day. */
export function endOfDayUtc(day: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const start = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(start)) return undefined;
  return new Date(start + 86_400_000).toISOString();
}

export type Factor = { code: string } | { passkey: true } | null;

async function proofFor(api: ApiClient, factor: Factor, signal?: AbortSignal) {
  if (factor && 'code' in factor) return { ok: true as const, proof: { totpCode: factor.code } };
  if (factor && 'passkey' in factor) {
    const assertion = await requestPasskeyAssertion(api, signal);
    if (!assertion.ok) return assertion;
    return { ok: true as const, proof: { webauthn: assertion.data } };
  }
  return { ok: true as const, proof: undefined };
}

/** One key with its IP policy and the owner's idle period (`/uc/safe/api-keys/:keyId`). */
export function readDeveloperKey(api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<ApiKeyDetail>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_GET, { keyId }, { signal });
}

/**
 * The person's own revoke: never a second factor, so a key can always be switched off. A blank reason is none; one over
 * the limit in code points (as the service counts) answers the service's typed refusal without sending anything.
 */
export function revokeDeveloperKey(
  api: ApiClient,
  keyId: string,
  reason: string,
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyRevokeOutput>> {
  const trimmed = reason.trim();
  if ([...trimmed].length > API_KEY_REVOKE_REASON_MAX) {
    const code = 'identity.key_revoke_reason_invalid';
    return Promise.resolve({ ok: false, reason: 'error', code, message: code });
  }
  return api.call(IDENTITY_DEVELOPER_KEYS_REVOKE, { keyId, ...(trimmed ? { reason: trimmed } : {}) }, { signal });
}

/**
 * A new end date. Without a factor the service takes only an earlier one (or a first one); a later one answers
 * `auth.step_up_required` until it is sent again with a passkey or a code.
 */
export async function setDeveloperKeyExpiry(
  api: ApiClient,
  keyId: string,
  expiresAt: string,
  factor: Factor,
  signal?: AbortSignal,
): Promise<ApiResult<{ record: ApiKeyRecord }>> {
  const proof = await proofFor(api, factor, signal);
  if (!proof.ok) return proof;
  return callAs(
    api,
    IDENTITY_DEVELOPER_KEYS_SET_EXPIRY,
    { keyId, expiresAt, ...(proof.proof ? { factorProof: proof.proof } : {}) },
    apiKeySetExpiryOutputSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}

/** The last calendar day (UTC, `YYYY-MM-DD`) a key with this end instant works on: an end at midnight is the day before. */
export function lastDayUtc(expiresAt: string): string {
  return new Date(Date.parse(expiresAt) - 1).toISOString().slice(0, 10);
}

export type IdlePeriod =
  | { key: 'idleDay' | 'idleHour' | 'idleSecond'; params?: undefined }
  | { key: 'idleDays'; params: { days: number } }
  | { key: 'idleHours'; params: { hours: number } }
  | { key: 'idleSeconds'; params: { seconds: number } };

/**
 * The owner's idle period in the largest unit that states it exactly: whole days, else whole hours, else seconds.
 * Never rounded, so 90 minutes reads as 5400 seconds rather than "0 days" or "1 hour".
 */
export function idlePeriod(seconds: number): IdlePeriod {
  if (seconds % 86_400 === 0) {
    const days = seconds / 86_400;
    return days === 1 ? { key: 'idleDay' } : { key: 'idleDays', params: { days } };
  }
  if (seconds % 3_600 === 0) {
    const hours = seconds / 3_600;
    return hours === 1 ? { key: 'idleHour' } : { key: 'idleHours', params: { hours } };
  }
  return seconds === 1 ? { key: 'idleSecond' } : { key: 'idleSeconds', params: { seconds } };
}

/**
 * Sends one create. The request id comes from the list this form read and the key asked for, so pressing Create again
 * after a lost reply returns the key that request made. With no factor the service answers `auth.step_up_required`.
 */
export async function createDeveloperKey(
  api: ApiClient,
  userId: string,
  listed: ApiKeyList['keys'],
  asked: Omit<ApiKeyCreateInput, 'requestId'>,
  factor: Factor,
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyCreateOutput>> {
  const proof = await proofFor(api, factor, signal);
  if (!proof.ok) return proof;
  const factorProof = proof.proof;
  const requestId = apiKeyCreateRequestId(userId, listed, asked);
  return callAs(
    api,
    IDENTITY_DEVELOPER_KEYS_CREATE,
    { ...asked, requestId, ...(factorProof ? { factorProof } : {}) },
    apiKeyCreateOutputSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}

const REFUSALS = new Set<string>([
  'auth.step_up_required',
  'auth.step_up_expired',
  'auth.mfa_invalid',
  'auth.webauthn_invalid',
  'auth.scope_empty',
  'auth.scope_unknown',
  'auth.scope_interactive_only',
  'auth.scope_not_held',
  'auth.ip_invalid',
  'identity.key_name_invalid',
  'identity.key_name_taken',
  'identity.key_expiry_invalid',
  'identity.key_cap_unset',
  'identity.key_signing_unset',
  'identity.key_lead_not_approved',
  'identity.key_lead_check_unavailable',
  'identity.key_cap_reached',
  'identity.key_request_conflict',
  'identity.key_account_required',
  'identity.key_account_denied',
  'identity.key_org_denied',
  'identity.portfolio_key_cap_unset',
  'identity.portfolio_key_cap_reached',
  'auth.agent_scope_forbidden',
  'identity.rate_limits_unset',
  'identity.developer_roles_unset',
  'identity.developer_role_read_only',
  'identity.developer_role_none',
  'identity.delegated_refused',
  // The owner's own freeze (J-wallet-13 #2).
  'identity.account_frozen_self',
  'auth.passkey_missing',
  'auth.passkey_verify_unavailable',
]);

const CHANGE_REFUSALS = new Set<string>(API_KEY_CHANGE_REFUSALS);

/** The detail page's and the revoke dialog's sentence for a typed refusal, or null for the shared failure panel. */
export function changeRefusal(
  result: Extract<ApiResult<unknown>, { ok: false }>,
): Extract<ApiKeysCopyKey, `changeRefused.${string}`> | null {
  return result.code && CHANGE_REFUSALS.has(result.code)
    ? (`changeRefused.${result.code}` as Extract<ApiKeysCopyKey, `changeRefused.${string}`>)
    : null;
}

/** The room's own sentence for a typed refusal, or null for anything else (shown by the shared failure panel). */
export function createRefusal(result: Extract<ApiResult<unknown>, { ok: false }>): Extract<ApiKeysCopyKey, `refused.${string}`> | null {
  return result.code && REFUSALS.has(result.code) ? (`refused.${result.code}` as Extract<ApiKeysCopyKey, `refused.${string}`>) : null;
}

/** A small text file a program can load, built in the browser from the reply and never stored. */
export function environmentFile(key: string, signingSecret?: string | null): string {
  const signing = signingSecret ? `INTAFACED_API_SIGNING_SECRET=${signingSecret}\n` : '';
  return `# API key for your program. Keep this file out of source control.\nINTAFACED_API_KEY=${key}\n${signing}`;
}

/**
 * Rotate a key with an overlap (J-developer-07 #1 #2): always with a passkey. A repeat after a lost reply answers with the
 * replacement already made (`replayed`, no secret), so retrying never makes a second key.
 */
export async function rotateDeveloperKey(
  api: ApiClient,
  keyId: string,
  overlapSeconds: number,
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyRotateOutput>> {
  const proof = await proofFor(api, { passkey: true }, signal);
  if (!proof.ok) return proof;
  return callAs(
    api,
    IDENTITY_DEVELOPER_KEYS_ROTATE,
    { keyId, overlapSeconds, ...(proof.proof ? { factorProof: proof.proof } : {}) },
    apiKeyRotateOutputSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}

export type RotationRequestRead = ProcedureOutput<typeof IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST>;

/** The rotation a key asked for itself, waiting for its owner (DV-keys-04, J-developer-07 #3), or none. */
export function readRotationRequest(api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<RotationRequestRead>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST, { keyId }, { signal });
}

/** The owner approves a key's own rotation request with a fresh passkey: one replacement, shown once. */
export async function approveRotationRequest(
  api: ApiClient,
  requestId: string,
  signal?: AbortSignal,
): Promise<ApiResult<ApiKeyRotateOutput>> {
  const proof = await proofFor(api, { passkey: true }, signal);
  if (!proof.ok) return proof;
  return callAs(
    api,
    IDENTITY_DEVELOPER_KEYS_APPROVE_ROTATION,
    { requestId, ...(proof.proof ? { factorProof: proof.proof } : {}) },
    apiKeyRotateOutputSchema,
    { signal, keepSessionFor: ['auth.mfa_invalid', 'auth.webauthn_invalid'] },
  );
}
