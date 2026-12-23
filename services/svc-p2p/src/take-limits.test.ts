import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import { type TakeLimits } from './take-limits.js';
import { parseVerificationLimits, type VerificationLimitConfig } from './verification-limits.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';

describe('svc-p2p take limits (P-trade-orders-03, P-disputes-security-15)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;

  const ROOMY = { limit: 100, windowHours: 24 };
  let running!: P2pService;
  const deals = testDeals(() => running);
  const service = (
    takeLimits: (Omit<TakeLimits, 'buyerCancels'> & Partial<Pick<TakeLimits, 'buyerCancels'>>) | undefined,
    verificationLimits?: VerificationLimitConfig,
  ) =>
    (running = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
      ...(takeLimits ? { takeLimits: { buyerCancels: ROOMY, ...takeLimits } } : {}),
      ...(verificationLimits ? { verificationLimits } : {}),
    }));

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    instruments = new InstrumentService(sql);
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Test rail',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    await instruments.createInstrument({
      ownerId: MAKER,
      methodId: 'sepa',
      country: 'DE',
      fiatCurrency: 'EUR',
      label: 'sepa',
      details: { account_reference: 'ref-maker' },
      instrumentId: crypto.randomUUID(),
    });
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const sellOffer = (p2p: P2pService, totalAmt = '500') =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('50'),
      totalAmt: parseAmount(totalAmt),
      methods: ['sepa'],
      terms: 'TEST terms',
    });

  const take = (_p2p: P2pService, offerId: string, amount = '20', tradeId: string = crypto.randomUUID()) =>
    deals.take({ tradeId, offerId, takerId: TAKER, amount: parseAmount(amount), method: 'sepa', tier: 'basic' });

  it("refuses an order above the buyer's per-order maximum, taken or advertised, and accepts one at the maximum", async () => {
    // At a price of 0.92, 20 USDT costs exactly 18.4 EUR.
    const row = { orderMin: '0.5', orderMax: '18.4', dailyMax: '1000', lifetimeMax: '1000' };
    const limits = parseVerificationLimits({ currency: 'EUR', tiers: { none: row, basic: row, full: row, institutional: row } });
    const p2p = service(undefined, limits);
    const ad = await sellOffer(p2p);
    await expect(take(p2p, ad.id, '20.1')).rejects.toMatchObject({ code: 'p2p.verification_order_max' });
    expect(await p2p.getOffer(ad.id)).toMatchObject({ remainingAmt: parseAmount('500') });
    expect(await take(p2p, ad.id, '20')).toMatchObject({ buyerId: TAKER });

    const buyAd = (maxAmt: string) =>
      p2p.createOffer({
        makerId: TAKER,
        makerTier: 'basic',
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: parseAmount('0.92'),
        minAmt: parseAmount('10'),
        maxAmt: parseAmount(maxAmt),
        totalAmt: parseAmount('50'),
        methods: ['sepa'],
        terms: 'TEST terms',
      });
    await expect(buyAd('20.1')).rejects.toMatchObject({ code: 'p2p.verification_order_max' });
    expect(await buyAd('20')).toMatchObject({ side: 'buy', status: 'active' });
  });
});
