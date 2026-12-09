import { describe, expect, it, vi } from 'vitest';
import { openLiveSessionAfterNewlyEnrolledPasskey } from './enroll-after-last-session-open.js';

// The WebAuthn library, watched: opening a seat after a passkey must never start a ceremony of its own.
vi.mock('@simplewebauthn/server', async (importOriginal) => {
  const real = await importOriginal<typeof import('@simplewebauthn/server')>();
  return { ...real, generateAuthenticationOptions: vi.fn(real.generateAuthenticationOptions) };
});

function fakeSql(creds: unknown[] | null, session?: { id: string; user_id: string; revoked: boolean }) {
  let sessionReads = 0;
  const statements: string[] = [];
  const fn = async (strings: TemplateStringsArray, ..._values: unknown[]) => {
    const text = strings.join('?').toLowerCase();
    statements.push(text.replace(/\s+/g, ' ').trim());
    if (text.includes('select') && text.includes('webauthn_creds')) {
      if (creds === null) return [];
      return [{ webauthn_creds: creds }];
    }
    if (text.includes('from sessions')) {
      sessionReads += 1;
      if (!session) return [];
      return [
        {
          id: session.id,
          user_id: session.user_id,
          revoked: session.revoked,
          expires_at: new Date(Date.now() + 60_000),
        },
      ];
    }
    throw new Error(`unexpected sql: ${text}`);
  };
  const sql = Object.assign(fn, { statements }) as Parameters<typeof openLiveSessionAfterNewlyEnrolledPasskey>[0] & {
    sessionReads: number;
    statements: string[];
  };
  Object.defineProperty(sql, 'sessionReads', { get: () => sessionReads });
  return sql;
}

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const verifiedAt = '2026-08-25T00:00:00.000Z';
const enrolledAgain = {
  credentialId: 'cred-3',
  publicKey: 'pk',
  counter: 0,
  createdAt: '2026-08-31T02:00:00.000Z',
  lastVerifiedAt: verifiedAt,
};

describe('newlyEnrolledPasskeyOpensSession — enroll after last unenroll', () => {
  it('refuses a live session that belongs to a different user', async () => {
    const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const sql = fakeSql([enrolledAgain], { id: 'live-other', user_id: other, revoked: false });
    const opened = await openLiveSessionAfterNewlyEnrolledPasskey(sql, {
      userId: A,
      sessionId: 'live-other',
    }).then(
      (value) => value,
      () => undefined,
    );
    expect(opened?.userId).not.toBe(other);
    await expect(openLiveSessionAfterNewlyEnrolledPasskey(sql, { userId: A, sessionId: 'live-other' })).rejects.toMatchObject({
      code: 'auth.session_denied',
    });
  });
});
