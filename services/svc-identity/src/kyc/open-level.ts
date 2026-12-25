import type { KycTier } from '@intafaced/config';
import type { Queryable } from '@intafaced/db';
import { z } from 'zod';
import { decryptDocument } from './document-crypto.js';

const givenAtSignUp = z.object({ legalName: z.string() });

/**
 * Pure open-level policy: nobody loses a higher recorded level, and a person held on sanctions screening keeps what is on record.
 */
export function effectiveKycTier({
  recorded,
  openLevel,
  screeningHeld,
}: {
  readonly recorded: KycTier;
  readonly openLevel: 'full' | null;
  readonly screeningHeld: boolean;
}): KycTier {
  if (openLevel === null || recorded === 'institutional') return recorded;
  return screeningHeld ? recorded : openLevel;
}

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
  return effectiveKycTier({ recorded, openLevel, screeningHeld: held.length > 0 });
}

/**
 * The name a person gave at sign-up, for an account nobody has verified a name for, where every account is let in at one
 * level. Null for a person the sanctions check holds, and for one who never gave a name.
 */
export async function nameGivenAtSignUp(
  sql: Queryable,
  { userId, key, openLevel }: { readonly userId: string; readonly key: Buffer; readonly openLevel: 'full' | null },
): Promise<string | null> {
  if (openLevel === null) return null;
  const [row] = await sql<Array<{ name_ciphertext: Buffer; name_nonce: Buffer }>>`
    SELECT name_ciphertext, name_nonce FROM trading_checks WHERE user_id = ${userId} AND outcome = 'cleared' LIMIT 1`;
  if (!row) return null;
  return givenAtSignUp.parse(JSON.parse(decryptDocument(key, row.name_ciphertext, row.name_nonce).toString('utf8'))).legalName;
}
