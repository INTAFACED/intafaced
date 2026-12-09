import { describe, expect, it, vi } from 'vitest';
import { enrollAnotherPasskey } from './enroll-another-passkey.js';
import { toRegistrationResponseJSON, type PasskeyCeremony } from './enroll-passkey.js';

// The WebAuthn library, watched: enrolling another passkey runs the ceremony it is given, never a copy of its own.
vi.mock('@simplewebauthn/server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@simplewebauthn/server')>();
  return {
    ...real,
    generateRegistrationOptions: vi.fn(real.generateRegistrationOptions),
    verifyRegistrationResponse: vi.fn(real.verifyRegistrationResponse),
    generateAuthenticationOptions: vi.fn(real.generateAuthenticationOptions),
  };
});
import { mintApiKeyAfterPasskey } from './mint-api-key-passkey.js';
import { beginVerifyPasskey, type VerifyPasskeyCeremony } from './verify-passkey.js';
import type { ChallengeStorePort } from './webauthn.js';

function persistSql(initialCreds: unknown[]) {
  let creds = initialCreds;
  const written: unknown[] = [];
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?');
    if (text.includes('SELECT')) return [{ email: 'a@b.c', handle: 'h', webauthn_creds: creds }];
    written.push(values);
    const payload = values.find((v) => Array.isArray(v));
    if (Array.isArray(payload)) creds = payload;
    return [];
  };
  return Object.assign(fn, {
    json: (v: unknown) => v,
    begin: (_o: string, cb: (t: unknown) => unknown) => cb(fn as never),
    written,
    get creds() {
      return creds;
    },
  });
}

function fakeSql(rows: unknown[] = []) {
  const fn = async () => rows;
  (fn as unknown as { json: (v: unknown) => unknown }).json = (v: unknown) => v;
  (fn as unknown as { begin: unknown }).begin = (_o: string, cb: (t: unknown) => unknown) => cb(fn);
  return fn as unknown as Parameters<typeof mintApiKeyAfterPasskey>[1];
}

function memChallenges(seed?: { challenge: string; userId: string }): ChallengeStorePort {
  const entries = new Map<string, { challenge: string; userId: string; kind: string }>();
  if (seed) entries.set(seed.challenge, { ...seed, kind: 'registration' });
  return {
    async put(kind, challenge, userId) {
      entries.set(challenge, { challenge, userId: userId ?? '', kind });
    },
    async take(challenge, kind) {
      const e = entries.get(challenge);
      entries.delete(challenge);
      if (!e || e.kind !== kind) return null;
      return {
        challenge: e.challenge,
        userId: e.userId,
        kind: e.kind as 'registration',
        expiresAt: Date.now() + 60_000,
      };
    },
  };
}

const rp = { rpId: 'intafaced.com', rpName: 'INTAFACED', origin: 'https://app.intafaced.com' };

const first = {
  credentialId: 'cred-1',
  publicKey: 'pk-1',
  counter: 0,
  transports: ['internal'],
  createdAt: '2026-08-31T00:00:00.000Z',
  lastVerifiedAt: '2026-08-25T00:00:00.000Z',
};

function clientData(challenge: string): string {
  return Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin: rp.origin }), 'utf8').toString('base64url');
}

