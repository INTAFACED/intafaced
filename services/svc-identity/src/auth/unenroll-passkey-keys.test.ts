import { describe, expect, it, vi } from 'vitest';
import { PlaceDoor } from './place-door.js';
import * as sessionsMod from './unenroll-passkey-sessions.js';
import * as keysMod from './revoke-all-api-keys.js';
import { unenrollPasskeyAndRevokeKeys } from './unenroll-passkey-keys.js';

// The two steps it is made of, watched: each still runs for real.
vi.mock('./unenroll-passkey-sessions.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./unenroll-passkey-sessions.js')>();
  return { ...real, unenrollPasskeyAndRevokeSessions: vi.fn(real.unenrollPasskeyAndRevokeSessions) };
});
vi.mock('./revoke-all-api-keys.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./revoke-all-api-keys.js')>();
  return { ...real, revokeAllApiKeys: vi.fn(real.revokeAllApiKeys) };
});

/** The factor-changed outbox rows each removal queued. */
const factorNotices: unknown[][] = [];

type StoredCred = { credentialId?: unknown };
type UserRow = { id: string; webauthn_creds: StoredCred[] };
type SessionRow = { id: string; user_id: string; revoked: boolean };
type KeyRow = { id: string; user_id: string; revoked: boolean };

function combinedStore(users: UserRow[], sessions: SessionRow[], keys: KeyRow[]) {
  let sessionWrites = 0;
  let keyWrites = 0;
  const written: unknown[] = [];
  const statements: string[] = [];
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').toLowerCase();
    statements.push(text.replace(/\s+/g, ' ').trim());
    // The last-way-in check (I-account-lifecycle-07) reads the account's methods: these accounts also hold a password.
    if (text.includes('password_set')) {
      const userId = values[0];
      return users
        .filter((u) => u.id === userId)
        .map((u) => ({
          status: 'active',
          password_set: true,
          email: null,
          email_verified_at: null,
          email_code_signin: false,
          handle: 'h',
          passkeys: u.webauthn_creds.length,
        }));
    }
    if (text.includes('from wallet_identities') || text.includes('from social_identities') || text.includes('from signin_phones'))
      return [];
    if (text.includes('select') && text.includes('webauthn_creds')) {
      const userId = values[0];
      return users.filter((u) => u.id === userId).map((u) => ({ webauthn_creds: u.webauthn_creds }));
    }
    if (text.includes('update users') && text.includes('webauthn_creds')) {
      written.push(values);
      const remaining = values[0];
      const userId = values[1];
      for (const u of users) {
        if (u.id === userId && Array.isArray(remaining)) {
          u.webauthn_creds = remaining as StoredCred[];
        }
      }
      return [];
    }
    if (text.includes('update sessions')) {
      sessionWrites += 1;
      const sessionId = values[0];
      const named = values[1];
      const out: Array<{ id: string }> = [];
      for (const s of sessions) {
        if (s.id === sessionId && s.user_id === named && s.revoked === false) {
          s.revoked = true;
          out.push({ id: s.id });
        }
      }
      return out;
    }
    if (text.includes('select') && text.includes('from sessions')) {
      if (text.includes('expires_at')) {
        const sessionId = values[0];
        return sessions
          .filter((s) => s.id === sessionId)
          .map((s) => ({
            id: s.id,
            user_id: s.user_id,
            revoked: s.revoked,
            expires_at: new Date(Date.now() + 60_000),
          }));
      }
      const named = values[0];
      return sessions.filter((s) => s.user_id === named && s.revoked === false).map((s) => ({ id: s.id }));
    }
    if (text.includes('update api_keys')) {
      keyWrites += 1;
      const named = values[0];
      const out: Array<{ id: string }> = [];
      for (const k of keys) {
        if (k.user_id === named && k.revoked === false) {
          k.revoked = true;
          out.push({ id: k.id });
        }
      }
      return out;
    }
    // The factor-changed notice (I-signin-sessions-08): the account's address, the change count, and its two outbox rows.
    if (text.includes('email_verified_at') && text.includes('from users')) return [];
    if (text.includes('from security_factor_events')) return [{ n: 0 }];
    if (text.includes('into security_factor_events') || text.includes('into mail_outbox')) {
      factorNotices.push(values);
      return [];
    }
    if (text.includes('from account_security_locks')) return [];
    throw new Error(`unexpected sql: ${text}`);
  };
  return Object.assign(fn, {
    json: (v: unknown) => v,
    begin: (_o: string, cb: (t: unknown) => unknown) => cb(fn as never),
    get sessionWrites() {
      return sessionWrites;
    },
    get keyWrites() {
      return keyWrites;
    },
    users,
    sessions,
    keys,
    written,
    statements,
  }) as Parameters<typeof unenrollPasskeyAndRevokeKeys>[0] & {
    sessionWrites: number;
    keyWrites: number;
    users: UserRow[];
    sessions: SessionRow[];
    keys: KeyRow[];
    written: unknown[];
    statements: string[];
  };
}

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const enrolled = { credentialId: 'cred-1' };
const other = { credentialId: 'cred-2' };

