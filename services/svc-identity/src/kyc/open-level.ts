import type { KycTier } from '@intafaced/config';
import type { Queryable } from '@intafaced/db';

/**
 * What an account may do where every account is let in at one level: the beta with TEST money (`betaShortcuts().openLevel`).
 * What is on record about the person stays as it is, nobody loses a higher level, and a person the sanctions check holds
 * keeps what is on record.
 */
export async function openedLevel(
  sql: Queryable,
  { userId, recorded, openLevel }: { readonly userId: string; readonly recorded: KycTier; readonly openLevel: 'full' | null },
): Promise<KycTier> {
  if (openLevel === null || recorded === 'institutional') return recorded;
  const held = await sql`SELECT 1 FROM trading_checks WHERE user_id = ${userId} AND outcome = 'held' LIMIT 1`;
  return held.length > 0 ? recorded : openLevel;
}
