import { describe, expect, it, vi } from 'vitest';
import * as webauthnLib from '@simplewebauthn/server';
import { beginEnrollAfterLastUnenroll, enrollAfterLastUnenroll } from './enroll-after-last.js';
import { beginEnrollPasskey, enrollPasskey, toRegistrationResponseJSON, type PasskeyCeremony } from './enroll-passkey.js';

vi.mock('@simplewebauthn/server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@simplewebauthn/server')>();
  return {
    ...real,
    generateRegistrationOptions: vi.fn(real.generateRegistrationOptions),
    verifyRegistrationResponse: vi.fn(real.verifyRegistrationResponse),
    generateAuthenticationOptions: vi.fn(real.generateAuthenticationOptions),
  };
});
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







describe('enrollAfterLastUnenroll — enroll after last passkey was unenrolled', () => {
  it('reuses beginEnrollPasskey / enrollPasskey; does not invent a challenge', async () => {
    vi.useFakeTimers({ now: new Date('2026-09-01T00:00:00.000Z'), toFake: ['Date'] });
    try {
      const run = async (begin: typeof beginEnrollPasskey, finish: typeof enrollPasskey) => {
        const sql = persistSql([]);
        const generateCalls: unknown[] = [];
        const ceremony = enrollCeremony('cred-3', generateCalls);
        const challenges = memChallenges();
        const started = await begin(sql as never, 'user-1', rp, challenges, ceremony);
        const out = await finish(
          sql as never,
          'user-1',
          rp,
          toRegistrationResponseJSON({
            id: 'cred-3',
            rawId: 'cred-3',
            type: 'public-key',
            response: { clientDataJSON: clientData(started.challenge), attestationObject: 'a' },
          }),
          challenges,
          { mfa: true, privileged: false },
          ceremony,
        );
        return { started, generateCalls, out, written: sql.written, creds: sql.creds };
      };
      const own = await run(beginEnrollAfterLastUnenroll, enrollAfterLastUnenroll);
      const base = await run(beginEnrollPasskey, enrollPasskey);
      expect(own).toEqual(base);
      expect(own.started.challenge).toBe('lib-challenge');
      expect(own.generateCalls).toHaveLength(1);
      expect(own.out).toEqual({ credentialId: 'cred-3' });
    } finally {
      vi.useRealTimers();
    }
    expect(vi.mocked(webauthnLib.generateRegistrationOptions)).not.toHaveBeenCalled();
    expect(vi.mocked(webauthnLib.verifyRegistrationResponse)).not.toHaveBeenCalled();
    expect(vi.mocked(webauthnLib.generateAuthenticationOptions)).not.toHaveBeenCalled();
  });




});
