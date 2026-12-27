import { createPrivateKey, sign as signNative, type KeyObject } from 'node:crypto';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, hexToBytes, type Hex } from 'viem';

/** Test keys for the post-quantum account, made from one repeated byte. Never a real key. */
export interface PqTestKey {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
  readonly native: KeyObject | null;
}

// PKCS #8 for id-slh-dsa-sha2-128s (RFC 9909): version 0, the algorithm, then the 64-byte key as it is.
const PKCS8_HEAD = Buffer.from('3052020100300b06096086480165030403140440', 'hex');

function nativeKey(secretKey: Uint8Array): KeyObject | null {
  try {
    const key = createPrivateKey({ key: Buffer.concat([PKCS8_HEAD, secretKey]), format: 'der', type: 'pkcs8' });
    return (key.asymmetricKeyType as string | undefined) === 'slh-dsa-sha2-128s' ? key : null;
  } catch {
    return null;
  }
}

export function pqTestKey(seedByte: number): PqTestKey {
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
  return { publicKey, secretKey, native: nativeKey(secretKey) };
}

/**
 * External: A real SLH-DSA-SHA2-128s signature. One takes about 0.6 s in JavaScript and 0.26 s in Node's OpenSSL, which
 * also signs beside the test's own thread: start signatures that don't wait for each other together.
 * A Node that can't (before 24) signs in JavaScript.
 */
export function pqSign(digest: string, key: PqTestKey): Promise<Hex> {
  const message = hexToBytes(digest as Hex);
  const { native } = key;
  if (!native) return Promise.resolve(bytesToHex(slh_dsa_sha2_128s.sign(message, key.secretKey)));
  return new Promise((resolve, reject) => {
    signNative(null, message, native, (err, signature) => (err ? reject(err) : resolve(bytesToHex(signature))));
  });
}
