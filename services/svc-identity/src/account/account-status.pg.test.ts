import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { ACCOUNT_ACTIONS, accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { SecurityLock } from '../auth/security-lock.js';
import type { KycCapabilityMap } from '../kyc/capabilities.js';
import { AccountStatusDesk } from './account-status.js';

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
  const LEVELS = new Map([['full', ['trade_crypto']]]) as KycCapabilityMap;
  const desk = new AccountStatusDesk(db.sql, 3600, REASONS, LEVELS);
  const EVERY = ACCOUNT_ACTIONS.filter((a) => a !== 'request_level_with_switched_off_capability');
  const lock = new SecurityLock(db.sql, 0);
  let n = 0;
  const person = async () => {
    const handle = `as${process.pid}${++n}`;
    return (await auth.register({ handle, email: `${handle}@example.com`, password: PASSWORD, region: 'DE' })).userId;
  };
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
      const unmapped = accountStatusSchema.parse(await new AccountStatusDesk(db.sql, 3600, REASONS, new Map()).read(userId, 'staff'));
      expect(unmapped).toMatchObject({
        state: 'restricted',
        cannot: [{ action: 'trade', kind: 'capability_off' }],
      });
      expect(unmapped.restrictions.map((r) => r.blocks)).toEqual([[], ['trade']]);
      expect(unmapped.canStill).toContain('request_level_with_switched_off_capability');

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
      const staffClosed = await person();
      await db.sql`UPDATE users SET status = 'closed', closed_reason = 'fraud' WHERE id = ${staffClosed}`;
      expect(await desk.read(staffClosed, 'staff')).toMatchObject({ state: 'closed', reasonCode: 'fraud' });
      const ownView = accountStatusSchema.parse(await desk.read(staffClosed, 'owner'));
      expect(ownView).toMatchObject({ state: 'closed', reasonCode: null });
      expect(ownView.restrictions[0]).toMatchObject({ kind: 'closed', reasonCode: null });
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
      await db.sql`UPDATE users SET closed_reason = 'fraud' WHERE id = ${userId}`;
      expect(await desk.read(userId, 'owner')).toMatchObject({ state: 'closed', reasonCode: null });
      expect(await desk.read(userId, 'staff')).toMatchObject({ state: 'closed', reasonCode: 'fraud' });
    });

  });
}
