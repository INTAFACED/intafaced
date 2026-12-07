/**
 * The affiliate legs of a P2P release, in order, against Postgres: the seller confirms the fiat, `settle` posts
 * `escrowRelease` to the ledger, and only then is the fee accrued and paid out, each once, keyed by the trade. A
 * refund pays no affiliate. The HTTP clients the entrypoint hands the service are proved in `index-boot.test.ts`.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AffiliateAccruePort, AffiliateP2pFeeLeg } from './affiliate-accrue.js';
import type { AffiliatePayoutPort } from './affiliate-payout.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const TRADE_ID = '55555555-5555-4555-8555-555555555555';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_affiliate_test')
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
  db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
}, 120_000);

afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);

describe('a P2P release pays the affiliate legs after the ledger post', () => {
  let order: string[];
  let accrued: AffiliateP2pFeeLeg[];
  let paid: string[];
  let failAccrueAttempts: number;
  let ledger: MemoryLedger;
  let p2p: P2pService;

  beforeEach(async () => {
    const sql = db!.sql;
    await db!.truncateAll();
    order = [];
    accrued = [];
    paid = [];
    failAccrueAttempts = 0;
    ledger = new MemoryLedger();
    const post = ledger.post.bind(ledger);
    ledger.post = async (recipe) => {
      order.push(`ledger:${recipe.idempotencyKey}`);
      return post(recipe);
    };
    const accrue: AffiliateAccruePort = {
      async accrueP2pFee(leg) {
        if (failAccrueAttempts > 0) {
          failAccrueAttempts -= 1;
          order.push(`accrue-fail:${leg.feeEventId}`);
          throw new Error('identity restarting (503)');
        }
        order.push(`accrue:${leg.feeEventId}`);
        accrued.push(leg);
      },
    };
    const payout: AffiliatePayoutPort = {
      async payoutP2pFee(feeEventId) {
        order.push(`payout:${feeEventId}`);
        paid.push(feeEventId);
      },
    };
    const instruments = new InstrumentService(sql);
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Bank transfer (test fixture)',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    await instruments.createInstrument({
      ownerId: SELLER,
      methodId: 'sepa',
      country: 'DE',
      fiatCurrency: 'USD',
      label: 'USD destination',
      details: { account_reference: `ref-${SELLER}` },
      instrumentId: '66666666-6666-4666-8666-666666666666',
    });
    await ledger.post(recipes.deposit({ userId: SELLER, assetId: 'USDT', amount: amt('1000'), rail: 'test', railRef: 'affiliate-fund' }));
    p2p = new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 100,
      referencePrices: { price: async () => null },
      affiliateAccrue: accrue,
      affiliatePayout: payout,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    const offer = await p2p.createOffer({
      makerId: SELLER,
      side: 'sell',
      asset: 'USDT',
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: amt('1'),
      minAmt: amt('10'),
      maxAmt: amt('500'),
      totalAmt: amt('500'),
      methods: ['sepa'],
    });
    await p2p.takeOffer({ offerId: offer.id, takerId: BUYER, amount: amt('100'), method: 'sepa', tradeId: TRADE_ID });
    order.length = 0;
  }, 60_000);

  it('posts escrowRelease, then accrues the fee, then pays it out, once each', async () => {
    await p2p.markFiatSent(TRADE_ID, BUYER);
    await p2p.confirmFiatReceived(TRADE_ID, SELLER);
    const feeEventId = `p2p.release:${TRADE_ID}`;
    expect(order).toEqual([`ledger:p2p.escrow.release:${TRADE_ID}`, `accrue:${feeEventId}`, `payout:${feeEventId}`]);
    expect(accrued).toEqual([{ userId: SELLER, feeAmount: amt('1'), feeAsset: 'USDT', feeEventId }]);
    expect(paid).toEqual([feeEventId]);
    // A settled trade is not settled again, so nothing is accrued or paid twice.
    await p2p.settle(TRADE_ID);
    expect(paid).toEqual([feeEventId]);
  });

  it('pays no affiliate leg when the escrow is refunded', async () => {
    await p2p.cancelTrade(TRADE_ID, BUYER);
    expect(order.some((step) => step.startsWith('ledger:'))).toBe(true);
    expect(accrued).toEqual([]);
    expect(paid).toEqual([]);
  });

  it('holds a failed accrual as a durable owed row without unwinding the release, and accrues it later exactly once', async () => {
    failAccrueAttempts = 1;
    await p2p.markFiatSent(TRADE_ID, BUYER);
    await p2p.confirmFiatReceived(TRADE_ID, SELLER);

    const feeEventId = `p2p.release:${TRADE_ID}`;
    const settledTrade = await p2p.getTrade(TRADE_ID);
    expect(settledTrade.status).toBe('released');
    expect(settledTrade.settledAt).not.toBeNull();
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(accrued).toEqual([]);
    expect(paid).toEqual([]);

    // Identity is back up: recovery sweeps deliver the owed accrual, once, then payout.
    await p2p.sweepSettlements(100);
    const sweepAccruals = Reflect.get(p2p, 'sweepAffiliateAccruals') as
      ((limit?: number) => Promise<{ accrued: number; handed: string[]; failures: unknown[] }>) | undefined;
    if (typeof sweepAccruals === 'function') {
      const first = await sweepAccruals.call(p2p, 100);
      expect(first).toEqual({ accrued: 1, handed: [feeEventId], failures: [] });
      const second = await sweepAccruals.call(p2p, 100);
      expect(second).toEqual({ accrued: 0, handed: [], failures: [] });
    }

    expect(accrued).toEqual([{ userId: SELLER, feeAmount: amt('1'), feeAsset: 'USDT', feeEventId }]);
    expect(paid).toEqual([feeEventId]);
    expect(order).toEqual([
      `ledger:p2p.escrow.release:${TRADE_ID}`,
      `accrue-fail:${feeEventId}`,
      `accrue:${feeEventId}`,
      `payout:${feeEventId}`,
    ]);

    const rows = await db!.sql<Array<{ fee_event_id: string; accrued_at: Date | null; attempts: number; last_error: string | null }>>`
      SELECT fee_event_id, accrued_at, attempts, last_error
        FROM p2p.affiliate_accruals
       WHERE fee_event_id = ${feeEventId}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.accrued_at).not.toBeNull();
    expect(rows[0]!.attempts).toBe(2);
    expect(rows[0]!.last_error).toBeNull();
  });

  it('keeps the owed row when retry also fails, then accrues once after identity recovers', async () => {
    const sweepAccruals = Reflect.get(p2p, 'sweepAffiliateAccruals') as
      ((limit?: number) => Promise<{ accrued: number; handed: string[]; failures: Array<{ tradeId: string; error: string }> }>) | undefined;
    expect(typeof sweepAccruals).toBe('function');

    failAccrueAttempts = 2;
    await p2p.markFiatSent(TRADE_ID, BUYER);
    await p2p.confirmFiatReceived(TRADE_ID, SELLER);

    const feeEventId = `p2p.release:${TRADE_ID}`;
    expect((await p2p.getTrade(TRADE_ID)).settledAt).not.toBeNull();

    const failedSweep = await sweepAccruals!.call(p2p, 100);
    expect(failedSweep.accrued).toBe(0);
    expect(failedSweep.handed).toEqual([]);
    expect(failedSweep.failures).toHaveLength(1);
    expect(failedSweep.failures[0]!.error).toContain('identity restarting (503)');

    const owedBeforeRecovery = await db!.sql<
      Array<{ accrued_at: Date | null; attempts: number; last_error: string | null }>
    >`SELECT accrued_at, attempts, last_error FROM p2p.affiliate_accruals WHERE fee_event_id = ${feeEventId}`;
    expect(owedBeforeRecovery).toHaveLength(1);
    expect(owedBeforeRecovery[0]!.accrued_at).toBeNull();
    expect(owedBeforeRecovery[0]!.attempts).toBe(2);
    expect(owedBeforeRecovery[0]!.last_error).toContain('identity restarting (503)');

    const recoveredSweep = await sweepAccruals!.call(p2p, 100);
    expect(recoveredSweep).toEqual({ accrued: 1, handed: [feeEventId], failures: [] });
    expect(accrued).toEqual([{ userId: SELLER, feeAmount: amt('1'), feeAsset: 'USDT', feeEventId }]);
    expect(paid).toEqual([feeEventId]);

    // Subsequent sweeps are no-ops.
    expect(await sweepAccruals!.call(p2p, 100)).toEqual({ accrued: 0, handed: [], failures: [] });
    expect(accrued).toHaveLength(1);
    expect(paid).toHaveLength(1);
  });
});
