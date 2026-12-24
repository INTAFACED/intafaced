import { createHash, generateKeyPairSync } from 'node:crypto';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { describe, expect, it } from 'vitest';
import { encodeCbor, type CborValue } from './cbor.js';
import { coseKeyFromMlDsa65, softMlDsaPasskey } from './soft-passkey.testkit.js';
import {
  ES256,
  ML_DSA_65,
  b64urlEncode,
  buildAuthenticatorData,
  buildClientDataJSON,
  coseKeyFromJwk,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type StoredWebAuthnCredential,
} from './webauthn.js';

const config = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

function registered(key: ReturnType<typeof softMlDsaPasskey>, challenge = 'reg-challenge'): StoredWebAuthnCredential {
  return verifyRegistrationResponse(config, challenge, key.register(challenge));
}

function noneAttestation(authData: Buffer): string {
  return b64urlEncode(
    encodeCbor(
      new Map<CborValue, CborValue>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', new Uint8Array(authData)],
      ]),
    ),
  );
}

function registrationWithKey(cose: Buffer, challenge: string) {
  const id = Buffer.from('a-registration-with-a-chosen-key');
  return {
    id: b64urlEncode(id),
    rawId: b64urlEncode(id),
    type: 'public-key' as const,
    response: {
      clientDataJSON: b64urlEncode(buildClientDataJSON({ type: 'webauthn.create', challenge, origin: config.origin })),
      attestationObject: noneAttestation(
        buildAuthenticatorData({ rpID: config.rpID, counter: 0, credential: { id, publicKeyCose: cose } }),
      ),
    },
  };
}

describe('an ML-DSA-65 passkey at sign-in (#12958)', () => {
  it('refuses a credential whose stored algorithm does not name its key', async () => {
    const key = softMlDsaPasskey();
    const stored = registered(key);
    await expect(verifyAuthenticationResponse(config, 'c', { ...stored, alg: ES256 }, key.assert('c'))).rejects.toMatchObject({
      code: 'webauthn.invalid',
    });
  });

  it('refuses other post-quantum sets and malformed AKP keys at registration', () => {
    const k44 = ml_dsa44.keygen(new Uint8Array(32).fill(7));
    const ml44 = Buffer.from(
      encodeCbor(
        new Map<CborValue, CborValue>([
          [1, 7],
          [3, -48],
          [-1, new Uint8Array(k44.publicKey)],
        ]),
      ),
    );
    const key = softMlDsaPasskey();
    const short = coseKeyFromMlDsa65(key.publicKey.subarray(1));
    const withPrivate = coseKeyFromMlDsa65(key.publicKey, [[-2, new Uint8Array(32)]]);
    for (const cose of [ml44, short, withPrivate]) {
      expect(() => verifyRegistrationResponse(config, 'c', registrationWithKey(cose, 'c'))).toThrow(
        expect.objectContaining({ code: 'webauthn.invalid' }),
      );
    }
  });
});

describe('ES256 keeps working beside ML-DSA-65 (#12958)', () => {
  it('stores ES256 with its algorithm, and a row stored before the algorithm was kept still signs in', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string };
    const cose = coseKeyFromJwk(jwk);
    const stored = verifyRegistrationResponse(config, 'c', registrationWithKey(cose, 'c'));
    expect(stored.alg).toBe(ES256);

    const clientDataJSON = buildClientDataJSON({ type: 'webauthn.get', challenge: 's', origin: config.origin });
    const authData = buildAuthenticatorData({ rpID: config.rpID, counter: 1 });
    const { sign } = await import('node:crypto');
    const signature = sign('SHA256', Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]), {
      key: privateKey,
      dsaEncoding: 'der',
    });
    const assertion: AuthenticationResponseJSON = {
      id: stored.credentialId,
      rawId: stored.credentialId,
      type: 'public-key',
      response: {
        clientDataJSON: b64urlEncode(clientDataJSON),
        authenticatorData: b64urlEncode(authData),
        signature: b64urlEncode(signature),
      },
    };
    const { alg: _alg, ...olderRow } = stored;
    await expect(verifyAuthenticationResponse(config, 's', olderRow, assertion)).resolves.toEqual({ newCounter: 1 });
    await expect(verifyAuthenticationResponse(config, 's', stored, assertion)).resolves.toEqual({ newCounter: 1 });
    await expect(verifyAuthenticationResponse(config, 's', { ...stored, alg: ML_DSA_65 }, assertion)).rejects.toMatchObject({
      code: 'webauthn.invalid',
    });
  });
});
