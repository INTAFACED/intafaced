import type { Sql } from 'postgres';

export const INTERNAL_RAIL = 'internal' as const;

export type PublicUnavailableReason = 'expired' | 'unavailable';
export const publicUnavailableReason = (reason: 'frozen' | 'expired' | 'ambiguous'): PublicUnavailableReason =>
  reason === 'expired' ? 'expired' : 'unavailable';

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export type PlatformDestination =
  | { readonly kind: 'external' }
  | { readonly kind: 'self' }
  | { readonly kind: 'internal'; readonly toUserId: string }
  | { readonly kind: 'unavailable'; readonly reason: 'frozen' | 'expired' | 'ambiguous'; readonly toUserId: string | null };

export async function resolvePlatformDestination(
  q: Sql,
  userId: string,
  destination: { kind: string; ref: string },
): Promise<PlatformDestination> {
  const ref = destination.ref.trim();
  if (destination.kind !== 'crypto' || ref === '' || ref.length > 256 || /\s/.test(ref)) return { kind: 'external' };
  const anyCase = HEX_ADDRESS.test(ref);
  const owners = await q<Array<{ user_id: string; expired: boolean; frozen: boolean }>>`
    SELECT a.user_id,
           bool_and(a.expires_at IS NOT NULL AND a.expires_at <= now()) AS expired,
           bool_or(EXISTS (
             SELECT 1 FROM pay.custody_deposit_address_freezes f
              WHERE f.network_id = a.network_id AND f.address = lower(a.address) AND f.unfrozen_at IS NULL
           )) AS frozen
      FROM pay.custody_deposit_addresses a
     WHERE lower(a.address) = ${ref.toLowerCase()} AND (${anyCase}::boolean OR a.address = ${ref})
     GROUP BY a.user_id
     LIMIT 2`;
  if (owners.length === 0) return { kind: 'external' };
  if (owners.length > 1) return { kind: 'unavailable', reason: 'ambiguous', toUserId: null };
  const owner = owners[0]!;
  if (owner.user_id === userId) return { kind: 'self' };
  if (owner.frozen) return { kind: 'unavailable', reason: 'frozen', toUserId: owner.user_id };
  if (owner.expired) return { kind: 'unavailable', reason: 'expired', toUserId: owner.user_id };
  return { kind: 'internal', toUserId: owner.user_id };
}
