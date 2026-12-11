import { createHash, createPrivateKey, generateKeyPairSync, sign as cryptoSign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MemoryEventBus } from '@intafaced/events';
import { AuthService } from './auth-service.js';
import { TrustedDeviceError } from './trusted-devices.js';
import {
  b64urlEncode,
  buildAuthenticatorData,
  buildClientDataJSON,
  coseKeyFromJwk,
  type AuthenticationResponseJSON,
  type StoredWebAuthnCredential,
} from './webauthn.js';
import { RankService } from '../rank/rank-service.js';

const USER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const FAMILY = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const FLOW_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const EMAIL = 'passkey-user@example.test';
const WEBAUTHN = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const TOKENS = {
  secret: 'synthetic-webauthn-new-device-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 86_400,
};

function makeCredentialAndSigner() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }) as { x: string; y: string; kty: string; crv: string };
  const credId = b64urlEncode(Buffer.from('synthetic-passkey-cred-1'));
  const stored: StoredWebAuthnCredential = {
    credentialId: credId,
    publicKey: b64urlEncode(coseKeyFromJwk(jwk)),
    counter: 0,
    createdAt: '2026-10-01T00:00:00.000Z',
  };
  const priv = createPrivateKey({ key: privateKey.export({ format: 'jwk' }), format: 'jwk' });
  const assert = (challenge: string): AuthenticationResponseJSON => {
    const clientDataJSON = buildClientDataJSON({ type: 'webauthn.get', challenge, origin: WEBAUTHN.origin });
    const authenticatorData = buildAuthenticatorData({ rpID: WEBAUTHN.rpID, counter: 1, userPresent: true, userVerified: true });
    const signature = cryptoSign('SHA256', Buffer.concat([authenticatorData, createHash('sha256').update(clientDataJSON).digest()]), {
      key: priv,
      dsaEncoding: 'der',
    });
    return {
      id: credId,
      rawId: credId,
      type: 'public-key',
      response: {
        clientDataJSON: b64urlEncode(clientDataJSON),
        authenticatorData: b64urlEncode(authenticatorData),
        signature: b64urlEncode(signature),
        userHandle: null,
      },
      clientExtensionResults: {},
    };
  };
  return { stored, assert };
}

function makePasskeySql(stored: StoredWebAuthnCredential): Sql {
  const challenges = new Map<string, { challenge: string; kind: string; user_id: string | null; expires_at: Date }>();
  let creds: unknown[] = [stored];

  const exec = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim().toLowerCase();
    if (q.startsWith('delete from webauthn_challenges where expires_at < now()')) return [];
    if (q.startsWith('insert into webauthn_challenges')) {
      const [challenge, kind, user_id, expires_at] = values as [string, string, string | null, Date];
      challenges.set(challenge, { challenge, kind, user_id, expires_at });
      return [];
    }
    if (q.startsWith('delete from webauthn_challenges where challenge =')) {
      const [challenge] = values as [string];
      const row = challenges.get(challenge);
      if (!row) return [];
      challenges.delete(challenge);
      return [{ challenge: row.challenge, kind: row.kind, user_id: row.user_id, expires_at: row.expires_at }];
    }
    if (q.startsWith('select id, status, webauthn_creds from users')) {
      return [{ id: USER, status: 'active', webauthn_creds: creds }];
    }
    if (q.startsWith('select webauthn_creds from users where id =')) {
      return [{ webauthn_creds: creds }];
    }
    if (q.startsWith('update users set webauthn_creds =')) {
      creds = values[0] as unknown[];
      return [];
    }
    if (q.startsWith('select status from users where id =')) {
      return [{ status: 'active' }];
    }
    // The new-device flow (trusted-devices.ts): no recent flows, then the waiting sign-in's row.
    if (q.includes('from auth_flows')) return [{ flows: 0, wrong: 0, oldest: null }];
    if (q.startsWith('insert into auth_flows')) return [{ id: FLOW_ID }];
    if (q.startsWith('insert into sessions')) {
      return [{ id: SESSION, family_id: FAMILY }];
    }
    if (q.includes('from users') && q.includes('email_verified_at')) {
      return [{ email: EMAIL, email_verified_at: new Date('2026-09-01T00:00:00.000Z') }];
    }
    return [];
  };

  const sql: Sql = Object.assign(exec, {
    json: (v: unknown) => v,
    begin: async (_isolationOrFn: unknown, maybeFn?: (tx: Sql) => Promise<unknown>) => {
      const fn = typeof _isolationOrFn === 'function' ? (_isolationOrFn as (tx: Sql) => Promise<unknown>) : maybeFn!;
      return fn(sql);
    },
  }) as never;
  return sql;
}

describe('AuthService.confirmWebauthnAuthentication new-device enforcement', () => {
  it('refuses an untrusted device with auth.device_authorisation_required when IDENTITY_NEW_DEVICE_CHECK is on', async () => {
    const { stored, assert } = makeCredentialAndSigner();
    const sql = makePasskeySql(stored);
    const bus = new MemoryEventBus('svc-identity');
    const auth = new AuthService(sql, bus, new RankService(sql, bus), TOKENS, WEBAUTHN);
    auth.useLogger({ warn: () => undefined });
    auth.usePasswordResetMail({ async send() {} });
    auth.usePasswordResetPolicy({ subjectKey: 'synthetic-flow-subject-key-0123456789abcdef' });
    auth.useNewDevicePolicy({ check: true, flowTtlSeconds: 600, maxAttempts: 3 });

    const options = await auth.startWebauthnAuthentication(EMAIL);
    const err = await auth.confirmWebauthnAuthentication(EMAIL, assert(options.challenge)).then(
      () => undefined,
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(TrustedDeviceError);
    expect((err as TrustedDeviceError).code).toBe('auth.device_authorisation_required');
  });
});
