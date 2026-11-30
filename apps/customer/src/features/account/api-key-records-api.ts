import { z } from 'zod';
import type { ApiClient } from '../../shared/api';
import { callAs } from '../../shared/api';
import { IDENTITY_API_KEYS_LIST } from '@intafaced/contracts/identity-api-keys-procedures';
import { record } from '@intafaced/contracts/customer-account-api-key-records-api';

export const apiKeyReadWindows = [50, 100, 150, 200] as const;
export type ApiKeyReadWindow = (typeof apiKeyReadWindows)[number];

// The mounted producer publishes Date.toISOString(); syntax alone cannot prove
// a finite, renderable date or reject a calendar rollover.
export type ApiKeyRecord = z.infer<typeof record>;

export function apiKeyRecordsFor(limit: number) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw new RangeError('Invalid API-key read window');
  return z
    .array(record)
    .max(limit)
    .refine((rows) => new Set(rows.map((row) => row.id)).size === rows.length, 'Duplicate API-key records');
}

export function readApiKeyRecords(api: ApiClient, limit: ApiKeyReadWindow, signal: AbortSignal) {
  // Ownership is the service's ctx.principal.userId predicate, never a client
  // owner/company argument or an authority inferred from returned metadata.
  return callAs(api, IDENTITY_API_KEYS_LIST, { limit }, apiKeyRecordsFor(limit), { signal });
}
