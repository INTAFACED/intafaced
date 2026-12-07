import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { encodeCbor, type CborValue } from './cbor.js';
import {
  ML_DSA_65,
  b64urlEncode,
  buildAuthenticatorData,
  buildClientDataJSON,
  coseKeyFromJwk,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from './webauthn.js';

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

/** The COSE_Key of an ML-DSA-65 public key: kty AKP (7), alg -49, pub (-1) (RFC 9964). */
export function coseKeyFromMlDsa65(pub: Uint8Array, extra: ReadonlyArray<[CborValue, CborValue]> = []): Buffer {
  return Buffer.from(encodeCbor(new Map<CborValue, CborValue>([[1, 7], [3, ML_DSA_65], [-1, new Uint8Array(pub)], ...extra])));
}

/**
 * A software ML-DSA-65 authenticator, built on `@noble/post-quantum` the way 1Password's and Yubico's are specified:
 * registration with attestation `none`, and assertions signed with pure ML-DSA-65 (empty context) over
 * authenticatorData || SHA-256(clientDataJSON).
 */
export function softMlDsaPasskey(opts: { rpID?: string; origin?: string } = {}) {
  const rpID = opts.rpID ?? 'localhost';
  const origin = opts.origin ?? 'http://localhost:3000';
  const keys = ml_dsa65.keygen(new Uint8Array(randomBytes(32)));
  const cose = coseKeyFromMlDsa65(keys.publicKey);
  const rawId = randomBytes(32);
  const id = b64urlEncode(rawId);
  let counter = 0;
  return {
    id,
    cose,
    publicKey: keys.publicKey,
    register(challenge: string, transports: string[] = ['internal']): RegistrationResponseJSON {
      const clientDataJSON = buildClientDataJSON({ type: 'webauthn.create', challenge, origin });
      const authData = buildAuthenticatorData({ rpID, counter, credential: { id: rawId, publicKeyCose: cose } });
      const attestationObject = encodeCbor(
        new Map<CborValue, CborValue>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', new Uint8Array(authData)],
        ]),
      );
      return {
        id,
        rawId: id,
        type: 'public-key',
        response: { clientDataJSON: b64urlEncode(clientDataJSON), attestationObject: b64urlEncode(attestationObject), transports },
      };
    },
    assert(challenge: string): AuthenticationResponseJSON {
      counter += 1;
      const clientDataJSON = buildClientDataJSON({ type: 'webauthn.get', challenge, origin });
      const authData = buildAuthenticatorData({ rpID, counter });
      const signed = Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]);
      const signature = ml_dsa65.sign(new Uint8Array(signed), keys.secretKey);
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
