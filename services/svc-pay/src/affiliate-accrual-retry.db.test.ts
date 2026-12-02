/**
 * Durable affiliate commission accrual for pay settlements (#12414):
 * when svc-identity is down / 5xx / times out right after a settlement posts, the settlement stays posted
 * (never unwound) and the owed accrual is held durably in Postgres for the retry sweep to accrue exactly once.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { formatAmount, houseFees, MemoryLedger, merchantProceeds, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AffiliatePayFeeLeg } from './affiliate-accrue.js';
import { payLedgerOver } from './ledger-client.js';
import { memoryPayoutDestinations } from './merchant-payout-destination.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { PayService } from './payment-service.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from './routing/decide.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const SECRET = 'svc-pay-affiliate-retry-test-secret-32-chars';
const TEST_CHECKOUT_PROFILES = REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
  p.railId === 'card-sandbox' ? { ...p, successRate: '0.88' } : p.railId === 'crypto-native' ? { ...p, successRate: '0.90' } : p,
);

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_pay_affiliate_retry_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  const admin = await openAdmin();
  stop = admin.stop;
  db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
}, 120_000);

afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);

describe('pay settlement durable affiliate accrual and retry', () => {
  let ledger: MemoryLedger;
  let rails: RailRegistry;
  let order: string[];
  let accrued: AffiliatePayFeeLeg[];
  let paid: string[];
  let failAccrueAttempts: number;
  let pay: PayService;

  const proceedsOf = async (merchantId: string) => formatAmount((await ledger.balance(merchantProceeds(merchantId, 'USDT'))).amount);
  const feesOf = async () => formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount);

  beforeEach(async () => {
    await truncatePayForTest(
      db!.sql,
      'pay',
      'TRUNCATE pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles, pay.merchants RESTART IDENTITY CASCADE',
    );
    ledger = new MemoryLedger();
    rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 })]);
    order = [];
    accrued = [];
    paid = [];
    failAccrueAttempts = 0;

    pay = new PayService(db!.sql, payLedgerOver(ledger), rails, {
      checkoutRiskBand: 'low',
      payoutDestinations: memoryPayoutDestinations(),
      routingProfiles: TEST_CHECKOUT_PROFILES,
      affiliateAccrue: {
        accruePayFee: async (leg) => {
          if (failAccrueAttempts > 0) {
            failAccrueAttempts -= 1;
            order.push(`accrue-fail:${leg.feeEventId}`);
            throw new Error('identity restarting (503)');
          }
          order.push(`accrue:${leg.feeEventId}`);
          accrued.push(leg);
        },
      },
      affiliatePayout: {
        payoutPayFee: async (feeEventId) => {
          order.push(`payout:${feeEventId}`);
          paid.push(feeEventId);
        },
      },
    });
  }, 60_000);

  async function settleOneCardPayment(feeBps: number, windowLabel: string) {
    const m = await pay.createMerchant({ userId: MERCHANT_USER, mode: 'gateway', pricing: { feeBps } });
    const payment = await pay.createPayment({
      merchantId: m.id,
      amount: amt('100'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await pay.authorize(payment.id);
    await pay.capture(payment.id);
    const settlement = await pay.settleWindow({
      merchantId: m.id,
      window: windowLabel,
      assetId: 'USDT',
      from: new Date(Date.now() - 24 * 3600_000),
      to: new Date(Date.now() + 24 * 3600_000),
    });
    return { merchant: m, settlement };
  }

  it('holds a failed accrual as a durable owed row without unwinding settlement, and accrues it later exactly once', async () => {
    failAccrueAttempts = 1;
    const { merchant, settlement } = await settleOneCardPayment(250, '2026-12-02');
    const feeEventId = `pay.settle:${settlement.id}`;

    // Settlement stays posted and balanced even though identity failed.
    expect(settlement.status).toBe('posted');
    expect(await proceedsOf(merchant.id)).toBe('97.5');
    expect(await feesOf()).toBe('2.5');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(accrued).toEqual([]);
    expect(paid).toEqual([]);

    // Identity is back up: retry sweep accrues it once and then pays out.
    const sweepAccruals = Reflect.get(pay, 'sweepAffiliateAccruals') as
      ((limit?: number) => Promise<{ accrued: number; handed: string[]; failures: unknown[] }>) | undefined;
    if (typeof sweepAccruals === 'function') {
      const first = await sweepAccruals.call(pay, 100);
      expect(first).toEqual({ accrued: 1, handed: [feeEventId], failures: [] });
      const second = await sweepAccruals.call(pay, 100);
      expect(second).toEqual({ accrued: 0, handed: [], failures: [] });
    }

    expect(accrued).toEqual([{ userId: MERCHANT_USER, feeAmount: amt('2.5'), feeAsset: 'USDT', feeEventId }]);
    expect(paid).toEqual([feeEventId]);
    expect(order).toEqual([`accrue-fail:${feeEventId}`, `accrue:${feeEventId}`, `payout:${feeEventId}`]);

    const rows = await db!.sql<Array<{ fee_event_id: string; accrued_at: Date | null; attempts: number; last_error: string | null }>>`
      SELECT fee_event_id, accrued_at, attempts, last_error
        FROM pay.affiliate_accruals
       WHERE fee_event_id = ${feeEventId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.accrued_at).not.toBeNull();
    expect(rows[0]!.attempts).toBe(2);
    expect(rows[0]!.last_error).toBeNull();
  });

  it('keeps the owed row when retry also fails, then accrues once after identity recovers', async () => {
    const sweepAccruals = Reflect.get(pay, 'sweepAffiliateAccruals') as
      | ((
          limit?: number,
        ) => Promise<{ accrued: number; handed: string[]; failures: Array<{ settlementId: string; feeEventId: string; error: string }> }>)
      | undefined;
    expect(typeof sweepAccruals).toBe('function');

    failAccrueAttempts = 2;
    const { settlement } = await settleOneCardPayment(250, '2026-12-03');
    const feeEventId = `pay.settle:${settlement.id}`;
    expect(settlement.status).toBe('posted');

    const failedSweep = await sweepAccruals!.call(pay, 100);
    expect(failedSweep.accrued).toBe(0);
    expect(failedSweep.handed).toEqual([]);
    expect(failedSweep.failures).toHaveLength(1);
    expect(failedSweep.failures[0]!.error).toContain('identity restarting (503)');

    const owedBeforeRecovery = await db!.sql<
      Array<{ accrued_at: Date | null; attempts: number; last_error: string | null }>
    >`SELECT accrued_at, attempts, last_error FROM pay.affiliate_accruals WHERE fee_event_id = ${feeEventId}`;
    expect(owedBeforeRecovery).toHaveLength(1);
    expect(owedBeforeRecovery[0]!.accrued_at).toBeNull();
    expect(owedBeforeRecovery[0]!.attempts).toBe(2);
    expect(owedBeforeRecovery[0]!.last_error).toContain('identity restarting (503)');

    const recoveredSweep = await sweepAccruals!.call(pay, 100);
    expect(recoveredSweep).toEqual({ accrued: 1, handed: [feeEventId], failures: [] });
    expect(accrued).toEqual([{ userId: MERCHANT_USER, feeAmount: amt('2.5'), feeAsset: 'USDT', feeEventId }]);
    expect(paid).toEqual([feeEventId]);
    expect(await sweepAccruals!.call(pay, 100)).toEqual({ accrued: 0, handed: [], failures: [] });
  });

  it('writes no owed row and accrues nothing when the settlement fee is zero', async () => {
    const sweepAccruals = Reflect.get(pay, 'sweepAffiliateAccruals') as
      ((limit?: number) => Promise<{ accrued: number; handed: string[]; failures: unknown[] }>) | undefined;
    expect(typeof sweepAccruals).toBe('function');

    const { settlement } = await settleOneCardPayment(0, '2026-12-04');
    expect(settlement.status).toBe('posted');
    expect(accrued).toEqual([]);
    expect(paid).toEqual([]);

    const rows = await db!.sql`SELECT fee_event_id FROM pay.affiliate_accruals`;
    expect(rows).toHaveLength(0);
    expect(await sweepAccruals!.call(pay, 100)).toEqual({ accrued: 0, handed: [], failures: [] });
  });
});
