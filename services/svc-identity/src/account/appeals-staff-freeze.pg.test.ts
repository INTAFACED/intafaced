import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { MemoryEventBus } from '@intafaced/events';
import { TRPCError } from '@intafaced/contracts/trpc';
import { appealLiftReason } from '@intafaced/contracts/identity-appeals';
import type { Context } from '@intafaced/contracts';
import { founderChangeHash } from '@intafaced/contracts/founder-change-hash';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { FounderControls, parseFounderPair } from '../controls/founder-controls.js';
import { approvedUnfreeze } from '../controls/unfreeze-approval.testkit.js';
import type { KycRejectReasons } from '../kyc/cases.js';
import { TRADING_RESTRICT_ACTION_TYPE, TRADING_RESTRICT_TARGET_SERVICE } from '../auth/action-approval-audience.js';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { AccountAppeals, AppealError, type AppealControls } from './appeals.js';
import { createAppealsRouter } from './appeals-router.js';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const migrationDirectory = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(migrationDirectory)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(migrationDirectory, file), 'utf8'));
const tokens = {
  secret: 'a-staff-freeze-appeals-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const available = await postgresAvailable(url);
const REASONS: KycRejectReasons = new Map([
  ['review_complete', { code: 'review_complete', reason: 'TEST: we reviewed the account', guidance: 'TEST: sign in again' }],
  ['restriction_stands', { code: 'restriction_stands', reason: 'TEST: the freeze stands', guidance: 'TEST: contact support' }],
]);

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    if (err instanceof AppealError) return err.code;
    throw err;
  }
  return 'no refusal';
};

