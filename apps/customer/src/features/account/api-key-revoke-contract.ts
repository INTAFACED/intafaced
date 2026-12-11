import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import { createMinimalOriginalJournal, type JournalPorts } from '../../shared/minimal-original-journal';
import type { ApiKeyRecord } from './api-key-records-api';
import { IDENTITY_API_KEYS_REVOKE } from '@intafaced/contracts/identity-api-keys-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { uuid, originalSchema } from './api-key-revoke-contract-stored';

export type ApiKeyRevokeOriginal = Readonly<z.infer<typeof originalSchema>>;

export function canReviewApiKeyRevoke(record: ApiKeyRecord): boolean {
  return !record.revoked && uuid.safeParse(record.id).success;
}

export function apiKeyRevokeStorageKey(owner: string): string {
  return `intafaced.customer.api-key-revoke.v1:${uuid.parse(owner)}`;
}

function decodeApiKeyRevokeOriginal(raw: string, owner: string): ApiKeyRevokeOriginal {
  const original = originalSchema.parse(JSON.parse(raw));
  if (original.owner !== uuid.parse(owner)) throw new TypeError('Original owner does not match');
  return Object.freeze(original);
}

export function createApiKeyRevokeJournal(owner: string, ports: JournalPorts) {
  return createMinimalOriginalJournal(apiKeyRevokeStorageKey(owner), (raw) => decodeApiKeyRevokeOriginal(raw, owner), ports);
}

export type ApiKeyRevokeResult = ProcedureOutput<typeof IDENTITY_API_KEYS_REVOKE>;

export async function revokeApiKey(api: ApiClient, keyId: string, signal: AbortSignal): Promise<ApiResult<ApiKeyRevokeResult>> {
  return api.call(IDENTITY_API_KEYS_REVOKE, { keyId: uuid.parse(keyId) }, { signal });
}

export type DirectApiKeyRevokeProof = 'marked-revoked' | 'no-matching-change' | 'denied-before-effect';

export function directApiKeyRevokeProof(result: ApiResult<ApiKeyRevokeResult>): DirectApiKeyRevokeProof | null {
  if (result.ok) return result.data.revoked ? 'marked-revoked' : 'no-matching-change';
  return result.reason === 'forbidden' && result.status === 403 && result.code === 'scope.denied' ? 'denied-before-effect' : null;
}
