import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { SESSION_SCOPES } from '@intafaced/auth';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import type { FactorActor } from './factor-gate.js';
import { RankService } from '../rank/rank-service.js';
import { mintFreezeLink } from './freeze-link.js';
import type { PasswordResetMail } from './password-reset.js';
import { SelfFreezeLift, type SelfFreezeLiftError } from './self-freeze-lift.js';
import { EmailChange } from '../account/email-change.js';
import { ReceiveContactService } from '../account/receive-contacts.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-lift-pg-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

if (!(await postgresAvailable(TEST_URL))) {
  describe.skip('self-freeze lift (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_freeze_lift',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  await rank.seedTiers();
  const sent: Array<Parameters<PasswordResetMail['send']>[0]> = [];
  auth.usePasswordResetMail({ send: async (m) => void sent.push(m) });
  auth.usePasswordResetTtl(600);
  auth.usePasswordResetPolicy({
    maxAttempts: 3,
    requestMax: 100,
    requestWindowSeconds: 3600,
    sourceRequestMax: 1000,
    subjectKey: 'test-only-flow-subject-key-0123456789abcdef',
  });
  afterAll(async () => {
    await db.drop();
  });
  const PASSWORD = 'correct horse battery staple';
  const me: FactorActor = { delegated: false, privileged: false, mfa: false };
  let n = 0;
  const frozenPerson = async () => {
    const handle = `lf${process.pid}${++n}`;
    const u = await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' });
    await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'temporary', password: PASSWORD });
    return u.userId;
  };

  describe('self-freeze lift', () => {
    const NEXT = 'a different staple battery horse 9';
    const compromised = async () => {
      const handle = `lc${process.pid}${++n}`;
      const email = `${handle}@example.com`;
      const u = await auth.register({ handle, email, password: PASSWORD, region: 'DE' });
      await db.sql`UPDATE users SET email_verified_at = now() WHERE id = ${u.userId}`;
      await auth.selfFreeze({ userId: u.userId, actor: me, reason: 'compromise', password: PASSWORD });
      return { userId: u.userId, email, handle };
    };
    const lifter = (wait: number) => new SelfFreezeLift(db.sql, wait, { afterQueue() {} });
    const resetByMail = async (email: string, newPassword = NEXT) => {
      sent.length = 0;
      await auth.requestPasswordReset({ email });
      await auth.drainMailOutbox();
      const code = sent.find((m) => m.purpose === 'password-reset' && m.email === email)!.code;
      await auth.completePasswordReset({ code, newPassword });
    };
    const signIn = async (who: { userId: string }) => {
      const [row] = await db.sql<Array<{ id: string }>>`
        UPDATE sessions SET revoked = false WHERE id = (SELECT id FROM sessions WHERE user_id = ${who.userId} LIMIT 1) RETURNING id`;
      return row!.id;
    };

    it('refuses before the owner wait has passed and keeps the freeze', async () => {
      const userId = await frozenPerson();
      const lift = new SelfFreezeLift(db.sql, 3600);
      await expect(lift.lift(userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_too_soon' });
      expect(await auth.selfFreezeStatus(userId)).toMatchObject({ frozen: true });
      // Catches: the wait counted from the freeze again, which leaves no time to cancel an ask; both are timestamps
      {
        const who = await compromised();
        await db.sql`UPDATE account_self_freezes SET since = now() - interval '2 days' WHERE user_id = ${who.userId}`;
        await resetByMail(who.email);
        const lift = lifter(3600);
        const first = (await lift.ask(who.userId))!;
        expect(first.secondsLeft).toBeGreaterThan(3500);
        await expect(lift.lift(who.userId)).rejects.toMatchObject({
          code: 'identity.self_freeze_lift_too_soon',
          availableAt: first.availableAt,
        });
        expect((await lift.ask(who.userId))!.askedAt).toEqual(first.askedAt);
        const mails = await db.sql`SELECT 1 FROM mail_outbox WHERE user_id = ${who.userId} AND purpose = 'self-freeze-lift-asked'`;
        expect(mails).toHaveLength(1);
      }
      // Catches: a stranger moving the account email or dropping a contact before asking, so the notice and the reset link reach them
      {
        const who = await compromised();
        const sessionId = await signIn(who);
        const change = new EmailChange({
          sql: db.sql,
          approvals: { consume: async () => undefined },
          mail: { send: async () => undefined },
          ttlSeconds: 600,
          maxAttempts: 3,
          now: () => new Date('2026-06-01T00:00:00.000Z'),
          log: { warn() {} },
        });
        await expect(
          change.begin({ userId: who.userId, sessionId, newEmail: 'stranger@example.com', stepUpApprovalId: 'a' }),
        ).rejects.toMatchObject({ code: 'identity.account_frozen_self' });
        const [contact] = await db.sql<Array<{ id: string }>>`
          INSERT INTO receive_contacts (user_id, channel, target, verified_at)
          VALUES (${who.userId}, 'email', ${`kept-${who.email}`}, now()) RETURNING id`;
        const contacts = new ReceiveContactService({
          sql: db.sql,
          mail: undefined,
          text: undefined,
          settings: { max: 5, codeTtlSeconds: 600, codeMaxAttempts: 3 },
          log: { warn() {} },
        });
        await expect(
          contacts.remove({ userId: who.userId, sessionId, apiKey: false, subAccount: false }, { id: contact!.id }),
        ).rejects.toMatchObject({ code: 'identity.account_frozen_self' });
      }
    });

    it('lifts once the wait has passed, and a retry changes nothing', async () => {
      const userId = await frozenPerson();
      const lift = new SelfFreezeLift(db.sql, 0);
      const first = await lift.lift(userId);
      expect(first.changed).toBe(true);
      expect(first.liftedAt).toBeInstanceOf(Date);
      expect(await auth.selfFreezeStatus(userId)).toMatchObject({ frozen: false });
      expect(await lift.lift(userId)).toEqual({ frozen: false, changed: false, liftedAt: null });
      const rows = await db.sql<Array<{ state: string }>>`SELECT state FROM account_self_freezes WHERE user_id = ${userId}`;
      expect(rows.map((r) => r.state)).toEqual(['lifted']);
      // Catches: a stranger holding the old password and second factor reopening an account frozen because they got in; no type tells whose password it is
      {
        const who = await compromised();
        const lift = lifter(0);
        await expect(lift.lift(who.userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_not_asked' });
        expect(await lift.ask(who.userId)).toMatchObject({ secondsLeft: 0 });
        await expect(lift.assertDue(who.userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_new_password' });
        const sessionId = await signIn(who);
        await auth.changePassword({ userId: who.userId, sessionId, actor: me, currentPassword: PASSWORD, newPassword: `${NEXT} own` });
        await expect(lift.lift(who.userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_new_password' });
        expect(await auth.selfFreezeStatus(who.userId)).toMatchObject({ frozen: true, reason: 'compromise' });
        await resetByMail(who.email);
        expect(await lift.lift(who.userId)).toMatchObject({ frozen: false, changed: true });
      }
      // Catches: a lift that leaves the stranger signed in; the lift answers the same either way
      {
        const who = await compromised();
        const lift = lifter(0);
        await lift.ask(who.userId);
        await resetByMail(who.email);
        await signIn(who);
        await db.sql`UPDATE account_self_freezes SET state = 'lifted' WHERE user_id = ${who.userId}`;
        await auth.createApiKey({ userId: who.userId, name: 'k', scopes: ['identity:read'], grantorScopes: SESSION_SCOPES });
        await db.sql`UPDATE account_self_freezes SET state = 'frozen' WHERE user_id = ${who.userId}`;
        const live = async () => {
          const [row] = await db.sql<Array<{ sessions: number; keys: number }>>`
            SELECT (SELECT count(*)::int FROM sessions WHERE user_id = ${who.userId} AND revoked = false) AS sessions,
                   (SELECT count(*)::int FROM api_keys WHERE user_id = ${who.userId} AND revoked = false) AS keys`;
          return row;
        };
        expect(await live()).toEqual({ sessions: 1, keys: 1 });
        await lift.lift(who.userId);
        expect(await live()).toEqual({ sessions: 0, keys: 0 });
        // Catches: "the account was frozen" on the device whose owner has just opened it again.
        const told = await db.sql`SELECT id FROM sessions WHERE user_id = ${who.userId} AND ended_by_freeze`;
        expect(told).toHaveLength(0);
      }
    });

    it('refuses while the wait is unset even with an open freeze', async () => {
      const userId = await frozenPerson();
      await expect(new SelfFreezeLift(db.sql, undefined).lift(userId)).rejects.toMatchObject({
        code: 'identity.self_freeze_lift_wait_unset',
      });
      expect(await auth.selfFreezeStatus(userId)).toMatchObject({ frozen: true });
    });

    it('logs auth.self_freeze_lifted once on a real lift, and not on a retry or a refusal', async () => {
      const userId = await frozenPerson();
      const warn = vi.fn();
      const soon = new SelfFreezeLift(db.sql, 3600);
      soon.useLogger({ warn });
      await expect(soon.lift(userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_too_soon' });
      const lift = new SelfFreezeLift(db.sql, 0);
      lift.useLogger({ warn });
      const done = await lift.lift(userId);
      await lift.lift(userId);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith({ userId, liftedAt: done.liftedAt!.toISOString() }, 'auth.self_freeze_lifted');
      // Catches: a cancelled ask that still lifts, or a contact left out of the notice; the ask itself answers the same either way
      {
        const who = await compromised();
        const second = `second-${who.handle}@example.com`;
        await db.sql`INSERT INTO receive_contacts (user_id, channel, target, verified_at) VALUES
          (${who.userId}, 'email', ${second}, now()), (${who.userId}, 'email', ${`unproved-${second}`}, NULL)`;
        const lift = lifter(0);
        lift.useLogger({ warn });
        expect((await lift.ask(who.userId))!.told.emails).toHaveLength(2);
        await resetByMail(who.email);
        const told = await db.sql<Array<{ recipient: string }>>`
          SELECT recipient FROM mail_outbox WHERE user_id = ${who.userId} AND purpose = 'self-freeze-lift-asked'`;
        expect(told.map((m) => m.recipient).sort()).toEqual([who.email, second].sort());
        const token = await mintFreezeLink(db.sql, { userId: who.userId, email: second, purpose: 'self-freeze-lift-asked' });
        await expect(auth.redeemFreezeLink({ token: token! })).resolves.toMatchObject({ firstUse: true, frozenNow: true });
        await expect(lift.lift(who.userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_not_asked' });
        await lift.ask(who.userId);
        await expect(lift.lift(who.userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_new_password' });
        expect(warn.mock.calls.filter(([, event]) => event === 'auth.self_freeze_lifted')).toHaveLength(1);
      }
    });

    it('assertDue refuses too soon without writing, and passes once due or with nothing open', async () => {
      const userId = await frozenPerson();
      const soon = await new SelfFreezeLift(db.sql, 3600).assertDue(userId).catch((err: unknown) => err);
      expect(soon).toMatchObject({ code: 'identity.self_freeze_lift_too_soon' });
      const left = (soon as SelfFreezeLiftError).secondsLeft!;
      expect(left).toBeGreaterThan(3500);
      expect(left).toBeLessThanOrEqual(3600);
      expect(await auth.selfFreezeStatus(userId)).toMatchObject({ frozen: true });
      await expect(new SelfFreezeLift(db.sql, 0).assertDue(userId)).resolves.toBeUndefined();
      expect(await auth.selfFreezeStatus(userId)).toMatchObject({ frozen: true });
      await expect(new SelfFreezeLift(db.sql, 3600).assertDue('00000000-0000-4000-8000-0000000000ff')).resolves.toBeUndefined();
      // Catches: a compromise reported on an open pause keeping the easy way out; the freeze row already exists, so nothing else fails
      {
        const userId = await frozenPerson();
        const before = await auth.selfFreezeStatus(userId);
        await auth.selfFreeze({ userId, actor: me, reason: 'compromise', password: PASSWORD });
        expect(await auth.selfFreezeStatus(userId)).toMatchObject({ reason: 'compromise', since: before.since });
        await expect(lifter(0).assertDue(userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_not_asked' });
        await expect(lifter(0).lift(userId)).rejects.toMatchObject({ code: 'identity.self_freeze_lift_not_asked' });
      }
    });
  });
}
