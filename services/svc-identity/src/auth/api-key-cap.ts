import type { Queryable } from '@intafaced/db';
import type { KycTier } from './auth-service.js';

export type ApiKeyCapByTier = ReadonlyMap<KycTier, number> | null;

export type ApiKeyCapRefusal = 'identity.key_cap_unset' | 'identity.key_cap_reached';

export const API_KEY_CAP_WORDS: Readonly<Record<ApiKeyCapRefusal, string>> = {
  'identity.key_cap_unset': 'The number of API keys an account may hold is not set',
  'identity.key_cap_reached': 'This account holds as many API keys as it may',
};

export async function liveKeyCount(sql: Queryable, userId: string): Promise<number> {
  const rows = await sql<Array<{ n: number }>>`
    SELECT count(*)::int AS n FROM api_keys
    WHERE user_id = ${userId} AND revoked = false AND (expires_at IS NULL OR expires_at > now())
  `;
  return rows[0]?.n ?? 0;
}

type CapSource = {
  readonly capByTier: ApiKeyCapByTier;
  readonly kycTier: (userId: string, sql?: Queryable) => Promise<KycTier>;
};

export async function apiKeyCapOf(source: CapSource, userId: string, sql: Queryable): Promise<number | null> {
  if (!source.capByTier) return null;
  return source.capByTier.get(await source.kycTier(userId, sql)) ?? null;
}

export async function apiKeyCapRefusal(source: CapSource, userId: string, sql: Queryable): Promise<ApiKeyCapRefusal | null> {
  const cap = await apiKeyCapOf(source, userId, sql);
  if (cap === null) return 'identity.key_cap_unset';
  return (await liveKeyCount(sql, userId)) >= cap ? 'identity.key_cap_reached' : null;
}
