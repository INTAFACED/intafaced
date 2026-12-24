import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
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
  const LEVELS = new Map([['full', ['trade_crypto']]]) as KycCapabilityMap;
  const desk = new AccountStatusDesk(db.sql, 3600, REASONS, LEVELS);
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
