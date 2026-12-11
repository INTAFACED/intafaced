import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, mulBps, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { ageTakeQuote } from './test-age-door.js';
import { p2pLedgerOver } from './ledger-client.js';

/**
 * P-trade-orders-06: a locked quote holds the price, the fee and both amounts for the escrow window. A take that names
 * it places exactly that, or refuses before anything is reserved: `p2p.quote_expired` past the window,
 * `p2p.quote_changed` when the price or the fee moved.
 */

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USDT';

describe('svc-p2p locked take quote (P-trade-orders-06)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger!: MemoryLedger;
  let instruments!: InstrumentService;
  let p2p!: P2pService;

  const service = (feeBps: number) =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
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
    p2p = service(100);
    await ledger.post(
      recipes.deposit({ userId: MAKER, assetId: ASSET, amount: parseAmount('100'), rail: 'test', railRef: `${MAKER}:fund` }),
    );
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const sellOffer = () =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('50'),
      totalAmt: parseAmount('100'),
      methods: ['sepa'],
      terms: 'TEST terms',
    });

  async function nothingReserved(offerId: string) {
    expect((await p2p.getOffer(offerId)).remainingAmt).toBe(parseAmount('100'));
    expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    expect(ledger.journal()).toHaveLength(1);
    expect(ledger.reconcile()).toEqual({ ok: true });
  }

  it('a fiat amount buys the coin amount rounded down, and the locked quote holds it for the escrow window', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    const before = Date.now();
    const locked = await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('20') });
    // 20 / 0.92 = 21.739130434782608695652…, down to the ledger's 18 places; it costs exactly 20.00 EUR.
    expect(formatAmount(locked.amount)).toBe('21.739130434782608695');
    expect(formatAmount(locked.fiatAmount)).toBe('20');
    expect(locked.feeBps).toBe(100);
    expect(locked.fee).toBe(mulBps(locked.amount, 100));
    const window = locked.expiresAt.getTime() - before;
    expect(window).toBeGreaterThan(110_000);
    expect(window).toBeLessThan(130_000);

    // A retry returns the first quote (its time left read again); the same id for another person refuses.
    const { expiresInMs: _left, ...first } = locked;
    expect(
      await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('20') }),
    ).toMatchObject(first);
    await expect(
      p2p.lockQuote({ quoteId, offerId: offer.id, takerId: OTHER, method: 'sepa', amount: parseAmount('10') }),
    ).rejects.toMatchObject({ code: 'p2p.idempotency_conflict' });
    await nothingReserved(offer.id);
  });

  it('a take that names the quote places exactly its terms, once', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    const locked = await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    const tradeId = crypto.randomUUID();
    const trade = await p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: locked.amount, method: 'sepa', tradeId, quoteId });
    expect(trade.status).toBe('escrowed');
    expect(trade.price).toBe(locked.price);
    expect(trade.fiatAmount).toBe(locked.fiatAmount);
    expect(trade.feeBps).toBe(locked.feeBps);
    // The same take again after the window: it reaches the trade it placed, not a refusal saying nothing was placed.
    await sql`UPDATE p2p.take_quotes SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 minute'`;
    await expect(
      p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: locked.amount, method: 'sepa', tradeId, quoteId }),
    ).rejects.toMatchObject({ code: 'p2p.trade_exists' });
    expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(1);
  });

  it('past its window the take refuses p2p.quote_expired and nothing is reserved; a new quote works', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await sql`UPDATE p2p.take_quotes SET created_at = now() - interval '1 hour', expires_at = now() - interval '1 second'`;
    await expect(
      p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_expired' });
    await nothingReserved(offer.id);

    const fresh = crypto.randomUUID();
    await p2p.lockQuote({ quoteId: fresh, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    const trade = await p2p.takeOffer({
      offerId: offer.id,
      takerId: TAKER,
      amount: parseAmount('10'),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
      quoteId: fresh,
    });
    expect(trade.status).toBe('escrowed');
  });

  it('a moved price or fee refuses p2p.quote_changed, and nothing is reserved', async () => {
    const offer = await sellOffer();
    const priceQuote = crypto.randomUUID();
    await p2p.lockQuote({ quoteId: priceQuote, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await sql`UPDATE p2p.offers SET price = 0.95 WHERE id = ${offer.id}`;
    await expect(
      p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId: priceQuote,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_changed' });
    await nothingReserved(offer.id);

    const feeQuote = crypto.randomUUID();
    await p2p.lockQuote({ quoteId: feeQuote, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await expect(
      service(150).takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId: feeQuote,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_changed' });
    await nothingReserved(offer.id);
  });

  it('a floating ad is placed at the price it was quoted at while the quote holds, and a re-margined ad refuses', async () => {
    let reference = parseAmount('0.90');
    const fed = new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 100,
      referencePrices: { price: async () => reference },
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    const offer = await fed.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'float',
      price: parseAmount('1.02'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('50'),
      totalAmt: parseAmount('100'),
      methods: ['sepa'],
    });
    const quoteId = crypto.randomUUID();
    const locked = await fed.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    expect(formatAmount(locked.price)).toBe('0.918');
    reference = parseAmount('0.95'); // the feed ticks inside the window
    const trade = await fed.takeOffer({
      offerId: offer.id,
      takerId: TAKER,
      amount: parseAmount('10'),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
      quoteId,
    });
    expect(formatAmount(trade.price)).toBe('0.918');
    expect(formatAmount(trade.fiatAmount)).toBe('9.18');

    const second = crypto.randomUUID();
    await fed.lockQuote({ quoteId: second, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await sql`UPDATE p2p.offers SET price = 1.05 WHERE id = ${offer.id}`;
    await expect(
      fed.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId: second,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_changed' });
  });

  it('a retry under the same quote id with another size refuses; fiat finer than the currency unit refuses', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    const locked = await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    expect(locked.expiresInMs).toBeGreaterThan(110_000);
    expect(locked.expiresInMs).toBeLessThanOrEqual(120_000);
    await expect(
      p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('40') }),
    ).rejects.toMatchObject({ code: 'p2p.idempotency_conflict' });
    await expect(
      p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('20') }),
    ).rejects.toMatchObject({ code: 'p2p.idempotency_conflict' });
    await expect(
      p2p.quoteTake({ offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('20.005') }),
    ).rejects.toMatchObject({ code: 'p2p.invalid_amount' });
  });

  it('locking prunes this taker’s quotes that ended over a day ago', async () => {
    const offer = await sellOffer();
    const old = crypto.randomUUID();
    await p2p.lockQuote({ quoteId: old, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await sql`UPDATE p2p.take_quotes SET created_at = now() - interval '3 days', expires_at = now() - interval '2 days'`;
    await p2p.lockQuote({ quoteId: crypto.randomUUID(), offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    expect((await sql`SELECT quote_id FROM p2p.take_quotes`).map((row) => row.quote_id)).not.toContain(old);
  });

  it('a quote is the taker’s own and for the take it names', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    await expect(
      p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_not_found' });
    await expect(
      p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('11'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId,
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_mismatch' });
    await expect(
      p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: parseAmount('10'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
        quoteId: crypto.randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'p2p.quote_not_found' });
    await nothingReserved(offer.id);
  });

  it('a fiat amount below the ad’s minimum, or one that buys nothing, refuses', async () => {
    const offer = await sellOffer();
    await expect(p2p.quoteTake({ offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('5') })).rejects.toMatchObject({
      code: 'p2p.amount_below_min',
    });
    await expect(p2p.quoteTake({ offerId: offer.id, takerId: TAKER, method: 'sepa', fiatAmount: parseAmount('0') })).rejects.toMatchObject({
      code: 'p2p.invalid_amount',
    });
  });

  it('the TEST age door ends a held quote as its window would: the take refuses p2p.quote_expired; an ended or unknown quote is not aged', async () => {
    const offer = await sellOffer();
    const quoteId = crypto.randomUUID();
    const locked = await p2p.lockQuote({ quoteId, offerId: offer.id, takerId: TAKER, method: 'sepa', amount: parseAmount('10') });
    const other = crypto.randomUUID();
    const untouched = await p2p.lockQuote({ quoteId: other, offerId: offer.id, takerId: OTHER, method: 'sepa', amount: parseAmount('10') });
    const [made] = await sql`SELECT created_at FROM p2p.take_quotes WHERE quote_id = ${quoteId}`;
    const age = ageTakeQuote(sql);
    const ms = locked.expiresAt.getTime() - Date.now() + 1_000;

    const aged = await age(quoteId, ms);
    expect(aged).toMatchObject({ takerId: TAKER });
    // Made and end times move back by the same amount: the quote keeps its length and ends a second ago.
    expect(Date.parse(aged!.expiresAt!)).toBe(locked.expiresAt.getTime() - ms);
    expect(Date.parse(aged!.createdAt!)).toBe((made!.created_at as Date).getTime() - ms);
    expect(Date.parse(aged!.expiresAt!)).toBeLessThan(Date.now());
    await expect(
      p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: locked.amount, method: 'sepa', tradeId: crypto.randomUUID(), quoteId }),
    ).rejects.toMatchObject({ code: 'p2p.quote_expired' });
    await nothingReserved(offer.id);

    // Ended already, unknown, or not a quote id: nothing to age. Nobody else's quote moved.
    expect(await age(quoteId, 1_000)).toBeNull();
    expect(await age(crypto.randomUUID(), 1_000)).toBeNull();
    expect(await age('not-a-quote', 1_000)).toBeNull();
    const [still] = await sql`SELECT expires_at FROM p2p.take_quotes WHERE quote_id = ${other}`;
    expect((still!.expires_at as Date).getTime()).toBe(untouched.expiresAt.getTime());
  });
});
