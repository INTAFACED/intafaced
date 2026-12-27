import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import type { AuthService } from '../auth/auth-service.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import type { RankService } from '../rank/rank-service.js';
import { createIdentityRouter } from '../router.js';
import { WaitlistService } from './waitlist-service.js';
import { MemoryWaitlistStore, SqlWaitlistStore, type WaitlistStore } from './waitlist-store.js';

const URL_ = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const tokens = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const OWNER = '11111111-1111-4111-8111-111111111111';
const NOBODY: Context = { principal: null, service: null, region: 'DE', requestId: 'req-1' };

function rulesOfTheList(freshStore: () => WaitlistStore) {
  const run = Math.random().toString(36).slice(2, 10);
  const at = (name: string) => `${name}-${run}@example.com`;

  function open(selfEmail: { email: string; emailVerified: boolean } | null = null) {
    const store = freshStore();
    const waitlist = new WaitlistService(store, { drop: '0' });
    const auth = partial<AuthService>({ selfEmail: async () => selfEmail });
    const router = createIdentityRouter(auth, partial<RankService>({}), { registrationOpen: true, waitlist });
    return { store, router, stranger: router.createCaller(NOBODY) };
  }
  const answerOf = (call: Promise<unknown>) =>
    call.then(
      (answer) => ({ answer }),
      (err: { code?: string; message?: string }) => ({ code: err.code, message: err.message }),
    );

  it('a new and a known address get the same answer, with and without an invitation code', async () => {
    const { store, stranger } = open();
    await stranger.waitlist.enroll({ email: at('inviter') });
    const code = (await store.getByEmail(at('inviter')))!.referralCode;
    await stranger.waitlist.enroll({ email: at('other-inviter') });
    const otherCode = (await store.getByEmail(at('other-inviter')))!.referralCode;
    await stranger.waitlist.enroll({ email: at('invited'), referralCode: otherCode });

    const answers = await Promise.all([
      answerOf(stranger.waitlist.enroll({ email: at('new') })),
      answerOf(stranger.waitlist.enroll({ email: at('new-with-code'), referralCode: code })),
      answerOf(stranger.waitlist.enroll({ email: at('invited') })),
      answerOf(stranger.waitlist.enroll({ email: at('invited').toUpperCase(), referralCode: code })),
      answerOf(stranger.waitlist.enroll({ email: at('inviter'), referralCode: code })),
    ]);
    for (const answer of answers) expect(answer).toEqual({ answer: { accepted: true } });

    const unknown = '000000000000';
    const refusedNew = await answerOf(stranger.waitlist.enroll({ email: at('never-joined'), referralCode: unknown }));
    const refusedKnown = await answerOf(stranger.waitlist.enroll({ email: at('invited'), referralCode: unknown }));
    expect(refusedNew).toMatchObject({ code: 'NOT_FOUND' });
    expect(refusedKnown).toEqual(refusedNew);
    expect(await store.getByEmail(at('never-joined'))).toBeNull();
  });

  it('typing a known address with a code changes neither its entry nor the count of the code', async () => {
    const { store, stranger } = open();
    await stranger.waitlist.enroll({ email: at('a') });
    await stranger.waitlist.enroll({ email: at('b') });
    const before = [await store.getByEmail(at('a')), await store.getByEmail(at('b'))];

    await answerOf(stranger.waitlist.enroll({ email: at('a'), referralCode: before[1]!.referralCode }));
    expect([await store.getByEmail(at('a')), await store.getByEmail(at('b'))]).toEqual(before);

    await stranger.waitlist.enroll({ email: at('c'), referralCode: before[1]!.referralCode });
    expect(await store.getByEmail(at('c'))).toMatchObject({ referredBy: before[1]!.referralCode });
    expect(await store.getByEmail(at('b'))).toMatchObject({ referredCount: 1 });
  });

  it('the same new address sent several times at once joins once, and every sender gets the same answer', async () => {
    const { store, stranger } = open();
    await stranger.waitlist.enroll({ email: at('host') });
    const code = (await store.getByEmail(at('host')))!.referralCode;
    const answers = await Promise.all(
      Array.from({ length: 6 }, () => answerOf(stranger.waitlist.enroll({ email: at('eager'), referralCode: code }))),
    );
    for (const answer of answers) expect(answer).toEqual({ answer: { accepted: true } });
    expect(await store.getByEmail(at('host'))).toMatchObject({ referredCount: 1 });
  });

  it('the owner of a confirmed address reads place and code signed in, and only there', async () => {
    const { store, router, stranger } = open({ email: at('owner'), emailVerified: true });
    await stranger.waitlist.enroll({ email: at('owner') });
    const entry = (await store.getByEmail(at('owner')))!;

    const { token } = await issueAccessToken(
      { userId: OWNER, sessionId: '44444444-4444-4444-8444-444444444444', scopes: ['identity:read'], tier: 'none', mfa: false },
      tokens,
    );
    const owner = router.createCaller({ ...NOBODY, principal: await verifyAccessToken(token, tokens) });
    expect(await owner.waitlist.mine()).toMatchObject({ referralCode: entry.referralCode, position: entry.position });
    expect(await answerOf(stranger.waitlist.mine())).toMatchObject({ code: 'UNAUTHORIZED' });
    expect(Object.keys(router._def.procedures).filter((path) => path.startsWith('waitlist.'))).not.toContain('waitlist.position');
  });
}

describe('the waiting list answers every address the same (in memory)', () => {
  rulesOfTheList(() => new MemoryWaitlistStore());

  it('a quick, a slow and a refused look at the list are all answered on the same step', async () => {
    const answeredAfter = async (took: number, referralCode?: string) => {
      const ticks = [0, took];
      let waited = 0;
      const clock = {
        now: () => ticks.shift()!,
        wait: async (ms: number) => {
          waited = ms;
        },
      };
      const waitlist = new WaitlistService(new MemoryWaitlistStore(), { drop: '0' }, undefined, clock);
      await waitlist.enroll({ email: 'a@example.com', ...(referralCode ? { referralCode } : {}) }).catch(() => undefined);
      return took + waited;
    };
    expect(await answeredAfter(2)).toBe(250);
    expect(await answeredAfter(60)).toBe(250);
    expect(await answeredAfter(60, '000000000000')).toBe(250);
    expect(await answeredAfter(251)).toBe(500);
  });
});

if (!(await postgresAvailable(URL_))) {
  describe.skip('the waiting list answers every address the same (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const drizzle = fileURLToPath(new URL('../../drizzle', import.meta.url));
  const db = await createTestDb({
    service: 'identity_waitlist',
    url: URL_,
    migrations: readdirSync(drizzle)
      .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
      .sort()
      .map((file) => readFileSync(join(drizzle, file), 'utf8'))
      .map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(() => db.drop());

  describe('the waiting list answers every address the same (Postgres)', () => {
    rulesOfTheList(() => new SqlWaitlistStore(db.sql));
  });
}
