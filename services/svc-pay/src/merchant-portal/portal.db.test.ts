import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Context } from '@intafaced/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { stubApprovalConsumer } from '../action-approval-consume.js';
import { createFounderAuthority } from '../founder-authority.js';
import { teamReadFromSql } from '../merchant-team-read.js';
import { createMerchantOpsRouter } from '../merchant-ops/router.js';
import { PayError, type MerchantRecord } from '../payment-service.js';
import { SubMerchantService } from '../submerchants.js';
import { createSubMerchantRouter } from '../submerchant-router.js';
import { createMerchantPortalRouter } from './router.js';

/**
 * Portal procedures against Postgres: membership source, reviewed profile
 * changes, onboarding progress, per-asset analytics, customer series, and a
 * PayFac child summary. A foreign merchant id matches a missing id.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const id = () => randomUUID();
const GRAND_DEST = '0x222222222222222222222222222222222222abcd';
// The PayFac child's summary reads a rolling 30 days back from the clock (summary.ts, rolling_30d from new Date()), so
// its rows are dated from the test's own clock: one inside the window, one outside it that must not count. (Failure it
// prevents: rows fixed at 2026-10-05 fell out of the window on 4 Nov 2026, and every full CI run went red.)
const dayBefore = (days: number): string => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const CHILD_DAY_IN = dayBefore(7);
const CHILD_DAY_OUT = dayBefore(40);

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_portal_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const principalOf = (userId: string, over: Partial<Principal> = {}): Principal => ({
  userId,
  sub: userId,
  sid: id(),
  scopes: ['pay:read', 'pay:write', 'pay:onboard'],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 600_000),
  ...over,
});
const ctxOf = (principal: Principal): Context => ({ principal, service: null, region: 'DE', requestId: id() });

async function refusal(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    const err = e as { code: string; message: string; cause?: { code?: string } };
    return { code: err.code, message: err.message, cause: err.cause?.code };
  }
  throw new Error('expected a refusal');
}

const norm = (value: string) => value.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>');

function payLookup(sql: Sql) {
  const load = async (merchantId: string): Promise<MerchantRecord | null> => {
    const rows = await sql<
      Array<{
        id: string;
        user_id: string;
        mode: MerchantRecord['mode'];
        status: MerchantRecord['status'];
        kyb_status: MerchantRecord['kybStatus'];
      }>
    >`
      SELECT id, user_id, mode::text AS mode, status::text AS status, kyb_status::text AS kyb_status
        FROM pay.merchants WHERE id = ${merchantId}`;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      mode: row.mode,
      tier: 0,
      kybStatus: row.kyb_status,
      kybRef: null,
      status: row.status,
      pricing: {},
      settlementPrefs: {},
    };
  };
  return {
    async getMerchant(merchantId: string) {
      const row = await load(merchantId);
      if (!row) throw new PayError(`Merchant ${merchantId} not found`, 'pay.merchant_not_found');
      return row;
    },
    async getMerchantByUserId(userId: string) {
      const rows = await sql<Array<{ id: string }>>`SELECT id FROM pay.merchants WHERE user_id = ${userId}`;
      const found = rows[0];
      return found ? load(found.id) : null;
    },
  };
}

describe('merchant portal procedures', () => {
  let db: TestDatabase;
  let sql: Sql;
  let stop: () => Promise<void>;
  const owner = id();
  const admin = id();
  const adminA = id();
  const finance = id();
  const viewer = id();
  const developer = id();
  const invited = id();
  const removed = id();
  const stranger = id();
  const parentUser = id();
  const childUser = id();
  const grandUser = id();
  const merchantA = id();
  const merchantB = id();
  const parentId = id();
  const childId = id();
  const grandId = id();
  const destRef = '0x1111111111111111111111111111111111111111';
  const complianceUser = id();

  beforeAll(async () => {
    const adminDb = await openAdmin();
    stop = adminDb.stop;
    db = await createTestDatabase({ service: 'pay', url: adminDb.url, migrations });
    sql = db.sql;
    const insert = async (
      merchantId: string,
      userId: string,
      over: { parent?: string | null; mode?: string; kyb?: string; name?: string | null } = {},
    ) => {
      await sql`
        INSERT INTO pay.merchants (id, user_id, mode, status, kyb_status, parent_merchant_id, display_name, legal_name)
        VALUES (
          ${merchantId}, ${userId}, ${over.mode ?? 'gateway'}::pay.merchant_mode, 'active'::pay.merchant_status,
          ${over.kyb ?? 'none'}::pay.kyb_status, ${over.parent ?? null}, ${over.name ?? null}, ${over.name ?? null}
        )`;
    };
    await insert(merchantA, owner, { kyb: 'approved', name: 'Alpha' });
    await insert(merchantB, stranger, { kyb: 'approved', name: 'Beta' });
    await insert(parentId, parentUser, { mode: 'payfac', kyb: 'approved', name: 'Parent' });
    await insert(childId, childUser, { parent: parentId, mode: 'payfac', name: 'Child' });
    await insert(grandId, grandUser, { parent: childId, mode: 'payfac', name: 'Grand' });
    for (const area of ['merchant.profile', 'submerchant']) {
      await sql`
        INSERT INTO pay.merchant_permission_events
          (grantee_merchant_id, subject_merchant_id, area, action, reason, actor_id, actor_merchant_id, actor_scope)
        VALUES (
          ${childId}, ${grandId}, ${area}, 'grant',
          'default grant at onboarding — visibility only, no value-moving area',
          ${parentUser}, ${parentId}, 'pay:write'
        )`;
    }
    const member = async (merchantId: string, userId: string, role: string, status: string) => {
      await sql`
        INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at, removed_at)
        VALUES (
          ${merchantId}, ${userId}, ${role}, ${status}, ${owner},
          CASE WHEN ${status} = 'active' THEN now() ELSE NULL END,
          CASE WHEN ${status} = 'removed' THEN now() ELSE NULL END
        )`;
    };
    await member(merchantA, adminA, 'admin', 'active');
    await member(merchantB, admin, 'admin', 'active');
    await member(merchantA, finance, 'finance', 'active');
    await member(merchantA, viewer, 'viewer', 'active');
    await member(merchantA, developer, 'developer', 'active');
    await member(merchantA, invited, 'viewer', 'invited');
    await member(merchantA, removed, 'viewer', 'removed');
    await member(merchantA, owner, 'viewer', 'invited');
    await sql`
      INSERT INTO pay.merchant_payout_destinations (merchant_id, rail_id, kind, ref, verified, verified_at)
      VALUES (${merchantA}, 'crypto-native', 'crypto', ${destRef}, true, now()),
             (${grandId}, 'crypto-native', 'crypto', ${GRAND_DEST}, true, now())`;
    await sql`
      UPDATE pay.merchants SET
        legal_name = 'Alpha Ltd', display_name = 'Alpha',
        address_line1 = '1 Market', address_city = 'Berlin', address_postal_code = '10115', address_country = 'DE'
      WHERE id = ${merchantA}`;
    await sql`
      INSERT INTO pay.metrics_merchant_day (merchant_id, day, asset_code, captured, captured_count, settle_gross, settle_fees, settle_net)
      VALUES
        (${merchantA}, '2026-10-05', 'USDT', 1, 1, 10, 1, 9),
        (${merchantA}, '2026-10-06', 'USDT', 2, 1, 0, 0, 0),
        (${merchantA}, '2026-10-05', 'USDC', 4, 1, 4, 1, 3),
        (${merchantA}, '2026-10-12', 'USDT', 8, 1, 0, 0, 0),
        (${childId}, ${CHILD_DAY_IN}, 'USDT', 5, 1, 0, 0, 0),
        (${childId}, ${CHILD_DAY_IN}, 'USDC', 6, 1, 0, 0, 0),
        (${childId}, ${CHILD_DAY_OUT}, 'USDT', 9, 1, 0, 0, 0)`;
    const payId = (
      await sql<Array<{ id: string }>>`
        INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
        VALUES (${childId}, 3, 'USDT', 'card', 'card-sandbox', ${'rail-' + id()}, 'captured'::pay.payment_status)
        RETURNING id`
    )[0]!.id;
    await sql`
      INSERT INTO pay.payment_events (payment_id, event, payload, ts)
      VALUES (${payId}, 'created', ${sql.json({ amount: '3', customerRef: 'cust-child' })}, '2026-10-05T12:00:00Z')`;
    const seedCustomer = async (merchantId: string, ref: string, asset: string, amount: string, at: string) => {
      const payment = (
        await sql<Array<{ id: string }>>`
          INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
          VALUES (${merchantId}, ${amount}, ${asset}, 'card', 'card-sandbox', ${'rail-' + id()}, 'captured'::pay.payment_status)
          RETURNING id`
      )[0]!.id;
      await sql`
        INSERT INTO pay.payment_events (payment_id, event, payload, ts) VALUES
          (${payment}, 'created', ${sql.json({ amount, customerRef: ref })}, ${at}),
          (${payment}, 'captured', ${sql.json({ amount })}, ${at})`;
    };
    await seedCustomer(merchantA, 'cust-a', 'USDT', '1', '2026-10-05T12:00:00Z');
    await seedCustomer(merchantA, 'cust-a', 'USDT', '2', '2026-10-06T12:00:00Z');
    await seedCustomer(merchantA, 'cust-a', 'USDC', '4', '2026-10-05T12:00:00Z');
    await seedCustomer(merchantB, 'cust-b', 'USDT', '9', '2026-10-05T12:00:00Z');
  }, 180_000);

  afterAll(async () => {
    await db?.drop();
    await stop?.();
  });

  const portalDeps = (withTrees: boolean) => ({
    sql,
    pay: payLookup(sql),
    trees: withTrees ? new SubMerchantService(sql) : null,
    team: teamReadFromSql(sql),
    approvals: stubApprovalConsumer('approver-founder'),
  });
  const as = (userId: string, over: Partial<Principal> = {}) =>
    createMerchantPortalRouter(portalDeps(false)).createCaller(ctxOf(principalOf(userId, over)));
  const asTree = (userId: string) => createMerchantPortalRouter(portalDeps(true)).createCaller(ctxOf(principalOf(userId)));
  const compliance = () =>
    createMerchantPortalRouter(portalDeps(false)).createCaller(ctxOf(principalOf(complianceUser, { scopes: ['admin:compliance'] })));
  const ops = (userId: string) =>
    createMerchantOpsRouter({
      sql,
      founderAuthority: createFounderAuthority({
        identityUrl: 'https://identity.invalid',
        serviceSecret: 's'.repeat(32),
        fetcher: vi.fn(async () => {
          throw new Error('founder lookup is not part of a merchant series read');
        }),
      }),
      exportKick: () => undefined,
    }).createCaller(ctxOf(principalOf(userId)));
  const trees = (userId: string) =>
    createSubMerchantRouter(new SubMerchantService(sql), payLookup(sql), sql).createCaller(ctxOf(principalOf(userId)));

  const kybOf = async (merchantId: string) => {
    const rows = await sql<Array<{ kyb_status: string }>>`
      SELECT kyb_status::text AS kyb_status FROM pay.merchants WHERE id = ${merchantId}`;
    return rows[0]?.kyb_status;
  };
  const seedMerchant = async (merchantId: string, userId: string, kyb: 'none' | 'pending' | 'approved' | 'rejected') => {
    await sql`
      INSERT INTO pay.merchants (id, user_id, mode, status, kyb_status)
      VALUES (
        ${merchantId}, ${userId}, 'gateway'::pay.merchant_mode, 'active'::pay.merchant_status, ${kyb}::pay.kyb_status
      )`;
  };

  it('J-merchant-02 #5: onboarding counts a verified or held destination as present, never an unverified one', async () => {
    const present = async () => {
      const progress = await as(viewer).merchant.onboarding.progress({ merchantId: merchantA });
      return { present: progress.destination.present, missing: progress.blocking.includes('destination_missing') };
    };
    try {
      await sql`UPDATE pay.merchant_payout_destinations SET verified = false, verified_at = NULL WHERE merchant_id = ${merchantA}`;
      expect(await present()).toEqual({ present: false, missing: true });
      // Held: stored fail closed (verified = false) with its hold end; verified all the same, so it counts.
      await sql`
        UPDATE pay.merchant_payout_destinations
           SET verified_at = now(), activates_at = now() + interval '1 hour'
         WHERE merchant_id = ${merchantA}`;
      expect(await present()).toEqual({ present: true, missing: false });
    } finally {
      await sql`
        UPDATE pay.merchant_payout_destinations
           SET verified = true, verified_at = now(), activates_at = NULL
         WHERE merchant_id = ${merchantA}`;
    }
    expect(await present()).toEqual({ present: true, missing: false });
  });

  it('summarizes a PayFac child under the parent and withholds areas the node does not hold', async () => {
    const summary = await trees(parentUser).submerchant.summary({ merchantId: childId, recentPaymentsLimit: 5, grantsLimit: 10 });
    expect(summary.displayName).toBe('Child');
    expect(summary.volume?.items.map((item) => item.volume).sort()).toEqual(['5', '6']);
    expect(summary.recentPayments?.items.map((item) => item.amount)).toContain('3');
    expect(JSON.stringify(summary.recentPayments)).not.toContain('rail-');
    expect(summary.grants?.items).toEqual([]);
    const mid = await trees(childUser).submerchant.summary({ merchantId: grandId, recentPaymentsLimit: 5, grantsLimit: 10 });
    expect(mid.volume).toBeNull();
    expect(mid.recentPayments).toBeNull();
    expect(mid.grants).toBeNull();
    const ghost = id();
    const foreign = await refusal(() => trees(owner).submerchant.summary({ merchantId: childId, recentPaymentsLimit: 5, grantsLimit: 10 }));
    const missing = await refusal(() => trees(owner).submerchant.summary({ merchantId: ghost, recentPaymentsLimit: 5, grantsLimit: 10 }));
    expect(norm(foreign.message)).toBe(norm(missing.message));
    expect(foreign.code).toBe(missing.code);
  });
});