describe('unenrollPasskeyAndRevokeKeys', () => {
  it('reuses unenrollPasskeyAndRevokeSessions then revokeAllApiKeys; never invents a key id', async () => {
    vi.clearAllMocks();
    const seats = () => [
      { id: 'live-1', user_id: A, revoked: false },
      { id: 'dead', user_id: A, revoked: true },
    ];
    const sql = combinedStore([{ id: A, webauthn_creds: [enrolled, other] }], seats(), seats());
    const out = await unenrollPasskeyAndRevokeKeys(sql, A, 'cred-1');
    const viaSessions = vi.mocked(sessionsMod.unenrollPasskeyAndRevokeSessions);
    const viaKeys = vi.mocked(keysMod.revokeAllApiKeys);
    expect(viaSessions.mock.calls.map(([s, ...rest]) => [s === sql, ...rest])).toEqual([[true, A, 'cred-1']]);
    expect(viaKeys.mock.calls.map(([s, ...rest]) => [s === sql, ...rest])).toEqual([[true, A, A]]);
    expect(viaSessions.mock.invocationCallOrder[0]).toBeLessThan(viaKeys.mock.invocationCallOrder[0] ?? 0);
    // The answer is the sessions step's, with the keys step's count beside it.
    const sessionsStep = await viaSessions.mock.results[0]?.value;
    const keysStep = await viaKeys.mock.results[0]?.value;
    expect(keysStep).toBeDefined();
    expect(out).toEqual({ ...sessionsStep, keysRevoked: keysStep?.revoked });
    expect(sql.statements.filter((s) => /insert\s+into\s+api_keys\b/.test(s))).toEqual([]);
  });

  it('after unenroll of an enrolled cred, live keys are revoked and cannot place', async () => {
    const sql = combinedStore(
      [{ id: A, webauthn_creds: [enrolled, other] }],
      [
        { id: 'live-1', user_id: A, revoked: false },
        { id: 'live-2', user_id: A, revoked: false },
        { id: 'dead', user_id: A, revoked: true },
      ],
      [
        { id: 'live-1', user_id: A, revoked: false },
        { id: 'live-2', user_id: A, revoked: false },
        { id: 'dead', user_id: A, revoked: true },
      ],
    );
    const before = factorNotices.length;
    const out = await unenrollPasskeyAndRevokeKeys(sql, A, 'cred-1');
    expect(out).toEqual({ credentialId: 'cred-1', remaining: 1, sessionsRevoked: 2, keysRevoked: 2 });
    // The removal queued its factor-changed notice (I-signin-sessions-08).
    expect(factorNotices.slice(before).some((values) => values.includes('passkey_removed'))).toBe(true);
    expect(sql.keys.map((k) => k.revoked)).toEqual([true, true, true]);

    const liveDoor = new PlaceDoor((async () => [{ id: 'live-1', user_id: A, revoked: true }]) as never);
    await expect(liveDoor.assertApiKeyLive('live-1')).rejects.toMatchObject({
      code: 'auth.api_key_revoked',
    });
  });

  it('unknown cred refuses passkey_missing and keys stay live', async () => {
    const sql = combinedStore(
      [{ id: A, webauthn_creds: [enrolled] }],
      [{ id: 'live-1', user_id: A, revoked: false }],
      [{ id: 'live-1', user_id: A, revoked: false }],
    );
    await expect(unenrollPasskeyAndRevokeKeys(sql, A, 'cred-unknown')).rejects.toMatchObject({
      code: 'auth.passkey_missing',
    });
    expect(sql.keyWrites).toBe(0);
    expect(sql.sessionWrites).toBe(0);
    expect(sql.keys[0]?.revoked).toBe(false);
  });

  it('missing user refuses not_found and keys stay live', async () => {
    const sql = combinedStore([], [{ id: 'live-1', user_id: A, revoked: false }], [{ id: 'live-1', user_id: A, revoked: false }]);
    await expect(unenrollPasskeyAndRevokeKeys(sql, A, 'cred-1')).rejects.toMatchObject({
      code: 'auth.not_found',
    });
    expect(sql.keyWrites).toBe(0);
    expect(sql.sessionWrites).toBe(0);
    expect(sql.keys[0]?.revoked).toBe(false);
  });

  it('blank credentialId refuses credential_id_missing and keys stay live', async () => {
    const sql = combinedStore(
      [{ id: A, webauthn_creds: [enrolled] }],
      [{ id: 'live-1', user_id: A, revoked: false }],
      [{ id: 'live-1', user_id: A, revoked: false }],
    );
    await expect(unenrollPasskeyAndRevokeKeys(sql, A, '')).rejects.toMatchObject({
      code: 'auth.credential_id_missing',
    });
    await expect(unenrollPasskeyAndRevokeKeys(sql, A, '   ')).rejects.toMatchObject({
      code: 'auth.credential_id_missing',
    });
    expect(sql.keyWrites).toBe(0);
    expect(sql.sessionWrites).toBe(0);
    expect(sql.keys[0]?.revoked).toBe(false);
  });

  it('does not revoke a different user’s keys', async () => {
    const sql = combinedStore(
      [{ id: A, webauthn_creds: [enrolled] }],
      [
        { id: 'live-1', user_id: A, revoked: false },
        { id: 'b-session', user_id: B, revoked: false },
      ],
      [
        { id: 'live-1', user_id: A, revoked: false },
        { id: 'b-key', user_id: B, revoked: false },
      ],
    );
    const out = await unenrollPasskeyAndRevokeKeys(sql, A, 'cred-1');
    expect(out).toEqual({ credentialId: 'cred-1', remaining: 0, sessionsRevoked: 1, keysRevoked: 1 });
    expect(sql.keys.find((k) => k.id === 'live-1')?.revoked).toBe(true);
    expect(sql.keys.find((k) => k.id === 'b-key')?.revoked).toBe(false);
  });
});
