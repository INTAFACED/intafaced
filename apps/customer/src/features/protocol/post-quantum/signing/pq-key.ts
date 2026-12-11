import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

const INFO = new TextEncoder().encode('INTAFACED post-quantum account v1: SLH-DSA-SHA2-128s seed');
const SEED_BITS = 48 * 8;

const hex = (bytes: Uint8Array) => `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;

async function keysFrom(secret: BufferSource) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits']);
  const seed = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: INFO }, base, SEED_BITS),
  );
  const keys = slh_dsa_sha2_128s.keygen(seed);
  seed.fill(0);
  return keys;
}

export async function publicKeyFrom(secret: BufferSource): Promise<string> {
  const { publicKey, secretKey } = await keysFrom(secret);
  secretKey.fill(0);
  return hex(publicKey);
}

export async function signFrom(secret: BufferSource, message: Uint8Array): Promise<{ publicKey: string; signature: string }> {
  const { publicKey, secretKey } = await keysFrom(secret);
  try {
    return { publicKey: hex(publicKey), signature: hex(slh_dsa_sha2_128s.sign(message, secretKey)) };
  } finally {
    secretKey.fill(0);
  }
}
