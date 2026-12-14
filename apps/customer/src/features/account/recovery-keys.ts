import {
  RECOVERY_KEY_STEP_UP_PURPOSE,
  RECOVERY_KEY_STEP_UP_SCOPE,
  recoveryPlanTarget,
  type RecoveryClaimSignature,
  type RecoveryKeyChange,
  type RecoveryPublicJwk,
} from '@intafaced/contracts/identity-recovery';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { HYBRID_ALG, hybridKeyFingerprint, type HybridPublicKey } from '@intafaced/contracts/device-signature';
import { fromBase64url, makeHybridKey, signerFromParts, signHybrid, toBase64url } from '../../shared/hybrid-key';

export const RECOVERY_KEY_PREFIX = 'INTAFACED-RECOVERY-KEY-2.';
const RECOVERY_KEY_PREFIX_V1 = 'INTAFACED-RECOVERY-KEY-1.';

export type MadeRecoveryKey = { publicKey: HybridPublicKey; fingerprint: string; text: string };

export type ReadRecoveryKey =
  | { readonly publicKey: HybridPublicKey; readonly d: string; readonly seed: Uint8Array }
  | { readonly publicKey: RecoveryPublicJwk; readonly d: string };

const toBase64urlText = (text: string) => btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const COORDINATE = /^[A-Za-z0-9_-]{43}$/;

export async function makeRecoveryKey(subtle: SubtleCrypto = globalThis.crypto.subtle): Promise<MadeRecoveryKey> {
  const made = await makeHybridKey({ subtle, extractableP256: true, preferWebCrypto: false });
  const d = made.p256Private?.d;
  if (!d || made.signer.mldsa.kind !== 'seed') throw new Error('recovery key export incomplete');
  const { x, y } = made.publicKey.p256;
  const text = RECOVERY_KEY_PREFIX + toBase64urlText(JSON.stringify({ s: toBase64url(made.signer.mldsa.seed), d, x, y }));
  return { publicKey: made.publicKey, fingerprint: await hybridKeyFingerprint(made.publicKey), text };
}

function readBody(line: string, prefix: string): Record<string, unknown> | null {
  try {
    const body = line.slice(prefix.length).replace(/-/g, '+').replace(/_/g, '/');
    const parts: unknown = JSON.parse(atob(body));
    return typeof parts === 'object' && parts !== null ? (parts as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function readRecoveryKey(text: string): ReadRecoveryKey | null {
  const line = text.trim();
  const v2 = line.startsWith(RECOVERY_KEY_PREFIX);
  if (!v2 && !line.startsWith(RECOVERY_KEY_PREFIX_V1)) return null;
  const parts = readBody(line, v2 ? RECOVERY_KEY_PREFIX : RECOVERY_KEY_PREFIX_V1);
  if (!parts) return null;
  const { d, x, y, s } = parts;
  if (typeof d !== 'string' || typeof x !== 'string' || typeof y !== 'string') return null;
  if (![d, x, y].every((part) => COORDINATE.test(part))) return null;
  if (!v2) return { publicKey: { kty: 'EC', crv: 'P-256', x, y }, d };
  if (typeof s !== 'string' || !COORDINATE.test(s)) return null;
  const seed = fromBase64url(s);
  if (seed.length !== 32) return null;
  return {
    publicKey: { alg: HYBRID_ALG, mldsa: toBase64url(ml_dsa65.keygen(seed).publicKey), p256: { kty: 'EC', crv: 'P-256', x, y } },
    d,
    seed,
  };
}

export function recoveryKeyPoint(key: ReadRecoveryKey): string {
  const p256 = 'alg' in key.publicKey ? key.publicKey.p256 : key.publicKey;
  return `${p256.x}.${p256.y}`;
}

export async function signWithRecoveryKey(
  key: ReadRecoveryKey,
  message: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<RecoveryClaimSignature> {
  if ('seed' in key && 'alg' in key.publicKey) {
    const { x, y } = key.publicKey.p256;
    const { publicKey, signer } = await signerFromParts({ seed: key.seed, d: key.d, x, y }, subtle);
    return { publicKey, signature: await signHybrid(signer, message, subtle) };
  }
  const jwk = key.publicKey as RecoveryPublicJwk;
  const privateKey = await subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: key.d },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const signed = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(message)));
  return { publicKey: jwk, signature: toBase64url(signed) };
}

export function shortFingerprint(fingerprint: string): string {
  return (
    fingerprint
      .slice(0, 16)
      .match(/.{1,4}/g)
      ?.join(' ') ?? fingerprint
  );
}

export function recoveryStepUp(change: RecoveryKeyChange, target: string, clientRequestId: string) {
  return {
    scope: RECOVERY_KEY_STEP_UP_SCOPE,
    purpose: RECOVERY_KEY_STEP_UP_PURPOSE,
    target,
    fields: { change, target, clientRequestId },
  };
}

export { recoveryPlanTarget };
