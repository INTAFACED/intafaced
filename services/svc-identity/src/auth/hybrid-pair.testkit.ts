import { generateKeyPairSync, randomBytes, sign as nodeSign } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { HYBRID_ALG, hybridSignedText, type HybridPublicKey, type HybridSignature } from '@intafaced/contracts/device-signature';

const b64 = (bytes: Uint8Array | Buffer) => Buffer.from(bytes).toString('base64url');

export function hybridPair() {
  const seed = randomBytes(32);
  const mldsa = ml_dsa65.keygen(new Uint8Array(seed));
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = ec.publicKey.export({ format: 'jwk' });
  const publicKey: HybridPublicKey = {
    alg: HYBRID_ALG,
    mldsa: b64(mldsa.publicKey),
    p256: { kty: 'EC', crv: 'P-256', x: String(jwk.x), y: String(jwk.y) },
  };
  const sign = (message: string): HybridSignature => {
    const text = Buffer.from(hybridSignedText(HYBRID_ALG, message), 'utf8');
    return {
      alg: HYBRID_ALG,
      mldsa: b64(ml_dsa65.sign(new Uint8Array(text), mldsa.secretKey)),
      p256: b64(nodeSign('sha256', text, { key: ec.privateKey, dsaEncoding: 'ieee-p1363' })),
    };
  };
  return { publicKey, sign };
}
