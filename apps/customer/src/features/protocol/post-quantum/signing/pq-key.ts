import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

/** Names what the passkey's secret is for, so the same secret never makes a key for anything else. */
const INFO = new TextEncoder().encode('INTAFACED post-quantum account v1: SLH-DSA-SHA2-128s seed');
/** skSeed, skPrf and pkSeed, 16 bytes each. */
const SEED_BITS = 48 * 8;

/**
 * The post-quantum public key a passkey's PRF secret derives (J-wallet-27): HKDF-SHA256 of the secret to SLH-DSA's seed,
 * then SLH-DSA's own key generation. The same passkey always derives the same key, so nothing is stored.
 */
export async function publicKeyFrom(secret: BufferSource): Promise<string> {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const seed = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, base, SEED_BITS),
  );
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen(seed);
  seed.fill(0);
  secretKey.fill(0);
  return `0x${[...publicKey].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}
