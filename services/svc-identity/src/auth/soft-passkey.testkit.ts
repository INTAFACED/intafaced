import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { b64urlEncode, buildAuthenticatorData, buildClientDataJSON, coseKeyFromJwk, type AuthenticationResponseJSON } from './webauthn.js';

/** A software passkey: its stored credential and assertions over any challenge. */
export function softPasskey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const { x, y } = publicKey.export({ format: 'jwk' });
  if (!x || !y) throw new Error('a P-256 key has both coordinates');
  const cose = coseKeyFromJwk({ x, y });
  const id = b64urlEncode(randomBytes(16));
  let counter = 0;
  return {
    id,
    stored: { credentialId: id, publicKey: b64urlEncode(cose), counter: 0, createdAt: new Date().toISOString(), transports: ['internal'] },
    assert(challenge: string): AuthenticationResponseJSON {
      counter += 1;
      const clientDataJSON = buildClientDataJSON({ type: 'webauthn.get', challenge, origin: 'http://localhost:3000' });
      const authData = buildAuthenticatorData({ rpID: 'localhost', counter });
      const hash = createHash('sha256').update(clientDataJSON).digest();
      const signature = cryptoSign('SHA256', Buffer.concat([authData, hash]), { key: privateKey, dsaEncoding: 'der' });
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: b64urlEncode(clientDataJSON),
          authenticatorData: b64urlEncode(authData),
          signature: b64urlEncode(signature),
        },
      };
    },
  };
}
