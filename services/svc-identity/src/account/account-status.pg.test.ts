/**
 * Account status against Postgres (I-signin-sessions-22): an active account blocks nothing; each restriction identity
 * keeps shows with only what its own guard refuses, its code and start, and how it ends; a staff restriction's free
 * text never shows; `mine` reads only the caller and `of` is behind `admin:read`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { type Context } from '@intafaced/contracts';
import { ACCOUNT_ACTIONS, accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { SecurityLock } from '../auth/security-lock.js';
import type { KycCapabilityMap } from '../kyc/capabilities.js';
import { AccountStatusDesk } from './account-status.js';
import { createAccountStatusRouter } from './account-status-router.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-account-status-pg-test-secret-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const PASSWORD = 'correct horse battery staple';

if (!(await postgresAvailable(TEST_URL))) {
  describe.skip('account status (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_account_status',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  auth.useLogger({ warn: () => undefined });
  await rank.seedTiers();
  afterAll(async () => {
    await db.drop();
  });
  const REASONS = new Map([
    ['compliance_hold', { code: 'compliance_hold', reason: 'TEST: switched off after a review.', guidance: 'TEST: ask Support.' }],
  ]);
  // The owner's level map as `assertRequestable` reads it: full grants trading crypto; custody of crypto is on no level.
  const LEVELS = new Map([['full', ['trade_crypto']]]) as KycCapabilityMap;
  const desk = new AccountStatusDesk(db.sql, 3600, REASONS, LEVELS);
  // What an account with no switched-off capability can do: asking for a level with one is not listed for it.
  const EVERY = ACCOUNT_ACTIONS.filter((a) => a !== 'request_level_with_switched_off_capability');
  const lock = new SecurityLock(db.sql, 0);
  let n = 0;
  const person = async () => {
    const handle = `as${process.pid}${++n}`;
    return (await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' })).userId;
  };
  // Every case reads both views: the owner's may differ from staff's only by hiding a staff closure code.
  const read = async (userId: string) => {
    const staff = accountStatusSchema.parse(await desk.read(userId, 'staff'));
    const owner = accountStatusSchema.parse(await desk.read(userId, 'owner'));
    const hidden = staff.restrictions.map((r) =>
      r.kind === 'closed' && r.reasonCode !== 'customer_request' ? { ...r, reasonCode: null } : r,
    );
    expect(owner).toEqual({ ...staff, restrictions: hidden });
    return staff;
  };

  describe('account status', () => {
    it('an active account blocks nothing: everything is in "you can still"', async () => {
      const status = await read(await person());
      expect(status).toEqual({
        state: 'active',
        reasonCode: null,
        since: null,
        restrictions: [],
        canStill: EVERY,
        cannot: [],
      });
    });

    it("the owner's freeze: frozen by you, blocks a new API key and every trade INTAFACED places, and lifts after the published wait", async () => {
      const userId = await person();
      const done = await auth.selfFreeze({
        userId,
        actor: { delegated: false, privileged: false, mfa: false },
        reason: 'compromise',
        password: PASSWORD,
      });
      const status = await read(userId);
      expect(status).toMatchObject({ state: 'frozen_self', reasonCode: 'compromise', since: done.since.toISOString() });
      expect(status.restrictions).toEqual([
        {
          kind: 'self_freeze',
          reasonCode: 'compromise',
          since: done.since.toISOString(),
          blocks: ['create_api_key', 'trade'],
          lift: { by: 'owner_after_wait', availableAt: new Date(done.since.getTime() + 3600_000).toISOString() },
          capability: null,
          owner: null,
        },
      ]);
      expect(status.cannot).toEqual([
        { action: 'trade', kind: 'self_freeze' },
        { action: 'create_api_key', kind: 'self_freeze' },
      ]);
      expect(status.canStill).toContain('sign_in');
      // With no wait published, the lift time is unknown and the page says a lift refuses.
      const unpublished = accountStatusSchema.parse(await new AccountStatusDesk(db.sql, undefined, REASONS, LEVELS).read(userId, 'staff'));
      expect(unpublished.restrictions[0]!.lift).toEqual({ by: 'owner_after_wait', availableAt: null });
    });

    it('a security lock names who set it and blocks the security changes and withdrawal addresses; an ended lock is gone', async () => {
      const userId = await person();
      await lock.lock(userId, { kind: 'self', userId });
      const status = await read(userId);
      expect(status.state).toBe('restricted');
      expect(status.restrictions).toEqual([
        expect.objectContaining({ kind: 'security_lock', reasonCode: 'set_by_you', lift: { by: 'owner_unlock', endsAt: null } }),
      ]);
      expect(status.cannot.map((c) => c.action)).toEqual([
        'change_password',
        'change_signin_methods',
        'reset_password',
        'reset_second_factor',
        'add_recovery_keys',
        'add_withdrawal_address',
        'withdraw_to_address',
      ]);
      expect(status.canStill).toEqual(['sign_in', 'trade', 'create_api_key']);
      await db.sql`UPDATE account_security_locks SET unlock_requested_at = now() - interval '2 seconds', unlocks_at = now() - interval '1 second' WHERE user_id = ${userId}`;
      expect((await read(userId)).state).toBe('active');
    });

    it('a staff trading restriction is listed with no reason on file, and blocks trading, which identity refuses', async () => {
      const userId = await person();
      await db.sql`INSERT INTO trading_restrictions (user_id, restricted, version) VALUES (${userId}, true, 1)`;
      const status = await read(userId);
      // OperationIdentityDecisions.decide cancels every fresh svc-trade operation while it holds.
      expect(status).toMatchObject({
        state: 'restricted',
        reasonCode: null,
        cannot: [{ action: 'trade', kind: 'trading_restricted' }],
        canStill: EVERY.filter((a) => a !== 'trade'),
      });
      expect(status.restrictions[0]!.blocks).toEqual(['trade']);
      expect(status.restrictions[0]).toMatchObject({ kind: 'trading_restricted', lift: { by: 'staff' } });
      expect(status.restrictions[0]!.since).toBeNull();
      await db.sql`UPDATE trading_restrictions SET restricted = false WHERE user_id = ${userId}`;
      expect((await read(userId)).state).toBe('active');
    });

    it('a trading restriction with a listed code carries its words and next step; a code no longer listed reads null words', async () => {
      const TRADING = new Map([
        ['market_conduct_review', { code: 'market_conduct_review', reason: 'TEST: paused for review.', guidance: 'TEST: ask Support.' }],
      ]);
      const listed = new AccountStatusDesk(db.sql, 3600, REASONS, LEVELS, TRADING);
      const userId = await person();
      await db.sql`INSERT INTO trading_restrictions (user_id, restricted, version, reason_code) VALUES (${userId}, true, 1, 'market_conduct_review')`;
      const status = accountStatusSchema.parse(await listed.read(userId, 'owner'));
      expect(status.restrictions).toHaveLength(1);
      expect(status.restrictions[0]).toMatchObject({
        kind: 'trading_restricted',
        reasonCode: null,
        owner: { code: 'market_conduct_review', text: 'TEST: paused for review.', guidance: 'TEST: ask Support.' },
      });
      // The owner's list no longer has it: the code stays, its words read null (the page says it is no longer listed).
      const dropped = accountStatusSchema.parse(
        await new AccountStatusDesk(db.sql, 3600, REASONS, LEVELS, new Map()).read(userId, 'owner'),
      );
      expect(dropped.restrictions[0]!.owner).toEqual({ code: 'market_conduct_review', text: null, guidance: null });
      // With no code on file there is no owner reason.
      await db.sql`UPDATE trading_restrictions SET reason_code = NULL WHERE user_id = ${userId}`;
      expect(accountStatusSchema.parse(await listed.read(userId, 'owner')).restrictions[0]!.owner).toBeNull();
    });

    it("a staff freeze blocks everything and only staff lift it; the owner's freeze on top is listed too", async () => {
      const userId = await person();
      await auth.selfFreeze({ userId, actor: { delegated: false, privileged: false, mfa: false }, reason: 'personal', password: PASSWORD });
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${userId}`;
      const status = await read(userId);
      expect(status).toMatchObject({ state: 'frozen', reasonCode: null, canStill: [] });
      expect(status.restrictions.map((r) => [r.kind, r.lift.by])).toEqual([
        ['staff_freeze', 'staff'],
        ['self_freeze', 'owner_after_wait'],
      ]);
      expect(status.cannot.every((c) => c.kind === 'staff_freeze')).toBe(true);
    });

    it("a KYC capability compliance switched off is listed with the owner's words and next step, and never lifts", async () => {
      const userId = await person();
      await db.sql`
        INSERT INTO kyc_capabilities (user_id, capability, state, decided_by, reason_code)
        VALUES (${userId}, 'trade_crypto', 'inactive', 'reviewer', 'compliance_hold'),
               (${userId}, 'custody_crypto', 'inactive', 'reviewer', 'no_longer_listed'),
               (${userId}, 'transfer_fiat', 'active', NULL, NULL)`;
      const status = await read(userId);
      expect(status).toMatchObject({
        state: 'restricted',
        reasonCode: null,
        cannot: [
          { action: 'trade', kind: 'capability_off' },
          { action: 'request_level_with_switched_off_capability', kind: 'capability_off' },
        ],
      });
      expect(status.canStill).not.toContain('trade');
      expect(status.canStill).not.toContain('request_level_with_switched_off_capability');
      // Trading crypto is granted by full and read by svc-trade, so it blocks trading and a request for full; custody
      // of crypto is on no level and custody is off at launch, so it blocks nothing.
      expect(status.restrictions.map((r) => [r.kind, r.capability, r.owner, r.blocks, r.lift])).toEqual([
        ['capability_off', 'custody_crypto', { code: 'no_longer_listed', text: null, guidance: null }, [], { by: 'none' }],
        [
          'capability_off',
          'trade_crypto',
          { code: 'compliance_hold', text: 'TEST: switched off after a review.', guidance: 'TEST: ask Support.' },
          ['trade', 'request_level_with_switched_off_capability'],
          { by: 'none' },
        ],
      ]);
      expect(status.restrictions.every((r) => r.since !== null)).toBe(true);
      // With no level map published, no level request is refused, but trade_crypto still blocks trading in svc-trade;
      // an unmapped custody_crypto switch-off alone leaves the account active.
      const unmapped = accountStatusSchema.parse(await new AccountStatusDesk(db.sql, 3600, REASONS, new Map()).read(userId, 'staff'));
      expect(unmapped).toMatchObject({
        state: 'restricted',
        cannot: [{ action: 'trade', kind: 'capability_off' }],
      });
      expect(unmapped.restrictions.map((r) => r.blocks)).toEqual([[], ['trade']]);
      expect(unmapped.canStill).toContain('request_level_with_switched_off_capability');

      // A switched-off transfer capability blocks withdrawals/transfers too.
      const transferUser = await person();
      await db.sql`
        INSERT INTO kyc_capabilities (user_id, capability, state, decided_by, reason_code)
        VALUES (${transferUser}, 'transfer_crypto', 'inactive', 'reviewer', 'compliance_hold')`;
      const transferStatus = await read(transferUser);
      expect(transferStatus).toMatchObject({
        state: 'restricted',
        cannot: [{ action: 'withdraw_to_address', kind: 'capability_off' }],
      });
      expect(transferStatus.restrictions[0]?.blocks).toEqual(['withdraw_to_address']);
    });

    it('a closed account names the closure code staff recorded', async () => {
      const userId = await person();
      await db.sql`UPDATE users SET status = 'closed', closed_reason = 'customer_request' WHERE id = ${userId}`;
      expect(await read(userId)).toMatchObject({ state: 'closed', reasonCode: 'customer_request', canStill: [] });
      expect(await desk.read(userId, 'owner')).toMatchObject({ state: 'closed', reasonCode: 'customer_request' });
      // A staff closure code is for staff: the owner's own read never names a fraud finding.
      const staffClosed = await person();
      await db.sql`UPDATE users SET status = 'closed', closed_reason = 'fraud' WHERE id = ${staffClosed}`;
      expect(await desk.read(staffClosed, 'staff')).toMatchObject({ state: 'closed', reasonCode: 'fraud' });
      const ownView = accountStatusSchema.parse(await desk.read(staffClosed, 'owner'));
      expect(ownView).toMatchObject({ state: 'closed', reasonCode: null });
      expect(ownView.restrictions[0]).toMatchObject({ kind: 'closed', reasonCode: null });
      // Closed by the person through the closure flow: no staff code, so the finalised closure is the code and the time.
      const own = await person();
      await db.sql`UPDATE users SET status = 'closed' WHERE id = ${own}`;
      await db.sql`
        INSERT INTO account_closures (user_id, status, requested_at, effective_at, finalized_at, client_request_id)
        VALUES (${own}, 'closed', now() - interval '1 day', now(), now(), 'close-1')`;
      const closed = await read(own);
      expect(closed.restrictions[0]).toMatchObject({ kind: 'closed', reasonCode: 'customer_request' });
      expect(closed.restrictions[0]!.since).not.toBeNull();
      expect(await desk.read('00000000-0000-4000-8000-000000000000', 'staff')).toBeNull();
    });

    it('a staff close with a grace date reads closed, with its date and code, and stops only trading (J-identity-14 #1)', async () => {
      const userId = await person();
      await db.sql`UPDATE users SET closed_reason = 'other', close_grace_until = now() + interval '14 days' WHERE id = ${userId}`;
      const grace = (await db.sql<Array<{ grace: Date }>>`SELECT close_grace_until AS grace FROM users WHERE id = ${userId}`)[0]!.grace;
      const own = accountStatusSchema.parse(await desk.read(userId, 'owner'));
      expect(own).toMatchObject({ state: 'closed', reasonCode: 'other', cannot: [{ action: 'trade', kind: 'closed' }] });
      expect(own.restrictions).toEqual([
        {
          kind: 'closed',
          reasonCode: 'other',
          since: null,
          blocks: ['trade'],
          lift: { by: 'staff' },
          capability: null,
          owner: null,
          graceUntil: grace.toISOString(),
        },
      ]);
      expect(own.canStill).toEqual(expect.arrayContaining(['sign_in', 'withdraw_to_address', 'add_withdrawal_address']));
      // A fraud finding is never tipped off to the owner, in grace or after.
      await db.sql`UPDATE users SET closed_reason = 'fraud' WHERE id = ${userId}`;
      expect(await desk.read(userId, 'owner')).toMatchObject({ state: 'closed', reasonCode: null });
      expect(await desk.read(userId, 'staff')).toMatchObject({ state: 'closed', reasonCode: 'fraud' });
    });

    it('`mine` reads only the caller; `of` is for admin:read', async () => {
      const userId = await person();
      const other = await person();
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${other}`;
      const caller = (scopes: string[]) =>
        createAccountStatusRouter(desk).createCaller({
          principal: { userId, sid: 'sid-1', scopes, mfa: false },
          service: null,
          region: 'DE',
          requestId: 'req-status',
        } as Context);
      expect((await caller(['identity:read']).accountStatus.mine()).state).toBe('active');
      await expect(caller(['identity:read']).accountStatus.of({ userId: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect((await caller(['admin:read']).accountStatus.of({ userId: other })).state).toBe('frozen');
      await expect(caller(['identity:read']).accountStatus.mine({ userId: other } as never)).resolves.toMatchObject({ state: 'active' });
      // A staff read is for a person signed in: an API key, a sub-account or a service is refused; a sub-account session
      // never reads the owner's status as its own.
      const as = (extra: Record<string, unknown>, service: string | null = null) =>
        createAccountStatusRouter(desk).createCaller({
          principal: { userId, sid: 'sid-1', scopes: ['admin:read', 'identity:read'], mfa: false, ...extra },
          service,
          region: 'DE',
          requestId: 'req-status',
        } as Context);
      await expect(as({ kid: 'key-1' }).accountStatus.of({ userId: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(as({ sub_account: 'sub-1' }).accountStatus.of({ userId: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(as({}, 'svc-ops').accountStatus.of({ userId: other })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(as({ sub_account: 'sub-1' }).accountStatus.mine()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    });
  });
}
