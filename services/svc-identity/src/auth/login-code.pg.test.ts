import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { EmailChange } from '../account/email-change.js';
import { stubActionApprovals } from './privileged-dual-control.js';
import { createIdentityRouter } from '../router.js';
import { RankService } from '../rank/rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const PASSWORD = 'a long enough sign-in passphrase';
const POLICY = {
  codeTtlSeconds: 600,
  maxAttempts: 3,
  resendSeconds: 60,
  requestMax: 4,
  requestWindowSeconds: 3600,
  sourceRequestMax: 100,
} as const;
const T0 = Date.parse('2026-10-24T09:00:00.000Z');

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const anonContext: Context = { principal: null, service: null, region: 'DE', requestId: 'req-login-code' };

const available = await postgresAvailable(URL);

if (!available) {
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const router = createIdentityRouter(auth, rank, { registrationOpen: true, actionApprovals: stubActionApprovals() });
  const anon = () => router.createCaller(anonContext);

  const sent: Array<{ email: string; code: string; purpose?: string }> = [];
  let nowMs = T0;
  let counter = 0;
  const account = async () => {
    const handle = `lc${process.pid}x${++counter}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD });
    return { handle, email: `${handle}@example.com`, userId: session.userId };
  };
  const refusal = async (promise: Promise<unknown>) => {
    const err = (await promise.then(
      () => undefined,
      (e: unknown) => e,
    )) as { code?: string; cause?: { code?: string; details?: { retryAfterSeconds?: number } } } | undefined;
    expect(err).toBeDefined();
    return { trpc: err!.code, code: err!.cause?.code, retryAfterSeconds: err!.cause?.details?.retryAfterSeconds };
  };
  const codesTo = (email: string) => sent.filter((m) => m.email === email && m.purpose === 'login-code').map((m) => m.code);
  const count = async (table: string) => (await db.sql.unsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;
  const sessionsOf = async (userId: string) =>
    (await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM sessions WHERE user_id = ${userId}`)[0]!.n;

  beforeEach(async () => {
    bus.reset();
    sent.length = 0;
    nowMs = T0;
    auth.usePasswordResetMail({
      async send(message) {
        sent.push(message);
      },
    });
    auth.usePasswordResetPolicy({ subjectKey: 'test-only-flow-subject-key-0123456789abcdef' });
    auth.useLoginCodePolicy(POLICY);
    auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));
    auth.usePasswordResetClock(() => new Date(nowMs));
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('sign-in by a mailed code', () => {

    it('answers an unknown handle, a new address, a frozen account and a real one the same, and mails no code to the unknown handle or the frozen account', async () => {
      const real = await account();
      const frozen = await account();
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${frozen.userId}`;
      const answers = [
        await anon().auth.loginCodeRequest({ identifier: real.email }),
        await anon().auth.loginCodeRequest({ identifier: `nobody${counter}` }),
        await anon().auth.loginCodeRequest({ identifier: frozen.email }),
        await anon().auth.loginCodeRequest({ identifier: `nobody${counter}@example.com` }),
      ];
      for (const a of answers) expect(Object.keys(a).sort()).toEqual(['accepted', 'flowId', 'resendAfterSeconds']);
      expect(await count('auth_flows')).toBe(4);
      expect(await count('mail_outbox')).toBe(4);
      expect(sent.map((m) => m.email)).toEqual([real.email, `nobody${counter}@example.com`]);
      const mailedNew = sent.find((m) => m.email === `nobody${counter}@example.com`)?.code;
      for (const a of answers.slice(1)) {
        const guess = a === answers[3] && mailedNew === '000000' ? '111111' : '000000';
        expect(await refusal(anon().auth.loginWithCode({ flowId: a.flowId, code: guess }))).toMatchObject({ code: 'auth.code_invalid' });
      }
      expect(await sessionsOf(frozen.userId)).toBe(1);
    });










    it('an email change ends the sign-in codes already mailed to the old address', async () => {
      const who = await account();
      const { flowId } = await anon().auth.loginCodeRequest({ identifier: who.email });
      const [code] = codesTo(who.email);
      const before = await sessionsOf(who.userId);
      const [session] = await db.sql<Array<{ id: string }>>`SELECT id FROM sessions WHERE user_id = ${who.userId}`;
      const ids = { userId: who.userId, sessionId: session!.id };
      const mailed: string[] = [];
      const change = new EmailChange({
        sql: db.sql,
        approvals: { consume: async () => ({}) } as never,
        mail: { send: async (m: { code: string }) => void mailed.push(m.code) } as never,
        phone: undefined,
        ttlSeconds: 600,
        maxAttempts: 5,
        now: () => new Date(nowMs),
        log: { warn: () => undefined },
      });
      await change.begin({ ...ids, newEmail: `new.${who.email}`, stepUpApprovalId: 'approval' });
      await change.confirm({ ...ids, code: mailed[0]! });
      expect(await refusal(anon().auth.loginWithCode({ flowId, code: code! }))).toMatchObject({
        trpc: 'UNAUTHORIZED',
        code: 'auth.code_invalid',
      });
      expect(await sessionsOf(who.userId)).toBe(before);
      nowMs += 61_000;
      expect(await refusal(anon().auth.loginCodeResend({ flowId }))).toMatchObject({ code: 'auth.code_expired' });
    });

  });
}
