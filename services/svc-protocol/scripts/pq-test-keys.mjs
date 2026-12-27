// Keys and signatures for the tests of the post-quantum account. Only tests use it.
// One signature takes about 0.6 s in JavaScript and 0.26 s in Node's OpenSSL, which also signs beside the test's own
// thread: start signatures that don't wait for each other together.
import { createPrivateKey, sign } from 'node:crypto';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, hexToBytes } from 'viem';

// PKCS #8 for id-slh-dsa-sha2-128s (RFC 9909): version 0, the algorithm, then the 64-byte key as it is.
const PKCS8_HEAD = Buffer.from('3052020100300b06096086480165030403140440', 'hex');

/** Null on a Node before 24, which can't sign with such a key: there the tests sign in JavaScript, slower. */
function nativeKey(secretKey) {
  try {
    const key = createPrivateKey({ key: Buffer.concat([PKCS8_HEAD, secretKey]), format: 'der', type: 'pkcs8' });
    return key.asymmetricKeyType === 'slh-dsa-sha2-128s' ? key : null;
  } catch {
    return null;
  }
}

// Named, not estimated: the node runs the whole signature check many times over to find it (50 ms a send).
export const PQ_SEND_GAS = 10_000_000n;

export function pqTestKey(seedByte) {
  const { publicKey, secretKey } = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(seedByte));
  return { publicKey, secretKey, native: nativeKey(secretKey) };
}

export async function pqSign(digest, key) {
  const message = hexToBytes(digest);
  if (!key.native) return bytesToHex(slh_dsa_sha2_128s.sign(message, key.secretKey));
  return new Promise((resolve, reject) => {
    sign(null, message, key.native, (err, signature) => (err ? reject(err) : resolve(bytesToHex(signature))));
  });
}
