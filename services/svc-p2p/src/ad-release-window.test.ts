import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pError, P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import { parsePairLimits, type BuyerCancelLimit } from './take-limits.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USDT';
const PAIRS = parsePairLimits('{"USDT/EUR":{"min":"9.5","max":"40"}}');
const RELEASE_SECONDS = 1800;

async function refusal(p: Promise<unknown>): Promise<P2pError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(P2pError);
  return err as P2pError;
}

describe('svc-p2p ad release window and cancel count (J-p2p-06 #1 #5)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;

  let running!: P2pService;
  const deals = testDeals(() => running);
  const service = (buyerCancels: BuyerCancelLimit = { limit: 100, windowHours: 24 }) =>
    (running = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: RELEASE_SECONDS,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
      takeLimits: { activeOrderCap: 20, pairLimits: PAIRS, buyerCancels },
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

  const sellOffer = (p2p: P2pService, releaseWindowSeconds?: number) =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('20'),
      totalAmt: parseAmount('200'),
      methods: ['sepa'],
      terms: 'TEST terms',
      ...(releaseWindowSeconds === undefined ? {} : { releaseWindowSeconds }),
    });

  const take = (_p2p: P2pService, offerId: string) =>
    deals.take({ tradeId: crypto.randomUUID(), offerId, takerId: TAKER, amount: parseAmount('20'), method: 'sepa', tier: 'basic' });

  const cancelledByBuyer = async (tradeId: string) => {
    await deals.refunded(tradeId);
    await sql.begin(async (tx) => {
      await tx`ALTER TABLE p2p.p2p_trades DISABLE TRIGGER p2p_trades_original_terms_frozen_trg`;
      await tx`UPDATE p2p.p2p_trades SET resolution_reason = 'buyer.cancelled' WHERE id = ${tradeId}`;
      await tx`ALTER TABLE p2p.p2p_trades ENABLE TRIGGER p2p_trades_original_terms_frozen_trg`;
    });
  };

  it('an ad window outside 60 s and the published release clock refuses and posts no ad', async () => {
    const p2p = service();
    for (const seconds of [59, RELEASE_SECONDS + 1, 90.5]) {
      const refused = await refusal(sellOffer(p2p, seconds));
      expect(refused.code).toBe('p2p.release_window_out_of_bounds');
    }
    const buyAd = await refusal(
      p2p.createOffer({
        makerId: TAKER,
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: parseAmount('0.92'),
        minAmt: parseAmount('10'),
        maxAmt: parseAmount('20'),
        totalAmt: parseAmount('200'),
        methods: ['sepa'],
        terms: 'TEST terms',
        makerTier: 'basic',
        releaseWindowSeconds: 60,
      }),
    );
    expect(buyAd.code).toBe('p2p.release_window_out_of_bounds');
    expect(await sql`SELECT id FROM p2p.offers`).toHaveLength(0);
    expect((await sellOffer(p2p, 60)).releaseWindowSeconds).toBe(60);
    expect((await sellOffer(p2p)).releaseWindowSeconds).toBeNull();
  });

  it('the window is copied onto the order at take, written once, and sets the paid order’s release clock', async () => {
    const p2p = service();
    const short = await sellOffer(p2p, 60);
    const plain = await sellOffer(p2p);
    const fast = await take(p2p, short.id);
    const slow = await take(p2p, plain.id);
    expect(fast.releaseWindowSeconds).toBe(60);
    expect(slow.releaseWindowSeconds).toBeNull();

    const paidFast = await deals.paid(fast.id);
    const paidSlow = await deals.paid(slow.id);
    expect(paidFast.deadlineAt!.getTime() - paidFast.fiatSentAt!.getTime()).toBe(60_000);
    expect(paidSlow.deadlineAt!.getTime() - paidSlow.fiatSentAt!.getTime()).toBe(RELEASE_SECONDS * 1000);

    const longAd = await sellOffer(p2p, 1500);
    const longOrder = await take(p2p, longAd.id);
    running = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      deadlines: { escrowSeconds: 120, paymentSeconds: 900, releaseSeconds: 600, disputeSeconds: 604_800, escalationRecheckSeconds: 3_600 },
      takeLimits: { activeOrderCap: 20, pairLimits: PAIRS, buyerCancels: { limit: 100, windowHours: 24 } },
    });
    const paidLong = await deals.paid(longOrder.id);
    expect(paidLong.deadlineAt!.getTime() - paidLong.fiatSentAt!.getTime()).toBe(600_000);

    await expect(sql`UPDATE p2p.p2p_trades SET release_window_seconds = 600 WHERE id = ${fast.id}`).rejects.toThrow(/written once/);
  });

  it('the buyer reads how many cancels count now, out of how many, and when the earliest stops counting', async () => {
    await expect(service({ limit: null, windowHours: null }).buyerCancelCount(TAKER)).rejects.toMatchObject({ code: 'p2p.config_unset' });
    const p2p = service({ limit: 2, windowHours: 24 });
    const offer = await sellOffer(p2p);
    expect(await p2p.buyerCancelCount(TAKER)).toEqual({ used: 0, cap: 2, windowHours: 24, nextDropAt: null, restrictedUntil: null });

    await deals.refunded((await take(p2p, offer.id)).id);
    expect((await p2p.buyerCancelCount(TAKER)).used).toBe(0);
    const first = await take(p2p, offer.id);
    await cancelledByBuyer(first.id);
    const [row] = await sql<
      Array<{ until: Date }>
    >`SELECT resolved_at + interval '24 hours' AS until FROM p2p.p2p_trades WHERE id = ${first.id}`;
    const oldest = row!.until;
    expect(await p2p.buyerCancelCount(TAKER)).toMatchObject({ used: 1, nextDropAt: oldest, restrictedUntil: null });
    await cancelledByBuyer((await take(p2p, offer.id)).id);
    expect(await p2p.buyerCancelCount(TAKER)).toMatchObject({ used: 2, nextDropAt: oldest, restrictedUntil: oldest });
    const refused = await refusal(take(p2p, offer.id));
    expect(refused.code).toBe('p2p.buying_restricted');
    expect(refused.limit).toEqual({ until: oldest.toISOString(), cap: '2', windowHours: '24' });
  });
});
