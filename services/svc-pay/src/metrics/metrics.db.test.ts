import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { PayService } from '../payment-service.js';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { memoryPayoutDestinations } from '../merchant-payout-destination.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { MemoryChain } from '../rails/chain-port.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import { SubMerchantService } from '../submerchants.js';
import { computeFromSource, createMetricsRuntime, MetricsProjector, type MetricsRuntime } from './index.js';
import { payLedgerOver } from '../ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-metrics-test-secret-at-least-32-chars';
const DAY_MS = 86_400_000;

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_metrics_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}




const userOf = () => randomUUID();

describe('svc-pay metrics read model PG-hard', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let rails: RailRegistry;
  let pay: PayService;
  let trees: SubMerchantService;
  let projector: MetricsProjector;
  let metrics: MetricsRuntime;
  let fraudOpen: (merchantId?: string) => number;
  let clock: Date;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.metrics_merchant_day_link, pay.metrics_merchant_day_status, pay.metrics_merchant_day, pay.metrics_dirty,
         pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles,
         pay.merchant_permission_events, pay.merchants RESTART IDENTITY CASCADE`,
    );
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ]);
    pay = new PayService(sql, payLedgerOver(ledger), rails, {
      checkoutRiskBand: 'low',
      payoutDestinations: memoryPayoutDestinations(),
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
        p.railId === 'crypto-native'
          ? { ...p, successRate: '0.90' }
          : p.railId === 'card-sandbox'
            ? { ...p, successRate: '0.88' }
            : { ...p },
      ),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
    trees = new SubMerchantService(sql);
    projector = new MetricsProjector(sql);
    fraudOpen = () => 0;
    clock = new Date();
    metrics = createMetricsRuntime({
      sql,
      pay,
      trees,
      rails,
      openFraudReviews: (m) => fraudOpen(m),
      now: () => clock,
    });
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function merchant(userId = userOf(), feeBps = 250) {
    return pay.createMerchant({ userId, pricing: { feeBps }, status: 'active', kybStatus: 'approved' });
  }
  async function capturedPayment(merchantId: string, amount: string, assetId = 'USDT') {
    const created = await pay.createPayment({
      merchantId,
      amount: amt(amount),
      assetId,
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await pay.authorize(created.id);
    await pay.capture(created.id);
    return created.id;
  }
  async function cryptoCaptured(merchantId: string, amount: string, assetId = 'USDT') {
    const created = await pay.createPayment({ merchantId, amount: amt(amount), assetId, method: 'crypto', railAdapter: 'crypto-native' });
    const address = await chain.acceptanceAddress(created.id, assetId);
    chain.credit({ address, assetId, amount: amt(amount), from: '0xbuyer', confirmations: 12 });
    await pay.authorize(created.id);
    await pay.capture(created.id);
    return created.id;
  }
  const settle = (merchantId: string, window: string, assetId = 'USDT') =>
    pay.settleWindow({ merchantId, window, assetId, from: new Date(Date.now() - DAY_MS), to: new Date(Date.now() + DAY_MS) });

  async function seedRun() {
    const [a, b, c] = await Promise.all([merchant(), merchant(), merchant()]);
    await Promise.all([
      (async () => {
        const a1 = await capturedPayment(a.id, '100');
        await pay.refund(a1, amt('30'));
      })(),
      capturedPayment(a.id, '40.5'),
      cryptoCaptured(a.id, '7.25'),
      (async () => {
        const declined = await pay.createPayment({
          merchantId: a.id,
          amount: amt('5'),
          assetId: 'USDT',
          method: 'card',
          railAdapter: 'card-sandbox',
          instrument: { kind: 'card', token: 'tok_decline' },
        });
        await pay.authorize(declined.id).catch(() => undefined);
      })(),
      capturedPayment(b.id, '1000'),
      capturedPayment(b.id, '12.000000000000000001'),
      cryptoCaptured(c.id, '3', 'BTC'),
      (async () => {
        const link = await pay.createPaymentLink({ merchantId: b.id, label: 'Invoice', amount: amt('9'), currency: 'USDT' });
        await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'ID', method: 'crypto' });
        const [row] = await sql<Array<{ payment_id: string }>>`SELECT payment_id FROM pay.checkout_sessions WHERE merchant_id = ${b.id}`;
        const address = await chain.acceptanceAddress(row!.payment_id, 'USDT');
        chain.credit({ address, assetId: 'USDT', amount: amt('9'), from: '0xbuyer', confirmations: 12 });
        await pay.authorize(row!.payment_id);
        await pay.capture(row!.payment_id);
      })(),
    ]);
    await Promise.all([settle(a.id, 'w1'), settle(b.id, 'w1')]);
    return { a, b, c };
  }

  async function rawPayment(merchantId: string, currency: string, createdAt: Date, status = 'created'): Promise<string> {
    const [row] = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payments (merchant_id, amount, currency, method, rail_adapter, rail_ref, status, created_at)
      VALUES (${merchantId}, 1, ${currency}, 'card', 'card-sandbox', ${randomUUID()}, ${status}::pay.payment_status, ${createdAt})
      RETURNING id`;
    return row!.id;
  }
  const rawEvent = (paymentId: string, event: string, amount: string, ts: Date) =>
    sql`INSERT INTO pay.payment_events (payment_id, event, payload, ts) VALUES (${paymentId}, ${event}, ${sql.json({ amount })}, ${ts})`;
  const rawSettlement = (merchantId: string, asset: string, gross: string, fees: string, status: string, createdAt: Date) =>
    sql`INSERT INTO pay.settlements (merchant_id, "window", asset_id, gross, fees, net, status, created_at, payout_method, payout_ref)
        VALUES (${merchantId}, ${randomUUID()}, ${asset}, ${gross}::numeric, ${fees}::numeric, (${gross}::numeric - ${fees}::numeric),
                ${status}::pay.settlement_status, ${createdAt}, ${status === 'paid_out' ? 'ledger' : null}, ${status === 'paid_out' ? 'ref' : null})`;
  const daysAgo = (n: number, hour = 12) => new Date(Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate() - n, hour));


  describe('rebuild and reconcile', () => {




    it('computeFromSource on no keys is empty, and the rebuild CLI is wired to the same projector', async () => {
      await expect(computeFromSource(sql, [])).resolves.toEqual({ days: [], statuses: [], links: [] });
      const m = await merchant();
      await projector.drain();
      await rawPayment(m.id, 'USDT', new Date());
      const cli = (...args: string[]) =>
        spawnSync(process.execPath, ['--import', 'tsx', join(here, 'rebuild-cli.ts'), ...args], {
          cwd: join(here, '..', '..'),
          env: { ...process.env, DATABASE_URL: db!.url },
          encoding: 'utf8',
          timeout: 60_000,
        });
      const rebuilt = cli('--merchant', m.id);
      expect(rebuilt.stderr).toBe('');
      expect(rebuilt.status).toBe(0);
      expect(rebuilt.stdout).toMatch(/^rebuilt: marked [1-9]\d* merchant-days, processed [1-9]\d*, remaining 0, failed 0$/m);
      expect(rebuilt.stdout).toMatch(/^reconcile: checked [1-9]\d*, pending 0, diffs 0$/m);
      expect((await projector.reconcile({ merchantId: m.id })).pendingKeys).toBe(0);
      const checked = cli('--check', '--merchant', m.id);
      expect(checked.status).toBe(0);
      expect(checked.stdout).not.toMatch(/^rebuilt:/m);
      expect(checked.stdout).toMatch(/^reconcile: checked [1-9]\d*, pending 0, diffs 0$/m);
    }, 120_000);
  });




});