function enrollCeremony(credentialId: string, generateCalls: unknown[] = []): PasskeyCeremony {
  return {
    generate: async (opts) => {
      generateCalls.push(opts);
      return {
        challenge: 'lib-challenge',
        rp: { name: 'INTAFACED', id: 'intafaced.com' },
        user: { id: 'u', name: 'a@b.c', displayName: 'h' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        timeout: 60_000,
        excludeCredentials: [],
        authenticatorSelection: {
          residentKey: 'preferred',
          userVerification: 'required',
          requireResidentKey: false,
        },
        attestation: 'none',
      } as Awaited<ReturnType<PasskeyCeremony['generate']>>;
    },
    verify: async () =>
      ({
        verified: true,
        registrationInfo: {
          credential: {
            id: credentialId,
            publicKey: new Uint8Array([4, 5, 6]),
            counter: 0,
            transports: ['internal'],
          },
        },
      }) as Awaited<ReturnType<PasskeyCeremony['verify']>>,
  };
}

function writtenCreds(written: unknown[]): Array<{ credentialId: string; lastVerifiedAt?: string }> {
  const payload = written.find((row) => Array.isArray(row) && row.some((v) => Array.isArray(v)));
  return ((payload as unknown[])?.find((v) => Array.isArray(v)) ?? []) as Array<{
    credentialId: string;
    lastVerifiedAt?: string;
  }>;
}

describe('enrollAnotherPasskey', () => {
  it('enrolls a second cred without dropping the first lastVerifiedAt', async () => {
    const sql = persistSql([first]);
    const ceremony = enrollCeremony('cred-2');
    const challenges = memChallenges({ challenge: 'lib-challenge', userId: 'user-1' });
    const out = await enrollAnotherPasskey(
      sql as never,
      'user-1',
      rp,
      toRegistrationResponseJSON({
        id: 'cred-2',
        rawId: 'cred-2',
        type: 'public-key',
        response: { clientDataJSON: clientData('lib-challenge'), attestationObject: 'a' },
      }),
      challenges,
      { mfa: true, privileged: false, stepUpVerified: true },
      ceremony,
    );
    expect(out).toEqual({ credentialId: 'cred-2' });
    const creds = writtenCreds(sql.written);
    expect(creds.map((c) => c.credentialId)).toEqual(['cred-1', 'cred-2']);
    expect(creds[0]?.lastVerifiedAt).toBe(first.lastVerifiedAt);
  });

  it('beginVerifyPasskey allows both credential ids and uses the library challenge', async () => {
    const generateCalls: unknown[] = [];
    const ceremony: VerifyPasskeyCeremony = {
      generate: async (opts) => {
        generateCalls.push(opts);
        return {
          challenge: 'lib-auth-challenge',
          timeout: 60_000,
          rpId: 'intafaced.com',
          allowCredentials: [],
          userVerification: 'required',
        } as Awaited<ReturnType<VerifyPasskeyCeremony['generate']>>;
      },
      verify: async () =>
        ({
          verified: true,
          authenticationInfo: { newCounter: 1, credentialID: 'cred-1' },
        }) as Awaited<ReturnType<VerifyPasskeyCeremony['verify']>>,
    };
    const two = [first, { credentialId: 'cred-2', publicKey: 'pk-2', counter: 0, createdAt: '2026-08-31T01:00:00.000Z' }];
    const started = await beginVerifyPasskey(fakeSql([{ webauthn_creds: two }]) as never, 'user-1', rp, memChallenges(), ceremony);
    expect(started.challenge).toBe('lib-auth-challenge');
    expect(generateCalls[0]).toMatchObject({
      allowCredentials: [{ id: 'cred-1' }, { id: 'cred-2' }],
    });
  });

  it('duplicate credentialId refuses auth.webauthn_invalid and does not drop the first', async () => {
    const sql = persistSql([first]);
    const ceremony = enrollCeremony('cred-1');
    const challenges = memChallenges({ challenge: 'lib-challenge', userId: 'user-1' });
    await expect(
      enrollAnotherPasskey(
        sql as never,
        'user-1',
        rp,
        toRegistrationResponseJSON({
          id: 'cred-1',
          rawId: 'cred-1',
          type: 'public-key',
          response: { clientDataJSON: clientData('lib-challenge'), attestationObject: 'a' },
        }),
        challenges,
        { mfa: true, privileged: false, stepUpVerified: true },
        ceremony,
      ),
    ).rejects.toMatchObject({ code: 'auth.webauthn_invalid' });
    expect(sql.written).toEqual([]);
    expect((sql.creds as Array<{ credentialId: string }>).map((c) => c.credentialId)).toEqual(['cred-1']);
    expect((sql.creds as Array<{ lastVerifiedAt?: string }>)[0]?.lastVerifiedAt).toBe(first.lastVerifiedAt);
  });
});
