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
import { requestPasskeyAssertion } from '../session/plain';
import type { ApiKeysCopyKey } from './api-keys-copy';
import { subaccountsIn, type Subaccount } from './subaccount-guards';
import { callAs } from '../../shared/api';
import { dayDate } from '../../shared/time';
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

const LIST_LIMIT = 200;

export function readDeveloperKeys(api: ApiClient, signal: AbortSignal): Promise<ApiResult<ApiKeyList>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_LIST, { limit: LIST_LIMIT }, { signal });
}

/** External: The keys the service counts toward the cap: neither revoked nor past their end. */
export function liveKeysOf(keys: ApiKeyList['keys'], now: number): ApiKeyList['keys'] {
  return keys.filter((key) => !key.revoked && (key.expiresAt === null || Date.parse(key.expiresAt) > now));
}

export function capRefusal(cap: ApiKeyList['cap']): 'capUnset' | 'capFull' | null {
  if (cap.limit === null) return 'capUnset';
  return cap.live >= cap.limit ? 'capFull' : null;
}

export function readKeyScopes(api: ApiClient, signal: AbortSignal): Promise<ApiResult<{ scopes: ApiKeyScopeEntry[] }>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_SCOPES, undefined, { signal });
}

const SUBACCOUNT_LIMIT = 50;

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

export function readDeveloperTeam(api: ApiClient, orgId: string, signal: AbortSignal): Promise<ApiResult<DeveloperTeam>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_TEAM, { orgId }, { signal });
}

export function developerRoleRequestId(orgId: string, userId: string, roleVersion: number, role: DeveloperRole | null): string {
  return `dev-role:${orgId}:${userId}:v${roleVersion}:${role ?? 'none'}`;
}

export function setDeveloperRole(api: ApiClient, orgId: string, userId: string, role: DeveloperRole | null, requestId: string) {
  return api.call(IDENTITY_DEVELOPER_KEYS_SET_TEAM_ROLE, { orgId, userId, role, requestId });
}

export function revokeOrgKey(api: ApiClient, orgId: string, keyId: string, reason: string): Promise<ApiResult<ApiKeyRevokeOutput>> {
  const trimmed = reason.trim();
  if ([...trimmed].length > API_KEY_REVOKE_REASON_MAX) {
    const code = 'identity.key_revoke_reason_invalid';
    return Promise.resolve({ ok: false, reason: 'error', code, message: code });
  }
  return api.call(IDENTITY_DEVELOPER_KEYS_REVOKE, { keyId, orgId, ...(trimmed ? { reason: trimmed } : {}) });
}

export type Preset = 'read' | 'trade' | 'lead' | 'copy' | 'custom';

export function presetScopes(preset: Exclude<Preset, 'custom'>, offered: readonly ApiKeyScopeEntry[]): string[] {
  const allowed = offered.filter((entry) => entry.onKey);
  if (preset === 'read') return allowed.filter((entry) => entry.access === 'read').map((entry) => entry.scope);
  const extra = preset === 'lead' ? 'copy:lead' : preset === 'copy' ? 'copy:follow' : null;
  return allowed
    .filter((entry) => entry.scope === 'trade:read' || entry.scope === 'trade:write' || entry.scope === extra)
    .map((entry) => entry.scope);
}

export const ipLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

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

export function readDeveloperKey(api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<ApiKeyDetail>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_GET, { keyId }, { signal });
}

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

export function lastDayUtc(expiresAt: string): string {
  return dayDate(Date.parse(expiresAt) - 1, 'UTC', Date.now(), { year: true });
}

export type IdlePeriod =
  | { key: 'idleDay' | 'idleHour' | 'idleSecond'; params?: undefined }
  | { key: 'idleDays'; params: { days: number } }
  | { key: 'idleHours'; params: { hours: number } }
  | { key: 'idleSeconds'; params: { seconds: number } };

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
  'identity.account_frozen_self',
  'auth.passkey_missing',
  'auth.passkey_verify_unavailable',
]);

const CHANGE_REFUSALS = new Set<string>(API_KEY_CHANGE_REFUSALS);

export function changeRefusal(
  result: Extract<ApiResult<unknown>, { ok: false }>,
): Extract<ApiKeysCopyKey, `changeRefused.${string}`> | null {
  return result.code && CHANGE_REFUSALS.has(result.code)
    ? (`changeRefused.${result.code}` as Extract<ApiKeysCopyKey, `changeRefused.${string}`>)
    : null;
}

export function createRefusal(result: Extract<ApiResult<unknown>, { ok: false }>): Extract<ApiKeysCopyKey, `refused.${string}`> | null {
  return result.code && REFUSALS.has(result.code) ? (`refused.${result.code}` as Extract<ApiKeysCopyKey, `refused.${string}`>) : null;
}

export function environmentFile(key: string, signingSecret?: string | null): string {
  const signing = signingSecret ? `INTAFACED_API_SIGNING_SECRET=${signingSecret}\n` : '';
  return `# API key for your program. Keep this file out of source control.\nINTAFACED_API_KEY=${key}\n${signing}`;
}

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

export function readRotationRequest(api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<RotationRequestRead>> {
  return api.call(IDENTITY_DEVELOPER_KEYS_ROTATION_REQUEST, { keyId }, { signal });
}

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
