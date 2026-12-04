/**
 * Hybrid keys made and used in this browser: an ML-DSA-65 key and a P-256 key that sign the same text, so a
 * signature holds while either algorithm does. svc-identity accepts one only when both halves verify
 * (`services/svc-identity/src/auth/hybrid-signature.ts`).
 *
 * The P-256 half is Web Crypto's. The ML-DSA-65 half is Web Crypto's where this browser has it, otherwise
 * `@noble/post-quantum`, from a 32-byte seed. Both produce and accept the same pure ML-DSA-65 signatures (empty context),
 * so the service cannot tell, and need not.
 */
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { HYBRID_ALG, hybridSignedText, type HybridPublicKey, type HybridSignature } from '@intafaced/contracts/device-signature';

/** The private halves as this browser keeps them. A Web Crypto key is never extractable; a seed is held as bytes. */
export type HybridSigner = {
  readonly alg: typeof HYBRID_ALG;
  readonly p256: CryptoKey;
  readonly mldsa: { readonly kind: 'webcrypto'; readonly key: CryptoKey } | { readonly kind: 'seed'; readonly seed: Uint8Array };
};

export const toBase64url = (bytes: Uint8Array): string => {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const fromBase64url = (text: string): Uint8Array => {
  const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

const ML_DSA_65 = 'ML-DSA-65';

/**
 * An ML-DSA-65 key pair from this browser's own Web Crypto, or null where it has none. A browser that names the algorithm
 * but signs in another shape is not used: one round trip, checked by the library, proves it.
 */
async function webCryptoMlDsa(subtle: SubtleCrypto): Promise<{ privateKey: CryptoKey; publicKey: Uint8Array } | null> {
  try {
    const pair = (await subtle.generateKey({ name: ML_DSA_65 } as Algorithm, false, ['sign', 'verify'])) as CryptoKeyPair;
    const publicKey = new Uint8Array(await subtle.exportKey('raw-public' as 'raw', pair.publicKey));
    const probe = new TextEncoder().encode('probe');
    const signature = new Uint8Array(await subtle.sign({ name: ML_DSA_65 } as Algorithm, pair.privateKey, probe));
    if (publicKey.length !== 1952 || !ml_dsa65.verify(signature, probe, publicKey)) return null;
    return { privateKey: pair.privateKey, publicKey };
  } catch {
    return null;
  }
}

/** A new hybrid pair: its public halves for the service, and its private halves for this browser. */
export async function makeHybridKey(
  options: { subtle?: SubtleCrypto; extractableP256?: boolean; preferWebCrypto?: boolean } = {},
): Promise<{ publicKey: HybridPublicKey; signer: HybridSigner; p256Private?: JsonWebKey }> {
  const subtle = options.subtle ?? globalThis.crypto.subtle;
  const extractable = options.extractableP256 === true;
  const ec = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, extractable, ['sign', 'verify']);
  const ecPublic = await subtle.exportKey('jwk', ec.publicKey);
  if (!ecPublic.x || !ecPublic.y) throw new Error('P-256 key export incomplete');
  const p256 = { kty: 'EC' as const, crv: 'P-256' as const, x: ecPublic.x, y: ecPublic.y };
  const native = options.preferWebCrypto === false ? null : await webCryptoMlDsa(subtle);
  let mldsa: HybridSigner['mldsa'];
  let mldsaPublic: Uint8Array;
  if (native) {
    mldsa = { kind: 'webcrypto', key: native.privateKey };
    mldsaPublic = native.publicKey;
  } else {
    const seed = globalThis.crypto.getRandomValues(new Uint8Array(32));
    mldsa = { kind: 'seed', seed };
    mldsaPublic = ml_dsa65.keygen(seed).publicKey;
  }
  return {
    publicKey: { alg: HYBRID_ALG, mldsa: toBase64url(mldsaPublic), p256 },
    signer: { alg: HYBRID_ALG, p256: ec.privateKey, mldsa },
    ...(extractable ? { p256Private: await subtle.exportKey('jwk', ec.privateKey) } : {}),
  };
}

/** Both halves over `hybridSignedText(alg, message)`. */
export async function signHybrid(
  signer: HybridSigner,
  message: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<HybridSignature> {
  const text = new TextEncoder().encode(hybridSignedText(signer.alg, message));
  const p256 = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer.p256, text));
  const mldsa =
    signer.mldsa.kind === 'webcrypto'
      ? new Uint8Array(await subtle.sign({ name: ML_DSA_65 } as Algorithm, signer.mldsa.key, text))
      : ml_dsa65.sign(text, ml_dsa65.keygen(signer.mldsa.seed).secretKey);
  return { alg: signer.alg, mldsa: toBase64url(mldsa), p256: toBase64url(p256) };
}

/** A signer from a seed and a P-256 private coordinate, as a recovery key's text carries them. */
export async function signerFromParts(
  parts: { seed: Uint8Array; d: string; x: string; y: string },
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<{ publicKey: HybridPublicKey; signer: HybridSigner }> {
  const p256 = await subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x: parts.x, y: parts.y, d: parts.d },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  return {
    publicKey: {
      alg: HYBRID_ALG,
      mldsa: toBase64url(ml_dsa65.keygen(parts.seed).publicKey),
      p256: { kty: 'EC', crv: 'P-256', x: parts.x, y: parts.y },
    },
    signer: { alg: HYBRID_ALG, p256, mldsa: { kind: 'seed', seed: parts.seed } },
  };
}
