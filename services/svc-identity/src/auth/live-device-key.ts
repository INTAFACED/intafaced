/** The live signing key of a session's trusted device, read by every confirmation that key must sign. */
import { z } from 'zod';
import type { Queryable } from '@intafaced/db';
import { HYBRID_ALGS, hybridPublicKeySchema, type HybridAlg, type HybridPublicKey } from '@intafaced/contracts/device-signature';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LiveKeyRow = z.object({ id: z.string(), alg: z.enum(HYBRID_ALGS), public_key: hybridPublicKeySchema });

export type LiveDeviceKey = { readonly id: string; readonly alg: HybridAlg; readonly publicKey: HybridPublicKey };

/**
 * The live signing key of the live trusted device this session is signed in on, or null. A session that is not on a
 * trusted device, a removed or lapsed device, and a revoked key all read as no key.
 */
export async function liveDeviceKeyOfSession(
  q: Queryable,
  input: { userId: string; sessionId: string; now: Date },
): Promise<LiveDeviceKey | null> {
  if (!UUID_RE.test(input.sessionId)) return null;
  const [row] = LiveKeyRow.array().parse(
    await q`
    SELECT k.id, k.alg, k.public_key
      FROM sessions s
      JOIN trusted_devices t ON t.id = s.trusted_device_id
      JOIN device_signing_keys k ON k.trusted_device_id = t.id AND k.revoked_at IS NULL
     WHERE s.id = ${input.sessionId} AND s.user_id = ${input.userId} AND k.user_id = ${input.userId}
       AND t.removed_at IS NULL AND (t.trusted_until IS NULL OR t.trusted_until > ${input.now})`,
  );
  return row ? { id: row.id, alg: row.alg, publicKey: row.public_key } : null;
}

/**
 * Whether an approval names this key. A key id is a uuid, so its case carries nothing: every confirmation this key
 * signs judges an upper-case spelling the same.
 */
export function namesDeviceKey(key: LiveDeviceKey, keyId: string): boolean {
  return keyId.toLowerCase() === key.id.toLowerCase();
}
