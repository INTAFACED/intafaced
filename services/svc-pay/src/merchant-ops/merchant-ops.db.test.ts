import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Principal } from '@intafaced/auth';
import { mergeRouters, type Context } from '@intafaced/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Sql } from 'postgres';
import { createFounderAuthority } from '../founder-authority.js';
import { MemoryDisputeCaseStore } from '../fraud/dispute-case.js';
import { createFounderAdminRouter } from '../namespaces/founder-admin.js';
import { createFounderOpsRouter, createMerchantOpsRouter, type MerchantOpsDeps } from './router.js';
import { ExportService } from './exports.js';

/**
 * W15 merchant operations, against a real Postgres.
 *
 * Isolation rules exercised here (named in the SCREENS-SPEC):
 *   M1  another merchant's id is refused with the SAME answer as an id that does not exist
 *   M2  lists return only the caller's rows
 *   M6  exports contain only the caller's rows
 *   G1-G3  operator notes refuse every principal that is not a live founder
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_merchant_ops_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const id = () => randomUUID();
const identity = { identityUrl: 'https://identity.invalid', serviceSecret: 's'.repeat(32) };

const principalOf = (userId: string, over: Partial<Principal> = {}): Principal => ({
  userId,
  sub: userId,
  sid: id(),
  scopes: ['pay:read', 'pay:write', 'pay:payout'],
  mfa: true,
  tier: 'full',
  expiresAt: new Date(Date.now() + 600_000),
  ...over,
});
const ctxOf = (principal: Principal | null, service: string | null = null): Context => ({
  principal,
  service,
  region: 'DE',
  requestId: id(),
  forwardedPrincipal: principal ? { raw: 'test-principal', signature: 'test-signature', region: 'DE' } : undefined,
});

const entitlementFor = (userId: string, status = 'enabled') =>
  new Response(JSON.stringify({ result: { data: { status, userId, version: '1', changedAt: '2026-10-10T00:00:00Z' } } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('W15 merchant operations (Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: Sql;

  const disputes = new MemoryDisputeCaseStore();
  const userA = id();
  const userB = id();
  const founderUser = id();
  let merchantA = '';
  let merchantB = '';
  const paymentsA: string[] = [];
  const paymentsB: string[] = [];
  const settlementsA: string[] = [];
  const settlementsB: string[] = [];

  /** Builds callers; founder fetcher answers per the founder's entitlement. */
  const founderFetcher = vi.fn<typeof fetch>(async () => entitlementFor(founderUser));
  const founderAuthority = createFounderAuthority({ ...identity, fetcher: founderFetcher });
  const noKick = () => undefined;
  /** The same composition the live mount uses: merchantOps.* merged beside founderAdmin.* with ops mounted inside it. */
  const compose = (deps: MerchantOpsDeps) =>
    mergeRouters(createMerchantOpsRouter(deps), createFounderAdminRouter(deps.founderAuthority, { ops: createFounderOpsRouter(deps) }));
  const build = (over: { rowCeiling?: number } = {}) =>
    compose({ sql, founderAuthority, disputes, exportKick: noKick, exports: { ...over } });
  const as = (userId: string, over: Partial<Principal> = {}, router = build()) => router.createCaller(ctxOf(principalOf(userId, over)));

  async function seedPayment(merchantId: string, customerRef: string | null, amount: string, status = 'captured') {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status)
      VALUES (${merchantId}, ${amount}, 'USDT', 'crypto', 'crypto-native', ${'ref-' + id()}, ${status}::pay.payment_status) RETURNING id`;
    const paymentId = rows[0]!.id;
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentId}, 'created', ${sql.json({ amount, customerRef } as never)})`;
    if (status === 'captured') {
      await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentId}, 'captured', ${sql.json({ amount } as never)})`;
    }
    return paymentId;
  }

  async function seedSettlement(merchantId: string, window: string, gross: string, fees: string, net: string, paidOut = false) {
    const rows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status, payout_method, payout_ref)
      VALUES (${merchantId}, ${window}, 'USDT', ${gross}, ${fees}, ${net}, ${paidOut ? 'paid_out' : 'posted'}::pay.settlement_status,
              ${paidOut ? 'crypto-native' : null}, ${paidOut ? '0xtx-' + window : null})
      RETURNING id`;
    return rows[0]!.id;
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;

    merchantA = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userA}) RETURNING id`)[0]!.id;
    merchantB = (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${userB}) RETURNING id`)[0]!.id;

    paymentsA.push(await seedPayment(merchantA, 'cust-a1', '10'));
    paymentsA.push(await seedPayment(merchantA, 'cust-a1', '5.5'));
    paymentsA.push(await seedPayment(merchantA, 'shared', '2'));
    paymentsA.push(await seedPayment(merchantA, '=HYPERLINK("x")', '1'));
    paymentsB.push(await seedPayment(merchantB, 'cust-b1', '100'));
    paymentsB.push(await seedPayment(merchantB, 'shared', '987654.321'));
    // A refund on A's first payment: totals must net by asset, not by guess.
    await sql`INSERT INTO pay.payment_events (payment_id, event, payload) VALUES (${paymentsA[0]!}, 'refunded', ${sql.json({ amount: '1.25' } as never)})`;

    settlementsA.push(await seedSettlement(merchantA, '2026-10-01', '100', '2', '98', true));
    settlementsA.push(await seedSettlement(merchantA, '2026-10-02', '50', '1', '49'));
    settlementsB.push(await seedSettlement(merchantB, '2026-10-01', '7777.5', '77.5', '7700', true));

    // KYB: A has a merchant submission and an operator decision with an internal-sounding reason.
    await sql`
      INSERT INTO pay.merchant_kyb_events (merchant_id, from_status, to_status, kyb_ref, reason, actor_id, actor_scope)
      VALUES (${merchantA}, 'none', 'pending', 'dossier-a', 'submitted by us', ${userA}, 'pay:write'),
             (${merchantA}, 'pending', 'approved', 'dossier-a', 'INTERNAL: sanctions near-miss reviewed by Dana', ${founderUser}, 'admin:compliance'),
             (${merchantB}, 'none', 'pending', 'dossier-b', 'b submitted', ${userB}, 'pay:write')`;

    // Disputes: two for A, one for B.
    disputes.open({
      disputeId: 'dp-a1',
      paymentId: paymentsA[0]!,
      merchantId: merchantA,
      amount: '10',
      assetId: 'USDT',
      reasonCode: '4853',
    });
    disputes.open({
      disputeId: 'dp-a2',
      paymentId: paymentsA[1]!,
      merchantId: merchantA,
      amount: '5.5',
      assetId: 'USDT',
      reasonCode: '4837',
    });
    disputes.open({
      disputeId: 'dp-b1',
      paymentId: paymentsB[0]!,
      merchantId: merchantB,
      amount: '100',
      assetId: 'USDT',
      reasonCode: '4853',
    });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  // ── M6 ────────────────────────────────────────────────────────────────────
  describe("M6: exports contain only the caller's rows", () => {
    const runner = () => new ExportService(sql, {});

    async function exportCsv(userId: string, kind: 'payments' | 'settlements' | 'payouts', filters = {}) {
      const caller = as(userId);
      const job = (await caller.merchantOps.exports.create({ requestId: id(), kind, filters })) as { jobId: string; status: string };
      expect(job.status).toBe('queued');
      expect(await runner().process(job.jobId)).toBe(true);
      const got = (await caller.merchantOps.exports.get({ jobId: job.jobId })) as { status: string; rowCount: number };
      expect(got.status).toBe('ready');
      const file = (await caller.merchantOps.exports.download({ jobId: job.jobId })) as {
        content: string;
        rowCount: number;
        contentType: string;
      };
      return { job, file, got };
    }

    it('excludes ledger-only settlements from payout CSVs', async () => {
      // Posting writes payout_method = 'ledger' (settlement-status.ts); that is not a payout.
      const unpaid = settlementsA[1]!;
      await sql`UPDATE pay.settlements SET payout_method = 'ledger' WHERE id = ${unpaid}`;
      try {
        const { file } = await exportCsv(userA, 'payouts');
        expect(file.content).toContain(settlementsA[0]!);
        expect(file.content).not.toContain(unpaid);
        expect(file.rowCount).toBe(1);
      } finally {
        await sql`UPDATE pay.settlements SET payout_method = NULL WHERE id = ${unpaid}`;
      }
    });
  });
});
