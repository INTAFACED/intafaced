/**
 * The one verifier of hybrid signatures: ML-DSA-65 (FIPS 204) and ECDSA P-256 over the same text. It answers
 * true only when the algorithm is one it knows, the key and the signature name that same algorithm, and both halves
 * verify; a missing, malformed or tampered half is false, never an exception. Node 22 has no ML-DSA, so that half is
 * `@noble/post-quantum`; the P-256 half is Node's own crypto.
 */
import { createPublicKey, verify } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  hybridKeyFingerprint,
  hybridPublicKeySchema,
  hybridSignatureSchema,
  hybridSignedText,
  type HybridPublicKey,
} from '@intafaced/contracts/device-signature';

const MLDSA65_PUBLIC_KEY_BYTES = 1952;
const MLDSA65_SIGNATURE_BYTES = 3309;

/**
 * The key as the service keeps it: a real point on P-256 and a whole ML-DSA-65 key, or null. Both halves are
 * written back as Node writes them, so other spellings of the same key (spare bits in a last character) are one key.
 */
function canonicalHybridKey(input: unknown): HybridPublicKey | null {
  const parsed = hybridPublicKeySchema.safeParse(input);
  if (!parsed.success) return null;
  const key = parsed.data;
  const mldsa = Buffer.from(key.mldsa, 'base64url');
  if (mldsa.length !== MLDSA65_PUBLIC_KEY_BYTES) return null;
  try {
    const p256 = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: key.p256.x, y: key.p256.y }, format: 'jwk' });
    if (p256.asymmetricKeyType !== 'ec' || p256.asymmetricKeyDetails?.namedCurve !== 'prime256v1') return null;
    const out = p256.export({ format: 'jwk' });
    return { alg: key.alg, mldsa: mldsa.toString('base64url'), p256: { kty: 'EC', crv: 'P-256', x: String(out.x), y: String(out.y) } };
  } catch {
    return null;
  }
}

/** The fingerprint of a key after it is checked, or null when it is not a key this service can use. */
export async function hybridFingerprintOf(input: unknown): Promise<{ key: HybridPublicKey; fingerprint: string } | null> {
  const key = canonicalHybridKey(input);
  return key ? { key, fingerprint: await hybridKeyFingerprint(key) } : null;
}

/** Both halves over `hybridSignedText(alg, message)`, under this key; false for anything else. */
export function verifyHybrid(publicKey: unknown, message: string, signature: unknown): boolean {
  const key = canonicalHybridKey(publicKey);
  const sig = hybridSignatureSchema.safeParse(signature);
  if (!key || !sig.success) return false;
  if (sig.data.alg !== key.alg) return false;
  const text = Buffer.from(hybridSignedText(key.alg, message), 'utf8');
  let classical = false;
  try {
    const p256 = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: key.p256.x, y: key.p256.y }, format: 'jwk' });
    classical = verify('sha256', text, { key: p256, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig.data.p256, 'base64url'));
  } catch {
    classical = false;
  }
  let postQuantum = false;
  try {
    const mldsaSig = Buffer.from(sig.data.mldsa, 'base64url');
    postQuantum =
      mldsaSig.length === MLDSA65_SIGNATURE_BYTES &&
      ml_dsa65.verify(new Uint8Array(mldsaSig), new Uint8Array(text), new Uint8Array(Buffer.from(key.mldsa, 'base64url')));
  } catch {
    postQuantum = false;
  }
  const bothHalvesVerify = classical && postQuantum;
  return bothHalvesVerify;
}
