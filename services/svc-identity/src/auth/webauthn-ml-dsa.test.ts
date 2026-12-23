import { createHash, generateKeyPairSync } from 'node:crypto';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { describe, expect, it } from 'vitest';
import { encodeCbor, type CborValue } from './cbor.js';
import { enrollPasskey, toRegistrationResponseJSON, type PasskeyCeremony } from './enroll-passkey.js';
import { partial } from '@intafaced/service-kit/testing';
import { coseKeyFromMlDsa65, softMlDsaPasskey } from './soft-passkey.testkit.js';
import { toAuthenticationResponseJSON, verifyPasskey, type VerifyPasskeyCeremony } from './verify-passkey.js';
import {
  ChallengeStore,
  ES256,
  ML_DSA_65,
  b64urlDecode,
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
const user = { id: '00000000-0000-4000-8000-000000000001', name: 'test@example.com', displayName: 'test' };

function registered(key: ReturnType<typeof softMlDsaPasskey>, challenge = 'reg-challenge'): StoredWebAuthnCredential {
  return verifyRegistrationResponse(config, challenge, key.register(challenge));
}

function withSignature(response: AuthenticationResponseJSON, signature: Uint8Array): AuthenticationResponseJSON {
  return { ...response, response: { ...response.response, signature: b64urlEncode(signature) } };
}

function stand<S>(fake: unknown): S {
  return fake as S;
}

function wire(r: AuthenticationResponseJSON) {
  const { clientDataJSON, authenticatorData, signature } = r.response;
  return toAuthenticationResponseJSON({
    id: r.id,
    rawId: r.rawId,
    type: r.type,
    response: { clientDataJSON, authenticatorData, signature },
  });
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

describe('the step-up passkey door with an ML-DSA-65 passkey (#12958)', () => {
  const rp = { rpId: config.rpID, rpName: 'INTAFACED', origin: config.origin };
  const actor = { mfa: true, privileged: false } as const;

  function oneUser() {
    let creds: unknown[] = [];
    const impl = async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join('?');
      if (text.includes('UPDATE users') && text.includes('webauthn_creds')) creds = values[0] as unknown[];
      if (text.includes('UPDATE sessions')) return [];
      if (text.includes('security_locked') || text.includes('security_lock')) return [];
      if (text.includes('account_self_freezes')) return [];
      return [{ email: user.name, handle: user.displayName, totp_secret: null, webauthn_creds: creds }];
    };
    const sql = stand<Parameters<typeof enrollPasskey>[0]>(
      Object.assign(impl, { json: (v: unknown) => v, begin: (_o: unknown, cb: (t: unknown) => unknown) => cb(impl) }),
    );
    return { sql, creds: () => creds as Array<Record<string, unknown>> };
  }

  const libraryRefuses = async (): Promise<never> => {
    throw new Error('the library cannot verify ML-DSA on Node 22; this path must not reach it');
  };
  const noEnrolLibrary = partial<PasskeyCeremony>({ verify: libraryRefuses });
  const noVerifyLibrary = partial<VerifyPasskeyCeremony>({ verify: libraryRefuses });

  it('enrols, stores alg -49, and verifies a step-up; a tampered signature is refused', async () => {
    const key = softMlDsaPasskey();
    const row = oneUser();
    const challenges = new ChallengeStore();
    await challenges.put('registration', 'enrol', user.id);
    await expect(
      enrollPasskey(row.sql, user.id, rp, toRegistrationResponseJSON(key.register('enrol')), challenges, actor, noEnrolLibrary),
    ).resolves.toEqual({ credentialId: key.id });
    expect(row.creds()).toHaveLength(1);
    expect(row.creds()[0]).toMatchObject({ credentialId: key.id, alg: ML_DSA_65, kind: 'platform' });

    await challenges.put('authentication', 'step-up', user.id);
    await expect(verifyPasskey(row.sql, user.id, rp, wire(key.assert('step-up')), challenges, noVerifyLibrary)).resolves.toEqual({
      credentialId: key.id,
      verified: true,
    });
    expect(row.creds()[0]).toMatchObject({ counter: 1 });

    await challenges.put('authentication', 'tampered', user.id);
    const good = key.assert('tampered');
    const sig = new Uint8Array(b64urlDecode(good.response.signature));
    sig[0] = sig[0]! ^ 0xff;
    await expect(verifyPasskey(row.sql, user.id, rp, wire(withSignature(good, sig)), challenges, noVerifyLibrary)).rejects.toMatchObject({
      code: 'auth.webauthn_invalid',
    });
    expect(row.creds()[0]).toMatchObject({ counter: 1 });
  });
});
