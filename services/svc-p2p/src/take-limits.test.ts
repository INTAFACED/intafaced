import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { parsePairLimits, type TakeLimits } from './take-limits.js';
import { parseVerificationLimits, type VerificationLimitConfig } from './verification-limits.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';
const PAIRS = parsePairLimits('{"USDT/EUR":{"min":"9.5","max":"40"}}');

describe('svc-p2p take limits (P-trade-orders-03, P-disputes-security-15)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger!: MemoryLedger;
  let instruments!: InstrumentService;

  const ROOMY = { limit: 100, windowHours: 24 };
  const service = (
    takeLimits: (Omit<TakeLimits, 'buyerCancels'> & Partial<Pick<TakeLimits, 'buyerCancels'>>) | undefined,
    verificationLimits?: VerificationLimitConfig,
    sellBalanceAtPost = false,
  ) =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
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
      sellBalanceAtPost,
    });

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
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
    await ledger.post(
      recipes.deposit({ userId: MAKER, assetId: ASSET, amount: parseAmount('500'), rail: 'test', railRef: `${MAKER}:fund` }),
    );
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

  const take = (p2p: P2pService, offerId: string, amount = '20', tradeId: string = crypto.randomUUID()) =>
    p2p.takeOffer({ tradeId, offerId, takerId: TAKER, amount: parseAmount(amount), method: 'sepa', tier: 'basic' });

  const rewrite = async (tradeId: string, set: { hoursAgo?: number; reason?: string }) => {
    await sql.begin(async (tx) => {
      await tx`ALTER TABLE p2p.p2p_trades DISABLE TRIGGER p2p_trades_original_terms_frozen_trg`;
      if (set.hoursAgo !== undefined) {
        await tx`UPDATE p2p.p2p_trades SET resolved_at = now() - make_interval(hours => ${set.hoursAgo}) WHERE id = ${tradeId}`;
      }
      if (set.reason !== undefined) await tx`UPDATE p2p.p2p_trades SET resolution_reason = ${set.reason} WHERE id = ${tradeId}`;
      await tx`ALTER TABLE p2p.p2p_trades ENABLE TRIGGER p2p_trades_original_terms_frozen_trg`;
    });
  };

  it('counts every cancellation in the window even above the threshold', async () => {
    const p2p = service({ activeOrderCap: 5, pairLimits: PAIRS, buyerCancels: { limit: 2, windowHours: 24 } });
    const ad = await sellOffer(p2p);
    const first = await take(p2p, ad.id);
    const second = await take(p2p, ad.id);
    const third = await take(p2p, ad.id);

    for (const trade of [first, second, third]) await p2p.cancelTrade(trade.id, TAKER, 'TEST');
    await rewrite(first.id, { hoursAgo: 3 });
    await rewrite(second.id, { hoursAgo: 2 });
    await rewrite(third.id, { hoursAgo: 1 });

    const until = async (id: string) =>
      (await sql<{ until: Date }[]>`SELECT resolved_at + interval '24 hours' AS until FROM p2p.p2p_trades WHERE id = ${id}`)[0]!.until;
    expect(await p2p.buyerCancelCount(TAKER)).toMatchObject({
      used: 3,
      cap: 2,
      nextDropAt: await until(first.id),
      restrictedUntil: await until(second.id),
    });
  });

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

  it('refuses a sell ad for more than the seller has free, posted or raised, and takes one for exactly that', async () => {
    const p2p = service(undefined, undefined, true);
    const short = { code: 'p2p.insufficient_balance', limit: { available: '500', shortBy: '0.5' } };
    await expect(sellOffer(p2p, '500.5')).rejects.toMatchObject(short);
    expect(await sql`SELECT id FROM p2p.offers`).toHaveLength(0);

    const ad = await sellOffer(p2p, '500');
    const raise = p2p.updateOffer({ offerId: ad.id, makerId: MAKER, idempotencyKey: 'raise', totalAmt: parseAmount('500.5') });
    await expect(raise).rejects.toMatchObject(short);
    expect(await p2p.getOffer(ad.id)).toMatchObject({ status: 'active', remainingAmt: parseAmount('500') });
  });
});
