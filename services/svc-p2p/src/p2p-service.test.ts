import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus, type Envelope, type EventName, type Payload, type PublishOptions } from '@intafaced/events';
import { formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import {
  P2pService,
  P2pError,
  assertOfferListLimit,
  assertDisputeListLimit,
  assertLateSettlementsListLimit,
  assertTradeListLimit,
  assertSweepDeadlinesLimit,
} from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { testDeals } from './testing/contract-deals.js';
import { TradeStateError } from './state.js';
import type { ReferencePriceSource } from './pricing.js';

class BusFailingOnce extends MemoryEventBus {
  private armed = true;

  constructor(
    producer: string,
    private readonly refuse: EventName,
  ) {
    super(producer);
  }

  override async publish<K extends EventName>(name: K, payload: Payload<K>, opts: PublishOptions = {}): Promise<Envelope<Payload<K>>> {
    if (this.armed && name === this.refuse) {
      this.armed = false;
      throw new Error('bus unavailable');
    }
    return super.publish(name, payload, opts);
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const MODERATOR = '44444444-4444-4444-8444-444444444444';

const ASSET = 'USDT';

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-p2p escrow is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('svc-p2p escrow PG-hard (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('svc-p2p escrow', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;
  let bus!: MemoryEventBus;
  let p2p!: P2pService;
  const deals = testDeals(() => p2p);

  let reference!: { price: string | null };
  const referencePrices: ReferencePriceSource = {
    async price() {
      return reference.price === null ? null : amt(reference.price);
    },
  };

  let options!: {
    instruments: InstrumentService;
    feeBps: number;
    referencePrices: ReferencePriceSource;
    deadlines: {
      escrowSeconds: number;
      paymentSeconds: number;
      releaseSeconds: number;
      disputeSeconds: number;
      escalationRecheckSeconds: number;
    };
  };

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'p2p', url: admin.url, migrations });
    sql = db.sql;
    instruments = new InstrumentService(sql);
    options = {
      instruments,
      feeBps: 100,
      referencePrices,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    };
  }, 120_000);

  async function seedPaymentRails() {
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Bank transfer (test fixture)',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });

    const fiats = ['USD', 'EUR', 'JPY', 'KWD', 'NGN', 'BRL', 'VND'];
    for (const ownerId of [MAKER, TAKER, OTHER, MODERATOR]) {
      for (const fiatCurrency of fiats) {
        await instruments.createInstrument({
          ownerId,
          methodId: 'sepa',
          country: 'DE',
          fiatCurrency,
          label: `${fiatCurrency} destination`,
          details: { account_reference: `ref-${ownerId}-${fiatCurrency}` },
          instrumentId: crypto.randomUUID(),
        });
      }
    }
  }

  const heldFor = async (userId: string) => {
    const [row] = await sql<{ held: string }[]>`
      SELECT coalesce(sum(amount), 0)::text AS held FROM p2p.p2p_trades
       WHERE seller_id = ${userId} AND status IN ('escrowed', 'fiat_sent', 'disputed')`;
    return formatAmount(amt(row!.held));
  };

  async function sellOffer(overrides: Partial<Parameters<P2pService['createOffer']>[0]> = {}) {
    return p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: amt('1'),
      minAmt: amt('10'),
      maxAmt: amt('500'),
      totalAmt: amt('500'),
      methods: ['sepa'],
      ...overrides,
    });
  }

  async function expire(tradeId: string) {
    await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${tradeId}`;
  }

  async function unfundedOrder(takerId = TAKER) {
    const offer = await sellOffer();
    return deals.order({ offerId: offer.id, takerId, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });
  }

  async function escrowedTrade(amount = '100') {
    const offer = await sellOffer();
    return deals.take({
      offerId: offer.id,
      takerId: TAKER,
      amount: amt(amount),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
    });
  }

  beforeEach(async () => {
    await db!.truncateAll();
    bus = new MemoryEventBus('svc-p2p');
    reference = { price: '1' };
    p2p = new P2pService(sql, bus, options);
    await seedPaymentRails();
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('offers', () => {
    it('creates an offer and puts its full inventory on the board', async () => {
      const offer = await sellOffer();
      expect(formatAmount(offer.remainingAmt)).toBe('500');
      expect(offer.status).toBe('active');
      expect(offer.fiatCurrency).toBe('USD');
    });

    it('emits p2pOfferCreated', async () => {
      const offer = await sellOffer();
      const emitted = bus.emitted('p2pOfferCreated');
      expect(emitted).toHaveLength(1);
      expect(emitted[0]?.payload).toMatchObject({ offerId: offer.id, side: 'sell', price: '1' });
    });

    it('refuses a fiat currency the registry does not serve', async () => {
      await expect(sellOffer({ fiatCurrency: 'HRK' })).rejects.toMatchObject({ code: 'p2p.unsupported_fiat' });
      await expect(sellOffer({ fiatCurrency: 'XYZ' })).rejects.toMatchObject({ code: 'p2p.unsupported_fiat' });
    });

    it('accepts any of the 100+ currencies the registry does serve', async () => {
      for (const code of ['JPY', 'KWD', 'NGN', 'BRL', 'VND']) {
        const offer = await sellOffer({ fiatCurrency: code });
        expect(offer.fiatCurrency).toBe(code);
      }
    });

    it('rejects inverted bounds at the database, not just in code', async () => {
      await expect(sellOffer({ minAmt: amt('500'), maxAmt: amt('10') })).rejects.toThrow(/offers_bounds_ordered_ck/);
    });

    it('rejects a max above the offer’s own inventory', async () => {
      await expect(sellOffer({ maxAmt: amt('900'), totalAmt: amt('500') })).rejects.toThrow(/offers_bounds_ordered_ck/);
    });

    it('lists only offers with liquidity left to take', async () => {
      const offer = await sellOffer({ minAmt: amt('400'), maxAmt: amt('500'), totalAmt: amt('500') });

      expect(await p2p.listOffers({ asset: ASSET, limit: 50 })).toHaveLength(1);
      await deals.take({ offerId: offer.id, takerId: TAKER, amount: amt('450'), method: 'sepa', tradeId: crypto.randomUUID() });
      expect(await p2p.listOffers({ asset: ASSET, limit: 50 })).toHaveLength(0);
    });

    it('refuses listOffers without limit — never invents 50', async () => {
      await expect(p2p.listOffers()).rejects.toMatchObject({ code: 'p2p.offer_list_limit_unset' });
      await expect(p2p.listOffers({})).rejects.toMatchObject({ code: 'p2p.offer_list_limit_unset' });
      await expect(p2p.listOffers({ asset: ASSET })).rejects.toMatchObject({ code: 'p2p.offer_list_limit_unset' });
      expect(assertOfferListLimit(50)).toBe(50);
      expect(await p2p.listOffers({ limit: 50, asset: ASSET })).toEqual([]);
    });

    it('refuses to close an offer with an open trade, and never touches the trade (P-ads-merchant-06)', async () => {
      const trade = await escrowedTrade('100');
      await expect(p2p.closeOffer(trade.offerId, MAKER)).rejects.toMatchObject({
        code: 'p2p.offer_has_open_trades',
        limit: { openTrades: '1', openTradeIds: [trade.id] },
      });

      expect((await p2p.getTrade(trade.id)).status).toBe('escrowed');
      expect((await p2p.getOffer(trade.offerId)).status).toBe('active');
    });

    it('lets only the maker close an offer', async () => {
      const offer = await sellOffer();
      await expect(p2p.closeOffer(offer.id, OTHER)).rejects.toMatchObject({ code: 'p2p.not_a_party' });
    });

    it('pauses an offer off the board without cancelling open trades', async () => {
      const offer = await sellOffer({ totalAmt: amt('500'), maxAmt: amt('200') });
      const trade = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      const paused = await p2p.pauseOffer(offer.id, MAKER);
      expect(paused.status).toBe('paused');
      expect((await p2p.listOffers({ limit: 50 })).map((o) => o.id)).not.toContain(offer.id);
      await expect(
        deals.order({ offerId: offer.id, takerId: OTHER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.offer_not_active',
      });

      await deals.released(trade.id);
      expect((await p2p.getTrade(trade.id)).status).toBe('released');

      const resumed = await p2p.resumeOffer(offer.id, MAKER);
      expect(resumed.status).toBe('active');
      expect((await p2p.listOffers({ limit: 50 })).map((o) => o.id)).toContain(offer.id);
    });

    it('refuses pause/resume by a non-maker and resume of a closed offer', async () => {
      const offer = await sellOffer();
      await expect(p2p.pauseOffer(offer.id, OTHER)).rejects.toMatchObject({ code: 'p2p.not_a_party' });
      await p2p.closeOffer(offer.id, MAKER);
      await expect(p2p.pauseOffer(offer.id, MAKER)).rejects.toMatchObject({ code: 'p2p.offer_not_active' });
      await expect(p2p.resumeOffer(offer.id, MAKER)).rejects.toMatchObject({ code: 'p2p.offer_not_active' });
    });
  });

  describe('offer ceilings by merchant standing (D26-P1-I2)', () => {
    const armedLimits = {
      standardMaxAmount: amt('1000'),
      merchantMaxAmount: amt('5000'),
    };

    it('re-reads standing on every createOffer', async () => {
      const reads: string[] = [];
      const gated = new P2pService(sql, bus, {
        ...options,
        offerLimits: armedLimits,
        merchantStatusOf: async (userId) => {
          reads.push(userId);
          return 'approved';
        },
      });
      await gated.createOffer({
        makerId: MAKER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('4000'),
        totalAmt: amt('4000'),
        methods: ['sepa'],
      });
      await gated.createOffer({
        makerId: MAKER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('4000'),
        totalAmt: amt('4000'),
        methods: ['sepa'],
      });
      expect(reads).toEqual([MAKER, MAKER]);
    });

    it('does not give a non-approved maker the merchant ceiling', async () => {
      const gated = new P2pService(sql, bus, {
        ...options,
        offerLimits: armedLimits,
        merchantStatusOf: async () => 'applied',
      });
      await expect(
        gated.createOffer({
          makerId: MAKER,
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'USD',
          priceType: 'fixed',
          price: amt('1'),
          minAmt: amt('10'),
          maxAmt: amt('4000'),
          totalAmt: amt('4000'),
          methods: ['sepa'],
        }),
      ).rejects.toMatchObject({ code: 'p2p.offer_limit_exceeded' });
    });

    it('applies the standard band when standing is not readable — never the merchant slot', async () => {
      const gated = new P2pService(sql, bus, {
        ...options,
        offerLimits: armedLimits,
      });
      await expect(
        gated.createOffer({
          makerId: MAKER,
          side: 'sell',
          asset: ASSET,
          fiatCurrency: 'USD',
          priceType: 'fixed',
          price: amt('1'),
          minAmt: amt('10'),
          maxAmt: amt('4000'),
          totalAmt: amt('4000'),
          methods: ['sepa'],
        }),
      ).rejects.toMatchObject({ code: 'p2p.offer_limit_exceeded' });
    });
  });

  describe('an order that goes well', () => {
    it('prices the fiat leg and freezes it on the trade', async () => {
      const offer = await sellOffer({ price: amt('0.985') });
      const trade = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('123.45'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      expect(formatAmount(trade.fiatAmount)).toBe('121.6');
      expect(formatAmount(trade.price)).toBe('0.985');
    });

    const fiatSentNotices = () => bus.published.filter((env) => env.subject === 'intafaced.p2p.trade_fiat.sent');
    const noticeOwed = async (tradeId: string) =>
      (await sql<Array<{ owed: boolean }>>`SELECT handed_at IS NULL AS owed FROM p2p.fiat_sent_notices WHERE trade_id = ${tradeId}`)[0]!
        .owed;

    it('hands the buyer-paid notice to the bus once when the buyer marks paid, keyed by the trade', async () => {
      const trade = await escrowedTrade('100');
      const marked = await deals.paid(trade.id);

      expect(fiatSentNotices()).toHaveLength(1);
      expect(fiatSentNotices()[0]).toMatchObject({
        idempotencyKey: `p2p.trade_fiat.sent:${trade.id}`,
        payload: { tradeId: trade.id, buyerId: TAKER, sellerId: MAKER, markedAt: marked.fiatSentAt!.toISOString() },
      });
      expect(await noticeOwed(trade.id)).toBe(false);
      expect(await p2p.sweepFiatSentNotices(100)).toEqual({ sent: 0, handed: [], failures: [] });
      expect(fiatSentNotices()).toHaveLength(1);
    });

    describe('seller reminders', () => {
      const WAIT = 60;
      const reminders = () => bus.published.filter((env) => env.subject === 'intafaced.p2p.trade_reminder.sent');
      const remindingService = (policy = { waitSeconds: WAIT, max: 2 }) => {
        p2p = new P2pService(sql, bus, { ...options, reminders: policy });
        return p2p;
      };
      const later = async (tradeId: string, seconds: number) => {
        await sql`UPDATE p2p.p2p_trades SET fiat_sent_at = fiat_sent_at - make_interval(secs => ${seconds}) WHERE id = ${tradeId}`;
        await sql`UPDATE p2p.trade_reminders SET reminded_at = reminded_at - make_interval(secs => ${seconds}) WHERE trade_id = ${tradeId}`;
      };
      const paid = async () => {
        const trade = await escrowedTrade('100');
        return deals.paid(trade.id);
      };

      it('refuses a reminder before the wait with the time it may go, and sends nothing', async () => {
        remindingService();
        const trade = await paid();
        const refused = await p2p.remindSeller(trade.id, TAKER).catch((error: unknown) => error);
        expect(refused).toMatchObject({ code: 'p2p.remind_too_early' });
        expect((refused as P2pError).limit?.until).toBe(new Date(trade.fiatSentAt!.getTime() + WAIT * 1000).toISOString());
        expect(reminders()).toHaveLength(0);
        expect((await p2p.reminderState(trade)).count).toBe(0);
      });

      it('after the wait sends one reminder keyed by order and number, and the next waits again until the count is spent', async () => {
        remindingService();
        const trade = await paid();
        await later(trade.id, WAIT);
        const first = await p2p.remindSeller(trade.id, TAKER);
        expect(first.count).toBe(1);
        expect(first.nextAt!.getTime()).toBe(first.lastAt!.getTime() + WAIT * 1000);
        expect(reminders()).toHaveLength(1);
        expect(reminders()[0]).toMatchObject({
          idempotencyKey: `p2p.trade_reminder.sent:${trade.id}:1`,
          payload: { tradeId: trade.id, n: 1, buyerId: TAKER, sellerId: MAKER },
        });
        await expect(p2p.remindSeller(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.remind_too_early' });
        await later(trade.id, WAIT);
        expect((await p2p.remindSeller(trade.id, TAKER)).count).toBe(2);
        await later(trade.id, WAIT);
        const capped = await p2p.remindSeller(trade.id, TAKER).catch((error: unknown) => error);
        expect(capped).toMatchObject({ code: 'p2p.remind_rate_limited', limit: { until: null, cap: '2' } });
        expect(reminders()).toHaveLength(2);
        expect((await p2p.reminderState(await p2p.getTrade(trade.id))).nextAt).toBeNull();
        expect(await p2p.sweepReminders(100)).toEqual({ sent: 0, failures: [] });
      });

      it('only the buyer reminds; a stranger is told the order does not exist', async () => {
        remindingService();
        const trade = await paid();
        await later(trade.id, WAIT);
        await expect(p2p.remindSeller(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.not_the_buyer' });
        await expect(p2p.remindSeller(trade.id, crypto.randomUUID())).rejects.toMatchObject({ code: 'p2p.trade_not_found' });
        expect(reminders()).toHaveLength(0);
      });

      it('refuses on an order not waiting on release, and while the owner figures are blank', async () => {
        remindingService();
        const escrowed = await escrowedTrade('100');
        await expect(p2p.remindSeller(escrowed.id, TAKER)).rejects.toMatchObject({ code: 'p2p.invalid_transition' });
        const trade = await paid();
        await later(trade.id, WAIT);
        await deals.released(trade.id);
        await expect(p2p.remindSeller(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });

        remindingService({ waitSeconds: null, max: null } as never);
        const unset = await paid();
        await later(unset.id, WAIT);
        await expect(p2p.remindSeller(unset.id, TAKER)).rejects.toMatchObject({ code: 'p2p.config_unset' });
        expect((await p2p.reminderState(unset)).nextAt).toBeNull();
        expect(reminders()).toHaveLength(0);
      });

      it('sends with the bus down; the sweep hands it over next tick, and drops one whose order was released meanwhile', async () => {
        bus = new BusFailingOnce('svc-p2p', 'p2pTradeReminderSent');
        remindingService();
        const trade = await paid();
        await later(trade.id, WAIT);
        expect((await p2p.remindSeller(trade.id, TAKER)).count).toBe(1);
        expect(reminders()).toHaveLength(0);
        expect(await p2p.sweepReminders(100)).toEqual({ sent: 1, failures: [] });
        expect(reminders()).toHaveLength(1);

        bus = new BusFailingOnce('svc-p2p', 'p2pTradeReminderSent');
        remindingService();
        const other = await paid();
        await later(other.id, WAIT);
        await p2p.remindSeller(other.id, TAKER);
        await deals.released(other.id);
        expect(await p2p.sweepReminders(100)).toEqual({ sent: 0, failures: [] });
        expect(reminders().filter((env) => (env.payload as { tradeId: string }).tradeId === other.id)).toHaveLength(0);
      });
    });

    describe('amount mismatch reports', () => {
      const reporting = (toleranceBps: number | null = 50) => {
        p2p = new P2pService(sql, bus, { ...options, mismatchToleranceBps: toleranceBps });
        return p2p;
      };
      const paid = async () => {
        const trade = await escrowedTrade('100');
        return deals.paid(trade.id);
      };
      const rows = async (tradeId: string) => sql`SELECT * FROM p2p.trade_mismatches WHERE trade_id = ${tradeId}`;

      it('within the band logs the report and the order goes on; the same report again answers the first', async () => {
        reporting(50);
        const trade = await paid();
        const received = trade.fiatAmount - trade.fiatAmount / 1000n - ((trade.fiatAmount - trade.fiatAmount / 1000n) % amt('0.01'));
        const report = await p2p.reportMismatch(trade.id, MAKER, { kind: 'under', amountReceived: received });
        expect(report).toMatchObject({ classification: 'within_tolerance', toleranceBps: 50, expected: trade.fiatAmount });
        expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');
        expect(await p2p.reportMismatch(trade.id, MAKER, { kind: 'under', amountReceived: received })).toEqual(report);
        expect(await p2p.mismatchReport(trade.id)).toEqual(report);
        await expect(p2p.reportMismatch(trade.id, MAKER, { kind: 'partial', amountReceived: received })).rejects.toMatchObject({
          code: 'p2p.mismatch_report_exists',
        });
        expect(await rows(trade.id)).toHaveLength(1);
        expect((await deals.released(trade.id)).status).toBe('released');
      });

      it('outside the band the order stays paid and nothing is released', async () => {
        reporting(50);
        const trade = await paid();
        const report = await p2p.reportMismatch(trade.id, MAKER, { kind: 'under', amountReceived: trade.fiatAmount / 2n });
        expect(report.classification).toBe('outside_tolerance');
        const after = await p2p.getTrade(trade.id);
        expect(after.status).toBe('fiat_sent');
        expect(after.resolution).toBeNull();
      });

      it('a blank band classifies nothing: the report goes to a person', async () => {
        reporting(null);
        const trade = await paid();
        const report = await p2p.reportMismatch(trade.id, MAKER, { kind: 'over', amountReceived: trade.fiatAmount + amt('1') });
        expect(report).toMatchObject({ classification: 'reported', toleranceBps: null });
      });

      it('refuses an amount that contradicts the kind or is finer than the currency, and writes nothing', async () => {
        reporting(50);
        const trade = await paid();
        for (const [kind, amountReceived] of [
          ['over', trade.fiatAmount - amt('1')],
          ['under', trade.fiatAmount + amt('1')],
          ['partial', trade.fiatAmount],
          ['under', amt('0.001')],
          ['under', 0n],
        ] as const) {
          await expect(p2p.reportMismatch(trade.id, MAKER, { kind, amountReceived })).rejects.toMatchObject({ code: 'p2p.invalid_amount' });
        }
        expect(await rows(trade.id)).toHaveLength(0);
      });

      it('only the seller reports, a stranger is told the order does not exist, and only a paid order takes one', async () => {
        reporting(50);
        const trade = await paid();
        const half = { kind: 'under', amountReceived: trade.fiatAmount / 2n } as const;
        await expect(p2p.reportMismatch(trade.id, TAKER, half)).rejects.toMatchObject({ code: 'p2p.not_the_seller' });
        await expect(p2p.reportMismatch(trade.id, crypto.randomUUID(), half)).rejects.toMatchObject({ code: 'p2p.trade_not_found' });
        const escrowed = await escrowedTrade('100');
        await expect(p2p.reportMismatch(escrowed.id, MAKER, half)).rejects.toMatchObject({ code: 'p2p.invalid_transition' });
        await deals.released(trade.id);
        await expect(p2p.reportMismatch(trade.id, MAKER, half)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });
        expect(await rows(trade.id)).toHaveLength(0);
      });
    });

    it('with no bank rail, checking a payment refuses rail.bank and nothing moves', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);
      await expect(p2p.validatePayment(trade.id, MAKER)).rejects.toMatchObject({ code: 'rail.bank' });
      expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');
    });

    it('still marks paid when the bus is down, and the sweep tells the seller on the next tick', async () => {
      bus = new BusFailingOnce('svc-p2p', 'p2pTradeFiatSent');
      p2p = new P2pService(sql, bus, options);
      const trade = await escrowedTrade('100');

      const marked = await deals.paid(trade.id);
      expect(marked.status).toBe('fiat_sent');
      expect(fiatSentNotices()).toHaveLength(0);
      expect(await noticeOwed(trade.id)).toBe(true);

      expect(await p2p.sweepFiatSentNotices(100)).toEqual({ sent: 1, handed: [trade.id], failures: [] });
      expect(fiatSentNotices()).toHaveLength(1);
      expect(fiatSentNotices()[0]!.idempotencyKey).toBe(`p2p.trade_fiat.sent:${trade.id}`);
      expect(await noticeOwed(trade.id)).toBe(false);
    });

    it('owes no notice once the trade has moved on, and a sweep without a batch size refuses', async () => {
      bus = new BusFailingOnce('svc-p2p', 'p2pTradeFiatSent');
      p2p = new P2pService(sql, bus, options);
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);
      await deals.released(trade.id);

      expect(await p2p.sweepFiatSentNotices(100)).toEqual({ sent: 0, handed: [], failures: [] });
      expect(fiatSentNotices()).toHaveLength(0);
      const [row] = await sql<Array<{ handed: boolean; dropped: boolean }>>`
        SELECT handed_at IS NOT NULL AS handed, dropped_at IS NOT NULL AS dropped FROM p2p.fiat_sent_notices WHERE trade_id = ${trade.id}
      `;
      expect(row).toEqual({ handed: false, dropped: true });
      await expect(p2p.sweepFiatSentNotices(undefined)).rejects.toMatchObject({ code: 'p2p.sweep_settlements_limit_unset' });
    });
  });

  describe('cancelling', () => {
    it('hands the liquidity back to the offer', async () => {
      const trade = await escrowedTrade('250');
      expect(formatAmount((await p2p.getOffer(trade.offerId)).remainingAmt)).toBe('250');

      await deals.refunded(trade.id);
      expect(formatAmount((await p2p.getOffer(trade.offerId)).remainingAmt)).toBe('500');
    });

    it('refuses to let the BUYER cancel after declaring the fiat sent', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);

      await expect(p2p.cancelTrade(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.not_the_seller' });
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('refuses to let the SELLER cancel after the buyer declared the fiat sent; the way out is a dispute', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);

      await expect(p2p.cancelTrade(trade.id, MAKER, 'payment_never_arrived')).rejects.toMatchObject({ code: 'p2p.cancel_after_paid' });
      expect(await heldFor(MAKER)).toBe('100');
      expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');

      await deals.disputed(trade.id, MAKER);
      expect((await p2p.getTrade(trade.id)).status).toBe('disputed');
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('lets nobody outside the trade cancel it', async () => {
      const trade = await escrowedTrade('100');
      const missingId = '88888888-8888-4888-8888-888888888888';
      const shape = async (id: string) => {
        try {
          await p2p.cancelTrade(id, OTHER);
          return null;
        } catch (e) {
          const err = e as P2pError;
          return { code: err.code, message: err.message.replaceAll(id, '<id>') };
        }
      };
      const stranger = await shape(trade.id);
      const missing = await shape(missingId);
      expect(stranger).toEqual(missing);
      expect(missing).toEqual({ code: 'p2p.trade_not_found', message: 'Trade <id> not found' });
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('a stranger cancel echoes the caller id spelling, same as a miss', async () => {
      const offer = await sellOffer();
      const stored = 'abcdabcd-abcd-4abc-8abc-abcdabcdabcd';
      await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: stored,
      });
      const callerId = stored.toUpperCase();
      const missingId = 'EEEEEEEE-EEEE-4EEE-8EEE-EEEEEEEEEEEE';
      const shape = async (id: string) => {
        try {
          await p2p.cancelTrade(id, OTHER);
          return null;
        } catch (e) {
          const err = e as P2pError;
          return { code: err.code, message: err.message };
        }
      };
      expect(await shape(callerId)).toEqual({ code: 'p2p.trade_not_found', message: `Trade ${callerId} not found` });
      expect(await shape(missingId)).toEqual({ code: 'p2p.trade_not_found', message: `Trade ${missingId} not found` });
      expect(await heldFor(MAKER)).toBe('100');
    });
  });

  describe('DISPUTES — a moderator resolves to release OR refund, never neither', () => {
    it('holds the escrow while a dispute is open', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);
      await deals.disputed(trade.id, TAKER);

      expect((await p2p.getTrade(trade.id)).status).toBe('disputed');
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('refuses cancel once a dispute is open — moderator owns the terminal, not either party', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);

      await expect(p2p.cancelTrade(trade.id, MAKER)).rejects.toMatchObject({
        code: 'p2p.dispute_already_open',
      });
      await expect(p2p.cancelTrade(trade.id, TAKER)).rejects.toMatchObject({
        code: 'p2p.dispute_already_open',
      });

      const held = await p2p.getTrade(trade.id);
      expect(held.status).toBe('disputed');
      expect(held.resolution).toBeNull();
      expect(held.settledAt).toBeNull();
    });

    it('refuses seller confirm once a dispute is open — same legible refuse as cancel', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);

      await expect(p2p.confirmFiatReceived(trade.id, MAKER)).rejects.toMatchObject({
        code: 'p2p.dispute_already_open',
      });

      const held = await p2p.getTrade(trade.id);
      expect(held.status).toBe('disputed');
      expect(held.resolution).toBeNull();
      expect(held.settledAt).toBeNull();
    });

    it('refuses a second ruling on a resolved dispute', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);
      await deals.ruled({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });

      await expect(p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' })).rejects.toMatchObject({
        code: 'p2p.dispute_already_resolved',
      });
    });

    it('lets only a party open a dispute', async () => {
      const trade = await escrowedTrade('100');
      const missingId = '88888888-8888-4888-8888-888888888888';
      const shape = async (id: string) => {
        try {
          await p2p.openDispute({ tradeId: id, openedBy: OTHER });
          return null;
        } catch (e) {
          const err = e as P2pError;
          return { code: err.code, message: err.message.replaceAll(id, '<id>') };
        }
      };
      expect(await shape(trade.id)).toEqual(await shape(missingId));
      expect(await shape(missingId)).toEqual({ code: 'p2p.trade_not_found', message: 'Trade <id> not found' });
    });

    it('persists a chat thread id on the dispute and the trade', async () => {
      const trade = await escrowedTrade('100');
      const dispute = await deals.disputed(trade.id, TAKER);

      expect(dispute.chatThreadId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

      const disputeRows = await sql<Array<{ chat_thread_id: string }>>`
        SELECT chat_thread_id FROM p2p.p2p_disputes WHERE id = ${dispute.id}
      `;
      expect(disputeRows[0]!.chat_thread_id).toBe(dispute.chatThreadId);

      const tradeRows = await sql<Array<{ chat_thread_id: string }>>`
        SELECT chat_thread_id FROM p2p.p2p_trades WHERE id = ${trade.id}
      `;
      expect(tradeRows[0]!.chat_thread_id).toBe(dispute.chatThreadId);
      expect((await p2p.getTrade(trade.id)).chatThreadId).toBe(dispute.chatThreadId);
    });

    it('reuses the trade chat thread id when one already exists', async () => {
      const existing = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const trade = await escrowedTrade('100');
      await sql`UPDATE p2p.p2p_trades SET chat_thread_id = ${existing}::uuid WHERE id = ${trade.id}`;

      const dispute = await deals.disputed(trade.id, TAKER);
      expect(dispute.chatThreadId).toBe(existing);
      expect((await p2p.getTrade(trade.id)).chatThreadId).toBe(existing);
    });

    it('records the loser of the dispute on their reputation', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);
      await deals.disputed(trade.id, TAKER);
      await deals.ruled({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });

      expect((await p2p.reputationOf(MAKER)).disputesLost).toBe(1);
      expect((await p2p.reputationOf(TAKER)).disputesLost).toBe(0);
    });
  });

  describe('the moderator queue', () => {
    async function disputedTrade(evidence?: readonly unknown[], opener = TAKER) {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, opener);
      return trade;
    }

    it('enumerates open disputes, most overdue first', async () => {
      const a = await disputedTrade();
      const b = await disputedTrade();
      const c = await disputedTrade();

      await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() - interval '3 days' WHERE trade_id = ${b.id}`;
      await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() - interval '1 day'  WHERE trade_id = ${a.id}`;
      await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() + interval '1 day'  WHERE trade_id = ${c.id}`;

      const page = await p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 });
      expect(page.disputes.map((d) => d.tradeId)).toEqual([b.id, a.id, c.id]);
      expect(page.nextCursor).toBeNull();
    });

    it('refuses listDisputes without limit — never invents 50', async () => {
      await expect(p2p.listDisputes({ moderatorId: MODERATOR })).rejects.toMatchObject({
        code: 'p2p.dispute_list_limit_unset',
      });
      expect(assertDisputeListLimit(50)).toBe(50);
      expect((await p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 })).disputes).toEqual([]);
    });

    it('paginates by keyset, so nothing resolved mid-read can hide a dispute', async () => {
      const trades = [];
      for (let i = 0; i < 5; i++) trades.push(await disputedTrade());
      for (const [i, t] of trades.entries()) {
        await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() + ${`${i} hours`}::interval WHERE trade_id = ${t.id}`;
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: Awaited<ReturnType<typeof p2p.listDisputes>> = await p2p.listDisputes({
          moderatorId: MODERATOR,
          limit: 2,
          cursor,
        });
        seen.push(...page.disputes.map((d) => d.tradeId));
        cursor = page.nextCursor;
        if (!cursor) break;
      }

      expect(seen).toEqual(trades.map((t) => t.id));
      expect(new Set(seen).size).toBe(5);
    });

    it('only lists what was asked for: resolved disputes are not in the open queue', async () => {
      const open = await disputedTrade();
      const ruled = await disputedTrade();
      await deals.ruled({ tradeId: ruled.id, moderatorId: MODERATOR, resolution: 'refund' });

      expect((await p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 })).disputes.map((d) => d.tradeId)).toEqual([open.id]);
      expect((await p2p.listDisputes({ moderatorId: MODERATOR, status: 'resolved', limit: 50 })).disputes.map((d) => d.tradeId)).toEqual([
        ruled.id,
      ]);
    });

    it('records that a moderator was actually served the dispute, and cannot serve it without recording', async () => {
      const trade = await disputedTrade();
      expect((await p2p.getDispute(trade.id)).lastSeenByModeratorAt).toBeNull();

      await p2p.getDispute(trade.id);
      expect((await p2p.getDispute(trade.id)).lastSeenByModeratorAt).toBeNull();
      expect((await p2p.getDispute(trade.id)).moderatorViews).toBe(0);

      await p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 });
      const seen = await p2p.getDispute(trade.id);
      expect(seen.lastSeenByModeratorAt).not.toBeNull();
      expect(seen.moderatorViews).toBe(1);

      await p2p.getDisputeAsModerator(trade.id, MODERATOR);
      expect((await p2p.getDispute(trade.id)).moderatorViews).toBe(2);
    });

    it('counts the backlog an operator has to act on', async () => {
      const overdue = await disputedTrade();
      await disputedTrade();
      await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() - interval '1 day' WHERE trade_id = ${overdue.id}`;

      expect(await p2p.moderationBacklog()).toEqual({ open: 2, overdue: 1, escalated: 0, neverSeen: 2 });

      await p2p.listDisputes({ moderatorId: MODERATOR, limit: 50 });
      expect(await p2p.moderationBacklog()).toMatchObject({ neverSeen: 0 });
    });
  });

  describe('dispute evidence', () => {
    async function disputedTrade(evidence?: readonly unknown[], opener = TAKER) {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, opener);
      if (evidence) await p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: opener, evidence });
      return trade;
    }

    it('serialises evidence at all — it used to be write-only', async () => {
      const trade = await disputedTrade([{ kind: 'receipt', ref: 'BANK-1' }]);
      const dispute = await p2p.getDispute(trade.id);

      expect(dispute.evidence).toHaveLength(1);
      expect(dispute.evidence[0]).toMatchObject({ seq: 1, submittedBy: TAKER, item: { kind: 'receipt', ref: 'BANK-1' } });
      expect(dispute.evidence[0]!.submittedAt).toBeInstanceOf(Date);
    });

    it('lets a party append evidence they obtained after opening', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);
      expect((await p2p.getDispute(trade.id)).evidence).toEqual([]);

      await p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: TAKER, evidence: [{ receipt: 'late' }] });
      await p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: MAKER, evidence: [{ statement: 'nothing landed' }] });

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.evidence.map((e) => [e.seq, e.submittedBy])).toEqual([
        [1, TAKER],
        [2, MAKER],
      ]);
    });

    it('lets only a party append', async () => {
      const trade = await disputedTrade();
      const missingId = '88888888-8888-4888-8888-888888888888';
      const shape = async (id: string) => {
        try {
          await p2p.appendDisputeEvidence({ tradeId: id, actorId: OTHER, evidence: ['x'] });
          return null;
        } catch (e) {
          const err = e as P2pError;
          return { code: err.code, message: err.message.replaceAll(id, '<id>') };
        }
      };
      expect(await shape(trade.id)).toEqual(await shape(missingId));
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('refuses evidence once the dispute has been ruled on', async () => {
      const trade = await disputedTrade();
      await deals.ruled({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' });

      await expect(p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: TAKER, evidence: ['too late'] })).rejects.toMatchObject({
        code: 'p2p.dispute_already_resolved',
      });
    });

    it('caps what one call and one dispute can carry', async () => {
      const trade = await disputedTrade();
      await expect(
        p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: TAKER, evidence: Array.from({ length: 11 }, (_, i) => i) }),
      ).rejects.toMatchObject({ code: 'p2p.dispute_evidence_rejected' });

      await expect(p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: TAKER, evidence: ['x'.repeat(9_000)] })).rejects.toMatchObject({
        code: 'p2p.dispute_evidence_rejected',
      });

      expect((await p2p.getDispute(trade.id)).evidence).toEqual([]);
    });

    it('the DATABASE refuses to edit, reorder or remove evidence', async () => {
      const trade = await disputedTrade(['first', 'second']);

      await expect(sql`
        UPDATE p2p.p2p_disputes SET evidence = '[]'::jsonb WHERE trade_id = ${trade.id}
      `).rejects.toThrow(/append-only/);

      await expect(sql`
        UPDATE p2p.p2p_disputes
           SET evidence = jsonb_set(evidence, '{0,item}', '"tampered"'::jsonb)
         WHERE trade_id = ${trade.id}
      `).rejects.toThrow(/append-only/);

      await expect(sql`
        UPDATE p2p.p2p_disputes
           SET evidence = jsonb_build_array(evidence -> 1, evidence -> 0)
         WHERE trade_id = ${trade.id}
      `).rejects.toThrow(/append-only/);

      await sql`
        UPDATE p2p.p2p_disputes
           SET evidence = evidence || '[{"seq":3,"submittedBy":"x","submittedAt":"2026-01-01T00:00:00.000Z","item":"third"}]'::jsonb
         WHERE trade_id = ${trade.id}
      `;
      expect((await p2p.getDispute(trade.id)).evidence).toHaveLength(3);
    });

    it('the DATABASE refuses evidence that is not a bounded array', async () => {
      const trade = await disputedTrade();
      await expect(sql`
        UPDATE p2p.p2p_disputes SET evidence = '{"not":"an array"}'::jsonb WHERE trade_id = ${trade.id}
      `).rejects.toThrow();
    });

    it('does not attribute evidence it cannot attribute', async () => {
      const trade = await disputedTrade();
      await sql`
        UPDATE p2p.p2p_disputes SET evidence = '["a legacy bare item"]'::jsonb WHERE trade_id = ${trade.id}
      `;

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.evidence[0]).toMatchObject({ seq: 1, submittedBy: null, submittedAt: null, item: 'a legacy bare item' });
    });
  });

  describe('INVARIANT: no path releases to both parties', () => {
    it('refuses a refund after a release', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      expect(await deals.refunded(trade.id)).toMatchObject({ status: 'released', resolution: 'released' });
    });

    it('makes the double resolution unrepresentable in the database', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      await expect(sql`UPDATE p2p.p2p_trades SET resolution = 'refunded' WHERE id = ${trade.id}`).rejects.toThrow(/terminal decision/);
    });

    it('refuses a terminal trade a deadline, so the sweeper can never re-resolve it', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      await expect(sql`UPDATE p2p.p2p_trades SET deadline_at = now() WHERE id = ${trade.id}`).rejects.toThrow(
        /p2p_trades_terminal_has_no_deadline_ck/,
      );
    });
  });

  describe('INVARIANT: release requires an escrow that provably exists', () => {
    it('rejects marking fiat sent on a trade with no escrow', async () => {
      const offer = await sellOffer();
      const tradeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      await deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId });

      await expect(p2p.markFiatSent(tradeId, TAKER)).rejects.toBeInstanceOf(TradeStateError);
    });
  });

  describe('INVARIANT: bounds are enforced before any lock', () => {
    it('rejects more than the offer maximum and locks nothing', async () => {
      const offer = await sellOffer();

      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('501'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.amount_above_max',
      });

      expect(await heldFor(MAKER)).toBe('0');
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });

    it('rejects less than the offer minimum and locks nothing', async () => {
      const offer = await sellOffer();

      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('9.99'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.amount_below_min',
      });

      expect(await heldFor(MAKER)).toBe('0');
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });

    it('rejects more than the offer has left even when inside the per-trade max', async () => {
      const offer = await sellOffer({ maxAmt: amt('400'), totalAmt: amt('500') });
      await deals.take({ offerId: offer.id, takerId: TAKER, amount: amt('400'), method: 'sepa', tradeId: crypto.randomUUID() });

      await expect(
        deals.order({ offerId: offer.id, takerId: OTHER, amount: amt('200'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.insufficient_offer_liquidity',
      });

      expect(await heldFor(MAKER)).toBe('400');
    });

    it('rejects a maker taking their own offer', async () => {
      const offer = await sellOffer();
      await expect(
        deals.order({ offerId: offer.id, takerId: MAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.self_trade',
      });
      expect(await heldFor(MAKER)).toBe('0');
    });

    it('refuses a NEW offer that declares no payment methods', async () => {
      await expect(sellOffer({ methods: [] })).rejects.toMatchObject({ code: 'p2p.offer_methods_required' });
      await expect(sellOffer({ methods: undefined })).rejects.toMatchObject({ code: 'p2p.offer_methods_required' });
    });

    it('rejects a payment method the offer does not accept', async () => {
      const offer = await sellOffer({ methods: ['sepa'] });
      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'wise', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });
      expect(await heldFor(MAKER)).toBe('0');
    });

    it('rejects a take against a closed offer', async () => {
      const offer = await sellOffer();
      await p2p.closeOffer(offer.id, MAKER);

      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.offer_not_active',
      });
    });

    it('posts no floating ad for cash in person, nor without a reference price', async () => {
      await instruments.registerMethodSchema({
        methodId: 'cash',
        country: ANY_COUNTRY,
        label: 'Cash in person (test fixture)',
        fields: [{ key: 'meeting_place', label: 'Meeting place', required: true }],
        cashRules: { meetingGuidance: 'TEST meet in public.', proof: 'TEST count together.', releaseWindowSeconds: 600 },
      });
      await instruments.createInstrument({
        ownerId: MAKER,
        methodId: 'cash',
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'cash',
        details: { meeting_place: 'TEST square' },
        instrumentId: crypto.randomUUID(),
      });
      const floating = { priceType: 'float', price: amt('1.02') } as const;
      const posted = async () => (await sql`SELECT id FROM p2p.offers`).length;
      await expect(sellOffer({ ...floating, methods: ['sepa', 'cash'] })).rejects.toMatchObject({
        code: 'p2p.floating_not_allowed_for_method',
      });
      reference.price = null;
      await expect(sellOffer(floating)).rejects.toMatchObject({ code: 'p2p.reference_price_unavailable' });
      expect(await posted()).toBe(0);

      reference.price = '1';
      await sellOffer(floating);
      await sellOffer({ methods: ['cash'] });
      expect(await posted()).toBe(2);
    });

    it('refuses a floating offer when the reference price is unavailable', async () => {
      const offer = await sellOffer({ priceType: 'float', price: amt('1.02') });
      reference.price = null;

      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.reference_price_unavailable',
      });

      expect(await heldFor(MAKER)).toBe('0');
    });

    it('prices a floating offer off the reference when one is available', async () => {
      const offer = await sellOffer({ priceType: 'float', price: amt('1.02') });
      reference.price = '0.995';

      const trade = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      expect(formatAmount(trade.fiatAmount)).toBe('101.49');

      reference.price = '2';
      expect(formatAmount((await p2p.getTrade(trade.id)).price)).toBe('1.0149');
    });
  });

  describe('INVARIANT: concurrent takers — only one escrows', () => {
    it('lets exactly one of six concurrent takers get the last of the inventory', async () => {
      const offer = await sellOffer({ minAmt: amt('500'), maxAmt: amt('500'), totalAmt: amt('500') });

      const takers = [
        TAKER,
        OTHER,
        MODERATOR,
        '55555555-5555-4555-8555-555555555555',
        '66666666-6666-4666-8666-666666666666',
        '77777777-7777-4777-8777-777777777777',
      ];

      const results = await Promise.all(
        takers.map((takerId) =>
          deals
            .take({ offerId: offer.id, takerId, amount: amt('500'), method: 'sepa', tradeId: crypto.randomUUID() })
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(await heldFor(MAKER)).toBe('500');

      const trades = await sql<Array<{ status: string }>>`SELECT status FROM p2p.p2p_trades`;
      expect(trades).toHaveLength(1);
      expect(trades[0]!.status).toBe('escrowed');
    });

    it('splits an offer between concurrent takers without over-drawing it', async () => {
      const offer = await sellOffer({ minAmt: amt('100'), maxAmt: amt('100'), totalAmt: amt('300') });

      const takers = ['a', 'b', 'c', 'd', 'e'].map((s) => `${s}0000000-0000-4000-8000-000000000000`);
      const results = await Promise.all(
        takers.map((takerId) =>
          deals
            .take({ offerId: offer.id, takerId, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() })
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(3);
      expect(await heldFor(MAKER)).toBe('300');
      expect(formatAmount((await p2p.getOffer(offer.id)).remainingAmt)).toBe('0');
    });

    it('never lets the offer’s remaining amount go negative', async () => {
      const offer = await sellOffer({ minAmt: amt('10'), maxAmt: amt('500'), totalAmt: amt('500') });

      await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          deals
            .take({
              offerId: offer.id,
              takerId: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`,
              amount: amt('100'),
              method: 'sepa',
              tradeId: crypto.randomUUID(),
            })
            .catch(() => undefined),
        ),
      );

      const remaining = (await p2p.getOffer(offer.id)).remainingAmt;
      expect(remaining >= 0n).toBe(true);
      expect(await heldFor(MAKER)).toBe(formatAmount(amt('500') - remaining));
    });
  });

  describe('TIMEOUTS — an abandoned trade always resolves, and a disputed one never does', () => {
    it('does NOT auto-release a trade the buyer merely claimed to have paid for', async () => {
      const trade = await escrowedTrade('100');
      await deals.paid(trade.id);
      await expire(trade.id);

      await p2p.sweepDeadlines(undefined, 100);

      expect(await p2p.getTrade(trade.id)).toMatchObject({ status: 'fiat_sent', resolution: null });
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('ESCALATES a dispute no moderator ruled on — and moves nothing', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);
      await expire(trade.id);

      const swept = await p2p.sweepDeadlines(undefined, 100);
      expect(swept).toMatchObject({ escalated: 1, swept: 0, failed: 0 });

      const after = await p2p.getTrade(trade.id);
      expect(after.status).toBe('disputed');
      expect(after.resolution).toBeNull();
      expect(await heldFor(MAKER)).toBe('100');
      expect(bus.emitted('p2pDisputeResolved')).toHaveLength(0);

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.status).toBe('open');
      expect(dispute.escalations).toBe(1);
      expect(dispute.escalatedAt).not.toBeNull();
    });

    it('re-arms rather than resolving, so the live-deadline constraint still holds', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);
      await expire(trade.id);
      await sql`UPDATE p2p.p2p_disputes SET deadline_at = now() - interval '1 hour' WHERE trade_id = ${trade.id}`;
      await p2p.sweepDeadlines(undefined, 100);

      const rows = await sql<Array<{ deadline_at: Date | null }>>`
        SELECT deadline_at FROM p2p.p2p_trades WHERE id = ${trade.id}
      `;
      const [dbNow] = await sql<Array<{ now: Date }>>`SELECT now() AS now`;
      expect(rows[0]!.deadline_at).not.toBeNull();
      expect(rows[0]!.deadline_at!.getTime()).toBeGreaterThan(dbNow!.now.getTime());

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.deadlineAt.getTime()).toBeLessThan(dbNow!.now.getTime());
    });

    it('never gives up: a dispute nobody rules on escalates again, forever, and still holds the escrow', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);

      for (let i = 1; i <= 5; i++) {
        await expire(trade.id);
        const swept = await p2p.sweepDeadlines(undefined, 100);
        expect(swept.escalated).toBe(1);
        expect((await p2p.getDispute(trade.id)).escalations).toBe(i);
      }

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('the DATABASE refuses a ruling that no person made', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);

      await expect(sql`
        UPDATE p2p.p2p_disputes
           SET status = 'resolved', moderator_id = 'system:p2p-backstop', resolution = 'refund', resolved_at = now()
         WHERE trade_id = ${trade.id}
      `).rejects.toThrow(/p2p_disputes_moderator_is_a_person_ck/);

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
    });

    it('the SERVICE refuses a ruling that is not attributed to a person, before the database has to', async () => {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, TAKER);

      for (const notAPerson of ['system:p2p-backstop', 'System:p2p-backstop', 'automation:p2p', 'p2p-backstop', '']) {
        await expect(p2p.resolveDispute({ tradeId: trade.id, moderatorId: notAPerson, resolution: 'refund' })).rejects.toMatchObject({
          code: 'p2p.ruling_not_attributed',
        });
      }

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
      expect((await p2p.getDispute(trade.id)).status).toBe('open');
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('leaves terminal trades alone', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      const result = await p2p.sweepDeadlines(undefined, 100);
      expect(result.swept).toBe(0);
    });

    it('emits an expiry event naming the state it timed out from', async () => {
      const trade = await unfundedOrder();
      await expire(trade.id);
      await p2p.sweepDeadlines(undefined, 100);

      expect(bus.emitted('p2pTradeExpired')[0]?.payload).toMatchObject({ tradeId: trade.id, from: 'created', outcome: 'voided' });
    });

    it('refuses listLateSettlements without limit — never invents 100', async () => {
      await expect(p2p.listLateSettlements()).rejects.toMatchObject({
        code: 'p2p.late_settlements_list_limit_unset',
      });
      expect(assertLateSettlementsListLimit(100)).toBe(100);
      expect(await p2p.listLateSettlements(100)).toEqual([]);
    });

    it('refuses listTrades without limit — never invents 50', async () => {
      await expect(p2p.listTrades(MAKER)).rejects.toMatchObject({
        code: 'p2p.trade_list_limit_unset',
      });
      expect(assertTradeListLimit(50)).toBe(50);
      expect(await p2p.listTrades(MAKER, 50)).toEqual([]);
    });

    it('refuses sweepDeadlines without limit — never invents 100', async () => {
      await expect(p2p.sweepDeadlines()).rejects.toMatchObject({
        code: 'p2p.sweep_deadlines_limit_unset',
      });
      expect(assertSweepDeadlinesLimit(100)).toBe(100);
      expect((await p2p.sweepDeadlines(undefined, 100)).swept).toBe(0);
    });

    it('voids every unfunded order that is due in one pass', async () => {
      const a = await unfundedOrder();
      const b = await unfundedOrder(OTHER);

      await expire(a.id);
      await expire(b.id);

      const result = await p2p.sweepDeadlines(undefined, 100);
      expect(result.swept).toBe(2);
      expect(await heldFor(MAKER)).toBe('0');
    });
  });

  describe('REPUTATION → the one XP graph (§6.2 → §4.1)', () => {
    it('counts a trade from escrow, not from take', async () => {
      const offer = await sellOffer();
      await deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });

      expect((await p2p.reputationOf(MAKER)).tradesTotal).toBe(0);
      expect((await p2p.reputationOf(TAKER)).tradesTotal).toBe(0);
    });

    it('records a completion for both parties and an average release time', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      const maker = await p2p.reputationOf(MAKER);
      expect(maker).toMatchObject({ tradesTotal: 1, completed: 1, completionRate: 1 });
      expect(maker.badges).toContain('first-trade');
      expect(maker.avgReleaseSecs).toBeGreaterThanOrEqual(0);

      expect(await p2p.reputationOf(TAKER)).toMatchObject({ tradesTotal: 1, completed: 1 });
    });

    it('credits a completion to both parties but samples only the seller (#10041)', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      expect(await p2p.reputationOf(MAKER)).toMatchObject({ completed: 1, releaseSamples: 1 });
      expect(await p2p.reputationOf(TAKER)).toMatchObject({ completed: 1, releaseSamples: 0, avgReleaseSecs: 0 });
    });

    it('samples only the seller of each trade, and a later trade leaves the first seller its own (#11896)', async () => {
      const first = await escrowedTrade('100');
      await deals.released(first.id);
      const seller = await p2p.reputationOf(MAKER);
      expect(seller.releaseSamples).toBe(1);
      expect(await p2p.reputationOf(TAKER)).toMatchObject({
        completed: 1,
        releaseSamples: 0,
        totalReleaseSecs: 0,
        avgReleaseSecs: 0,
        badges: ['first-trade'],
      });
      const offer = await sellOffer({ makerId: TAKER });
      const second = await deals.take({
        offerId: offer.id,
        takerId: MAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await deals.released(second.id);

      expect(await p2p.reputationOf(TAKER)).toMatchObject({ completed: 2, releaseSamples: 1 });
      expect(await p2p.reputationOf(MAKER)).toMatchObject({
        completed: 2,
        releaseSamples: 1,
        totalReleaseSecs: seller.totalReleaseSecs,
        avgReleaseSecs: seller.avgReleaseSecs,
      });
    });

    it('drops the completion rate on a cancel', async () => {
      const offer = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('500') });

      const a = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await deals.released(a.id);

      const b = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await deals.refunded(b.id);

      expect(await p2p.reputationOf(MAKER)).toMatchObject({ tradesTotal: 2, completed: 1, cancelled: 1, completionRate: 0.5 });
    });

    it('shows an unknown trader as empty, not as flawless', async () => {
      const snapshot = await p2p.reputationOf('99999999-9999-4999-8999-999999999999');
      expect(snapshot).toMatchObject({ tradesTotal: 0, completed: 0, completionRate: 0 });
      expect(snapshot.badges).toEqual([]);
    });
  });

  describe('no balance of our own', () => {
    it('holds no numeric balance of its own — `amount` never changes after take', async () => {
      const trade = await escrowedTrade('100');
      const before = await sql<Array<{ amount: string }>>`SELECT amount FROM p2p.p2p_trades WHERE id = ${trade.id}`;
      await deals.released(trade.id);
      const after = await sql<Array<{ amount: string }>>`SELECT amount FROM p2p.p2p_trades WHERE id = ${trade.id}`;

      expect(after[0]!.amount).toBe(before[0]!.amount);
    });
  });

  describe('fee_bps integrality', () => {
    it('refuses constructing a service with a fractional default fee', () => {
      expect(
        () =>
          new P2pService(sql, bus, {
            ...options,
            feeBps: 12.5 as number,
          }),
      ).toThrow(/fee_bps/);
    });
  });

  describe('kill-switch', () => {
    it('stops new offers and new takes', async () => {
      const offer = await sellOffer();
      p2p.setTradingEnabled(false);

      await expect(sellOffer()).rejects.toMatchObject({ code: 'p2p.trading_disabled' });
      await expect(
        deals.order({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.trading_disabled',
      });
    });

    it('NEVER stops settlement — an open escrow must still be able to resolve', async () => {
      const trade = await escrowedTrade('100');
      p2p.setTradingEnabled(false);

      await expect(deals.released(trade.id)).resolves.toMatchObject({ status: 'released' });

      const other = await escrowedTradeUnderSwitch();
      await expect(deals.refunded(other)).resolves.toMatchObject({ resolution: 'refunded' });
    });

    async function escrowedTradeUnderSwitch(): Promise<string> {
      p2p.setTradingEnabled(true);
      const trade = await escrowedTrade('50');
      p2p.setTradingEnabled(false);
      return trade.id;
    }
  });

  describe('errors', () => {
    it('reports a missing trade rather than inventing one', async () => {
      await expect(p2p.getTrade('88888888-8888-4888-8888-888888888888')).rejects.toBeInstanceOf(P2pError);
      await expect(p2p.getTrade('88888888-8888-4888-8888-888888888888')).rejects.toMatchObject({
        code: 'p2p.trade_not_found',
      });
    });

    it('reports a missing offer', async () => {
      await expect(p2p.getOffer('88888888-8888-4888-8888-888888888888')).rejects.toMatchObject({
        code: 'p2p.offer_not_found',
      });
    });

    it('lets only the buyer mark the fiat sent', async () => {
      const trade = await escrowedTrade('100');
      await expect(p2p.markFiatSent(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.not_the_buyer' });
    });

    it('lets only the seller confirm receipt', async () => {
      const trade = await escrowedTrade('100');
      await expect(p2p.confirmFiatReceived(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.not_the_seller' });
      expect(await heldFor(MAKER)).toBe('100');
    });

    it('a stranger marking or confirming fiat matches a missing trade', async () => {
      const trade = await escrowedTrade('100');
      const missingId = '88888888-8888-4888-8888-888888888888';
      const shape = async (run: (id: string) => Promise<unknown>, id: string) => {
        try {
          await run(id);
          return null;
        } catch (e) {
          const err = e as P2pError;
          return { code: err.code, message: err.message.replaceAll(id, '<id>') };
        }
      };
      for (const run of [(id: string) => p2p.markFiatSent(id, OTHER), (id: string) => p2p.confirmFiatReceived(id, OTHER)]) {
        expect(await shape(run, trade.id)).toEqual(await shape(run, missingId));
      }
      expect(await heldFor(MAKER)).toBe('100');
    });
  });
});