if (!available) {
  describe.skip('staff freeze appeals (Postgres unavailable)', () => {
    it('requires isolated Postgres evidence', () => undefined);
  });
} else {
  const db: TestDatabase = await createTestDatabase({ service: 'identity', url, migrations });
  // Every connection the service has: a decision that asked for a second one would hang sign-in too.
  const only = postgres(db.url, { infer: true, max: 1, connection: { search_path: 'identity,public' }, onnotice: () => undefined });
  let first: Context;
  let second: Context;
  let operator: Context;
  let target: string;
  let controls: FounderControls;

  const seed = async (scopes: string[]): Promise<Context> => {
    const userId = randomUUID();
    const sessionId = randomUUID();
    const handle = `s${userId.replaceAll('-', '').slice(0, 16)}`;
    await db.sql`INSERT INTO users (id, handle, email, email_verified_at, password_hash, totp_secret, totp_enrolled_at) VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, ${new Date('2026-06-01T00:00:00.000Z')}, ${'test-password-hash'}, ${'verified-test-factor'}, ${new Date('2026-06-01T00:00:00.000Z')})`;
    await db.sql`INSERT INTO sessions (id, user_id, refresh_hash, mfa, expires_at) VALUES (${sessionId}, ${userId}, ${`refresh:${sessionId}`}, ${true}, ${new Date('2099-01-01T00:00:00.000Z')})`;
    const { token } = await issueAccessToken({ userId, sessionId, scopes: scopes as never, mfa: true }, tokens);
    return { principal: await verifyAccessToken(token, tokens), service: null, region: 'DE', requestId: randomUUID() };
  };
  const staffScopes = ['identity:read', 'identity:write', 'ops:read', 'ops:write', 'admin:compliance'];

  const freeze = async () => {
    const done = await controls.change(first, {
      requestId: randomUUID(),
      target: { area: 'identity', userId: target },
      action: 'restrict',
      reason: 'Incident review',
      expectedVersion: '0',
    });
    expect(done.outcome).toBe('changed');
  };
  const account = async () =>
    (
      await db.sql<
        Array<{ status: string; version: string }>
      >`SELECT status, identity_control_version::text AS version FROM users WHERE id = ${target}`
    )[0];
  const desk = (sql = only, using: AppealControls = controls) =>
    new AccountAppeals(sql, { windowDays: 30, decisionReasons: REASONS, controls: using });
  const file = (status: 'active' | 'frozen' | 'closed' = 'frozen', clientRequestId = randomUUID()) =>
    desk().submitSignedOut({ userId: target, status }, { text: 'TEST: I did nothing wrong', clientRequestId });

  beforeEach(async () => {
    await db.truncateAll();
    first = await seed(staffScopes);
    second = await seed(staffScopes);
    operator = await seed(staffScopes);
    target = (await seed(['identity:read'])).principal!.userId;
    controls = new FounderControls(only, parseFounderPair(first.principal!.userId, second.principal!.userId));
    expect(await controls.bootstrap()).toBe(true);
  });

  afterAll(async () => {
    await only.end({ timeout: 0 });
    await db.drop();
  });

  describe('the signed-out door', () => {
    const PASSWORD = 'correct horse battery staple';
    const bus = new MemoryEventBus('svc-identity');
    const auth = new AuthService(
      db.sql,
      bus,
      new RankService(db.sql, bus),
      { ...tokens, refreshTtlSeconds: 2_592_000 },
      { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' },
      randomBytes(32).toString('base64'),
      undefined,
      undefined,
      25,
    );
    auth.useLogger({ warn: () => undefined });
    const anon = () =>
      createAppealsRouter(desk(), auth).createCaller({ principal: null, service: null, region: 'DE', requestId: randomUUID() } as Context)
        .accountAppeal;
    const refused = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (err) {
        if (err instanceof TRPCError) return { code: (err.cause as { code?: string } | undefined)?.code, message: err.message };
        throw err;
      }
      return { code: 'no refusal', message: '' };
    };
    let handle: string;
    const send = (identifier: string, password: string, clientRequestId = randomUUID()) =>
      anon().submitSignedOut({ identifier, password, text: 'TEST: please look again', clientRequestId });

    beforeEach(async () => {
      handle = `so${randomUUID().replaceAll('-', '').slice(0, 14)}`;
      target = (await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' })).userId;
    });

    it('answers an unknown name and a wrong password the same, and names the state only after the password verified', async () => {
      await freeze();
      const unknown = await refused(send(`nobody-${handle}@example.com`, PASSWORD));
      const wrong = await refused(send(handle, `${PASSWORD}x`));
      expect(unknown.code).toBe('auth.invalid_credentials');
      expect(wrong).toEqual(unknown);
      expect(await db.sql`SELECT id FROM account_appeals`).toHaveLength(0);
      expect(await send(`${handle}@example.com`, PASSWORD)).toMatchObject({ restriction: 'staff_freeze', status: 'submitted' });
    });

    it('sends an active account to sign in, refuses a closed one, and counts wrong passwords on the sign-in lockout', async () => {
      expect((await refused(send(handle, PASSWORD))).code).toBe('identity.appeal_sign_in');
      await db.sql`UPDATE users SET status = 'closed' WHERE id = ${target}`;
      expect((await refused(send(handle, PASSWORD))).code).toBe('identity.appeal_not_allowed');
      let last = '';
      for (let i = 0; i < 12 && last !== 'auth.too_many_attempts'; i++) last = (await refused(send(handle, `${PASSWORD}x`))).code ?? '';
      expect(last).toBe('auth.too_many_attempts');
      expect((await refused(send(handle, PASSWORD))).code).toBe('auth.too_many_attempts');
      expect(await db.sql`SELECT id FROM account_appeals`).toHaveLength(0);
    });
  });

  // Catches: an appeal against a trading restriction decided by one of the two people who set it, or lifted without an approval made for that very lift; every other case here is about a staff freeze.
  it('an appeal against a trading restriction is decided by a third person, and only an approval made for that lift ends it', async () => {
    const [setter, approver] = [first.principal!.userId, second.principal!.userId];
    controls = new FounderControls(only, parseFounderPair(setter, approver), { tradingRestrictRequiresApproval: true });
    const appeal = () =>
      desk().submit(target, { restriction: 'trading_restricted', text: 'TEST: please look again', clientRequestId: randomUUID() });
    expect(await codeOf(appeal())).toBe('identity.appeal_no_restriction');
    await db.sql`INSERT INTO trading_restrictions (user_id, restricted, version) VALUES (${target}, true, 1)`;
    const result = {
      outcome: 'changed',
      approverUserId: approver,
      target: { area: 'trading', userId: target },
      after: { restricted: true, version: '1' },
    };
    await db.sql`
      INSERT INTO founder_control_audit (audit_id, request_id, actor_id, kind, fingerprint, result, detail)
      VALUES (${randomUUID()}, ${randomUUID()}, ${setter}, 'identity', 'TEST', ${db.sql.json(result)}, ${db.sql.json({ area: 'trading' })})`;
    const made = await appeal();
    expect(await codeOf(appeal())).toBe('identity.appeal_open');
    const uphold = { appealId: made.id, decision: 'uphold' as const, reasonCode: 'restriction_stands', expectedVersion: '1' };
    expect(await codeOf(desk().decide(first, uphold))).toBe('identity.appeal_decider_restricted');
    expect(await codeOf(desk().decide(second, uphold))).toBe('identity.appeal_decider_restricted');
    const lifter = await seed([...staffScopes, 'admin:write']);
    const approvalFor = async (userId: string, appealId: string) => {
      const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), { ttlSeconds: 600 });
      const payloadHash = founderChangeHash({ area: 'trading', userId, action: 'restore', reason: appealLiftReason(appealId) }, '1');
      const asked = await approvals.propose(lifter.principal!.userId, {
        actionType: TRADING_RESTRICT_ACTION_TYPE,
        targetService: TRADING_RESTRICT_TARGET_SERVICE,
        targetId: userId,
        expectedVersion: '1',
        payloadHash,
        policyVersion: 'v1',
      });
      return (await approvals.approve(operator.principal!.userId, asked.approvalId, payloadHash)).approvalId;
    };
    const lift = (appealId: string, approvalId: string) =>
      desk().decide(lifter, {
        appealId,
        decision: 'lift',
        reasonCode: 'review_complete',
        expectedVersion: '1',
        restrictionVersion: '1',
        approvalId,
      });
    const restricted = async () => (await db.sql`SELECT restricted FROM trading_restrictions WHERE user_id = ${target}`)[0]!.restricted;
    for (const approvalId of [randomUUID(), await approvalFor(setter, made.id)])
      await expect(lift(made.id, approvalId)).rejects.toMatchObject({
        code: 'identity.appeal_lift_refused',
        detail: 'restriction_approval_mismatch',
      });
    const refusals = await db.sql`SELECT result->>'code' AS code FROM founder_control_audit WHERE result->>'outcome' = 'refused'`;
    expect(refusals).toEqual([{ code: 'restriction_approval_mismatch' }, { code: 'restriction_approval_mismatch' }]);
    expect(await desk().decide(operator, uphold)).toMatchObject({ status: 'upheld' });
    expect(await restricted()).toBe(true);
    const next = await appeal();
    expect(await lift(next.id, await approvalFor(target, next.id))).toMatchObject({ status: 'lifted' });
    expect(await restricted()).toBe(false);
  });

  describe('a staff freeze appeal', () => {
    it('is filed signed out for a frozen account, names the founder who froze it, and keeps one open', async () => {
      await freeze();
      const appeal = await file();
      expect(appeal).toMatchObject({ restriction: 'staff_freeze', status: 'submitted', decision: null });
      const [row] = await db.sql<
        Array<{ restriction_ref: string; restricted_by: string }>
      >`SELECT restriction_ref, restricted_by FROM account_appeals`;
      expect(row).toEqual({ restriction_ref: 'staff_freeze:1', restricted_by: first.principal!.userId });
      expect(await codeOf(file())).toBe('identity.appeal_open');
    });

    it('is refused for an active account (sign in instead), a closed one, and a freeze no founder control change set', async () => {
      expect(await codeOf(file('active'))).toBe('identity.appeal_sign_in');
      expect(await codeOf(file('closed'))).toBe('identity.appeal_not_allowed');
      expect(await codeOf(file('frozen'))).toBe('identity.appeal_no_restriction');
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${target}`;
      expect(await codeOf(file('frozen'))).toBe('identity.appeal_setter_unknown');
      expect(await db.sql`SELECT id FROM account_appeals`).toHaveLength(0);
    });

    it('is never decided by the founder who froze it; an uphold keeps the freeze', async () => {
      await freeze();
      const appeal = await file();
      const uphold = { appealId: appeal.id, decision: 'uphold' as const, reasonCode: 'restriction_stands', expectedVersion: '1' };
      expect(await codeOf(desk().decide(first, uphold))).toBe('identity.appeal_decider_restricted');
      expect(await desk().decide(second, uphold)).toMatchObject({ status: 'upheld', decision: { outcome: 'upheld' } });
      expect(await account()).toEqual({ status: 'frozen', version: '1' });
    });

    const approvedLift = async (appealId: string) => ({
      appealId,
      decision: 'lift' as const,
      reasonCode: 'review_complete',
      expectedVersion: '1',
      restrictionVersion: '1',
      approvalId: await approvedUnfreeze(db.sql, {
        requesterId: second.principal!.userId,
        approverId: operator.principal!.userId,
        userId: target,
        reason: appealLiftReason(appealId),
        expectedVersion: '1',
      }),
    });

    it('is lifted through the unfreeze four-eyes with the appeal as its reason, once', async () => {
      await freeze();
      const appeal = await file();
      const lift = await approvedLift(appeal.id);
      const crashes: AppealControls = {
        change: async (...change) => {
          await controls.change(...change);
          throw new Error('TEST: died between the lift and the decision');
        },
      };
      await expect(desk(only, crashes).decide(second, lift)).rejects.toThrow('TEST: died');
      expect(await account()).toEqual({ status: 'frozen', version: '1' });
      const done = await desk().decide(second, lift);
      expect(done).toMatchObject({ status: 'lifted', decision: { outcome: 'lifted', reason: { code: 'review_complete' } } });
      expect(await account()).toEqual({ status: 'active', version: '2' });
      expect(await desk().decide(second, lift)).toEqual(done);
      const notices = await db.sql`SELECT detail FROM mail_outbox WHERE user_id = ${target} AND purpose = 'appeal-decided'`;
      expect(notices).toEqual([{ detail: 'lifted' }]);
    });

    // Catches: an appeal that can never be settled, or a second lift, once its lift stands without the decision; no other case leaves the two apart.
    it('is found lifted when its lift was committed without the decision, and is not lifted twice', async () => {
      await freeze();
      const appeal = await file();
      const lift = await approvedLift(appeal.id);
      const alone = await controls.change(second, {
        requestId: randomUUID(),
        target: { area: 'identity', userId: target },
        action: 'restore',
        reason: appealLiftReason(appeal.id),
        expectedVersion: '1',
        approvalId: lift.approvalId,
      });
      expect(alone.outcome).toBe('changed');
      expect(await desk().decide(second, lift)).toMatchObject({ status: 'lifted' });
      expect(await account()).toEqual({ status: 'active', version: '2' });
    });

    // Catches: an account set free by an appeal that says upheld, when the lift and the decision stop sharing a lock or a transaction (#17456); every other case decides alone.
    it('is never both lifted and upheld when two people decide at once', async () => {
      await freeze();
      const appeal = await file();
      const lift = await approvedLift(appeal.id);
      const uphold = { appealId: appeal.id, decision: 'uphold' as const, reasonCode: 'restriction_stands', expectedVersion: '1' };
      const many = new FounderControls(db.sql, parseFounderPair(first.principal!.userId, second.principal!.userId));
      expect(await many.bootstrap()).toBe(true);
      const codes = await Promise.all([
        codeOf(desk(db.sql, many).decide(second, lift)),
        codeOf(desk(db.sql, many).decide(operator, uphold)),
      ]);
      expect([...codes].sort()).toEqual(['identity.appeal_decided', 'no refusal']);
      const lifted = codes[0] === 'no refusal';
      expect(await account()).toEqual(lifted ? { status: 'active', version: '2' } : { status: 'frozen', version: '1' });
      const [row] = await db.sql<Array<{ status: string }>>`SELECT status FROM account_appeals WHERE id = ${appeal.id}`;
      expect(row!.status).toBe(lifted ? 'lifted' : 'upheld');
    });
  });
}
