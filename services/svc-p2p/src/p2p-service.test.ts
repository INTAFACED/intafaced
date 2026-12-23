import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus, type Envelope, type EventName, type Payload, type PublishOptions } from '@intafaced/events';
import {
  MemoryLedger,
  formatAmount,
  parseAmount as amt,
  recipes,
  houseFees,
  userAvailable,
  tradeEscrowAccount,
} from '@intafaced/ledger-client';
import {
  P2pService,
  P2pError,
  assertOfferListLimit,
  assertDisputeListLimit,
  assertLateSettlementsListLimit,
  assertTradeListLimit,
  assertSweepSettlementsLimit,
  assertSweepDeadlinesLimit,
} from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { TradeStateError } from './state.js';
import type { ReferencePriceSource } from './pricing.js';
import { p2pLedgerOver } from './ledger-client.js';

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
  let ledger!: MemoryLedger;
  let bus!: MemoryEventBus;
  let p2p!: P2pService;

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

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({
        userId,
        assetId: ASSET,
        amount: amt(amount),
        rail: 'test',
        railRef: `${userId}:${amount}:${crypto.randomUUID()}`,
      }),
    );
  }

  const availableOf = async (userId: string) => formatAmount((await ledger.balance(userAvailable(userId, ASSET))).amount);
  const escrowOf = async (userId: string) => {
    const all = await ledger.balances('user', userId);
    const total = all.filter((b) => b.account.kind === 'escrow' && b.account.assetId === ASSET).reduce((acc, b) => acc + b.amount, 0n);
    return formatAmount(total);
  };
  const houseOf = async () => formatAmount((await ledger.balance(houseFees('p2p', ASSET))).amount);

  async function expectBooksClosed() {
    expect(ledger.totalsByAsset()[ASSET] ?? '0').toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  }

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

  async function escrowedTrade(amount = '100') {
    await fund(MAKER, '1000');
    const offer = await sellOffer();
    return p2p.takeOffer({
      offerId: offer.id,
      takerId: TAKER,
      amount: amt(amount),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
    });
  }

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    reference = { price: '1' };
    p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, options);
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
      await fund(MAKER, '1000');
      const offer = await sellOffer({ minAmt: amt('400'), maxAmt: amt('500'), totalAmt: amt('500') });

      expect(await p2p.listOffers({ asset: ASSET, limit: 50 })).toHaveLength(1);
      await p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('450'), method: 'sepa', tradeId: crypto.randomUUID() });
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
      await fund(MAKER, '1000');
      const offer = await sellOffer({ totalAmt: amt('500'), maxAmt: amt('200') });
      const trade = await p2p.takeOffer({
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
        p2p.takeOffer({ offerId: offer.id, takerId: OTHER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.offer_not_active',
      });

      await p2p.confirmFiatReceived(trade.id, MAKER);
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
      const gated = new P2pService(sql, p2pLedgerOver(ledger), bus, {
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
      const gated = new P2pService(sql, p2pLedgerOver(ledger), bus, {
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
      const gated = new P2pService(sql, p2pLedgerOver(ledger), bus, {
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

  describe('HAPPY PATH — lock, then release', () => {
    it('locks the seller’s asset into escrow on take', async () => {
      const trade = await escrowedTrade('100');

      expect(trade.status).toBe('escrowed');
      expect(await availableOf(MAKER)).toBe('900');
      expect(await escrowOf(MAKER)).toBe('100');
      expect(await availableOf(TAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('prices the fiat leg and freezes it on the trade', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer({ price: amt('0.985') });
      const trade = await p2p.takeOffer({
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
      const marked = await p2p.markFiatSent(trade.id, TAKER);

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
        p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, reminders: policy });
        return p2p;
      };
      const later = async (tradeId: string, seconds: number) => {
        await sql`UPDATE p2p.p2p_trades SET fiat_sent_at = fiat_sent_at - make_interval(secs => ${seconds}) WHERE id = ${tradeId}`;
        await sql`UPDATE p2p.trade_reminders SET reminded_at = reminded_at - make_interval(secs => ${seconds}) WHERE trade_id = ${tradeId}`;
      };
      const paid = async () => {
        const trade = await escrowedTrade('100');
        return p2p.markFiatSent(trade.id, TAKER);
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
        await p2p.confirmFiatReceived(trade.id, MAKER);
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
        await p2p.confirmFiatReceived(other.id, MAKER);
        expect(await p2p.sweepReminders(100)).toEqual({ sent: 0, failures: [] });
        expect(reminders().filter((env) => (env.payload as { tradeId: string }).tradeId === other.id)).toHaveLength(0);
      });
    });

    describe('amount mismatch reports', () => {
      const reporting = (toleranceBps: number | null = 50) => {
        p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, mismatchToleranceBps: toleranceBps });
        return p2p;
      };
      const paid = async () => {
        const trade = await escrowedTrade('100');
        return p2p.markFiatSent(trade.id, TAKER);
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
        expect((await p2p.confirmFiatReceived(trade.id, MAKER)).status).toBe('released');
      });

      it('outside the band the order stays paid and nothing is released', async () => {
        reporting(50);
        const trade = await paid();
        const report = await p2p.reportMismatch(trade.id, MAKER, { kind: 'under', amountReceived: trade.fiatAmount / 2n });
        expect(report.classification).toBe('outside_tolerance');
        const after = await p2p.getTrade(trade.id);
        expect(after.status).toBe('fiat_sent');
        expect(after.resolution).toBeNull();
        expect((await ledger.balance(tradeEscrowAccount(MAKER, ASSET, trade.id))).amount).toBe(trade.amount);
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
        await p2p.confirmFiatReceived(trade.id, MAKER);
        await expect(p2p.reportMismatch(trade.id, MAKER, half)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });
        expect(await rows(trade.id)).toHaveLength(0);
      });
    });

    describe('payment validation through a bank rail', () => {
      type Confirmation = { confirmationId: string; currency: string; amount: bigint; reference: string } | null;
      const testRail = (answer: (tradeId: string) => Confirmation, methods = ['sepa']) => ({
        methods: new Set(methods),
        confirmation: async (order: { tradeId: string }) => answer(order.tradeId),
      });
      const railService = (rail: ReturnType<typeof testRail> | null) => {
        p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, paymentRail: rail });
        return p2p;
      };
      const paid = async () => {
        const trade = await escrowedTrade('100');
        return p2p.markFiatSent(trade.id, TAKER);
      };
      const exact = (trade: { id: string; fiatCurrency: string; fiatAmount: bigint }) => ({
        confirmationId: `TEST-${trade.id}`,
        currency: trade.fiatCurrency,
        amount: trade.fiatAmount,
        reference: trade.id,
      });
      const exceptions = async (tradeId: string) => sql`SELECT * FROM p2p.rail_exceptions WHERE trade_id = ${tradeId}`;

      it('with no rail refuses rail.bank and nothing moves', async () => {
        railService(null);
        const trade = await paid();
        expect(p2p.paymentValidationBlocker(trade)).toBe('rail.bank');
        await expect(p2p.validatePayment(trade.id, MAKER)).rejects.toMatchObject({ code: 'rail.bank' });
        expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');
      });

      it('refuses a method the rail does not validate, and a buyer or a stranger', async () => {
        railService(testRail(() => null, ['other-method']));
        const trade = await paid();
        expect(p2p.paymentValidationBlocker(trade)).toBe('p2p.method_not_rail_validated');
        await expect(p2p.validatePayment(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.method_not_rail_validated' });
        railService(testRail(() => null));
        await expect(p2p.validatePayment(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.not_the_seller' });
        await expect(p2p.validatePayment(trade.id, crypto.randomUUID())).rejects.toMatchObject({ code: 'p2p.trade_not_found' });
      });

      it('answers pending while nothing has arrived, and refuses before the order is marked paid', async () => {
        railService(testRail(() => null));
        const trade = await paid();
        expect((await p2p.validatePayment(trade.id, MAKER)).outcome).toBe('pending');
        expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');
        const escrowed = await escrowedTrade('100');
        await expect(p2p.validatePayment(escrowed.id, MAKER)).rejects.toMatchObject({ code: 'p2p.invalid_transition' });
      });

      it('an exact match releases once; a second check answers the same released order', async () => {
        const before = await availableOf(TAKER);
        let order: Awaited<ReturnType<typeof paid>> | undefined;
        railService(testRail(() => exact(order!)));
        order = await paid();
        const first = await p2p.validatePayment(order.id, MAKER);
        expect(first).toMatchObject({ outcome: 'released', trade: { status: 'released', resolution: 'released' } });
        const received = await availableOf(TAKER);
        expect(amt(received)).toBeGreaterThan(amt(before));
        const again = await p2p.validatePayment(order.id, MAKER);
        expect(again.outcome).toBe('released');
        expect(await availableOf(TAKER)).toBe(received);
      });

      it('a release by hand at the same moment posts once', async () => {
        const before = await availableOf(TAKER);
        let order: Awaited<ReturnType<typeof paid>> | undefined;
        railService(testRail(() => exact(order!)));
        order = await paid();
        const [byRail, byHand] = await Promise.allSettled([p2p.validatePayment(order.id, MAKER), p2p.confirmFiatReceived(order.id, MAKER)]);
        expect(byRail.status === 'fulfilled' || byHand.status === 'fulfilled').toBe(true);
        expect((await p2p.getTrade(order.id)).status).toBe('released');
        const once = amt(await availableOf(TAKER)) - amt(before);
        const settled = await p2p.getTrade(order.id);
        expect(once).toBe(settled.amount - (settled.amount * BigInt(settled.feeBps)) / 10_000n);
      });

      it('a mismatch releases nothing and leaves one exception row per confirmation', async () => {
        let order: Awaited<ReturnType<typeof paid>> | undefined;
        railService(testRail(() => ({ ...exact(order!), amount: order!.fiatAmount - amt('1') })));
        order = await paid();
        await expect(p2p.validatePayment(order.id, MAKER)).rejects.toMatchObject({ code: 'p2p.rail_mismatch' });
        await expect(p2p.validatePayment(order.id, MAKER)).rejects.toMatchObject({ code: 'p2p.rail_mismatch' });
        expect((await p2p.getTrade(order.id)).status).toBe('fiat_sent');
        const rows = await exceptions(order.id);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ reason: 'amount', received_reference: order.id });

        let other: Awaited<ReturnType<typeof paid>> | undefined;
        railService(testRail(() => ({ ...exact(other!), confirmationId: `TEST-ref-${other!.id}`, reference: 'someone else' })));
        other = await paid();
        await expect(p2p.validatePayment(other.id, MAKER)).rejects.toMatchObject({ code: 'p2p.rail_mismatch' });
        expect((await exceptions(other.id))[0]).toMatchObject({ reason: 'reference' });
      });
    });

    it('still marks paid when the bus is down, and the sweep tells the seller on the next tick', async () => {
      bus = new BusFailingOnce('svc-p2p', 'p2pTradeFiatSent');
      p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, options);
      const trade = await escrowedTrade('100');

      const marked = await p2p.markFiatSent(trade.id, TAKER);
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
      p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, options);
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.confirmFiatReceived(trade.id, MAKER);

      expect(await p2p.sweepFiatSentNotices(100)).toEqual({ sent: 0, handed: [], failures: [] });
      expect(fiatSentNotices()).toHaveLength(0);
      const [row] = await sql<Array<{ handed: boolean; dropped: boolean }>>`
        SELECT handed_at IS NOT NULL AS handed, dropped_at IS NOT NULL AS dropped FROM p2p.fiat_sent_notices WHERE trade_id = ${trade.id}
      `;
      expect(row).toEqual({ handed: false, dropped: true });
      await expect(p2p.sweepFiatSentNotices(undefined)).rejects.toMatchObject({ code: 'p2p.sweep_settlements_limit_unset' });
      await expectBooksClosed();
    });

    it('releases to the buyer, pays the house its fee, and closes the books', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      const released = await p2p.confirmFiatReceived(trade.id, MAKER);

      expect(released.status).toBe('released');
      expect(released.resolution).toBe('released');
      expect(released.settledAt).not.toBeNull();

      expect(await availableOf(TAKER)).toBe('99');
      expect(await houseOf()).toBe('1');
      expect(await escrowOf(MAKER)).toBe('0');
      expect(await availableOf(MAKER)).toBe('900');

      await expectBooksClosed();
    });

    it('takes the fee out of the escrowed amount, never from a second post', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      const buyer = amt(await availableOf(TAKER));
      const house = amt(await houseOf());
      expect(buyer + house).toBe(amt('100'));
    });

    it('lets the seller release straight from escrowed', async () => {
      const trade = await escrowedTrade('100');
      const released = await p2p.confirmFiatReceived(trade.id, MAKER);
      expect(released.status).toBe('released');
      expect(await availableOf(TAKER)).toBe('99');
    });

    it('emits escrow locked and released', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      expect(bus.emitted('p2pEscrowLocked')[0]?.payload).toMatchObject({ tradeId: trade.id, amount: '100' });
      expect(bus.emitted('p2pEscrowReleased')[0]?.payload).toMatchObject({ tradeId: trade.id, amount: '100', fee: '1' });
    });

    it('works with a zero fee — no fee entry rather than a zero-amount entry', async () => {
      const noFee = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, feeBps: 0 });
      await fund(MAKER, '1000');
      const offer = await noFee.createOffer({
        makerId: MAKER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods: ['sepa'],
      });
      const trade = await noFee.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await noFee.confirmFiatReceived(trade.id, MAKER);

      expect(await availableOf(TAKER)).toBe('100');
      expect(await houseOf()).toBe('0');
      await expectBooksClosed();
    });

    it('escrows the TAKER on a buy offer', async () => {
      await fund(TAKER, '1000');
      const offer = await p2p.createOffer({
        makerId: MAKER,
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods: ['sepa'],
      });
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      expect(trade.sellerId).toBe(TAKER);
      expect(trade.buyerId).toBe(MAKER);
      expect(await escrowOf(TAKER)).toBe('100');

      await p2p.confirmFiatReceived(trade.id, TAKER);
      expect(await availableOf(MAKER)).toBe('99');
      await expectBooksClosed();
    });

    it('refuses a TAKER selling into a buy offer from a short balance with their own figures, and holds nothing (J-p2p-02 #2)', async () => {
      await fund(TAKER, '30');
      const offer = await p2p.createOffer({
        makerId: MAKER,
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('500'),
        methods: ['sepa'],
      });
      const tradeId = crypto.randomUUID();
      const refused = await p2p
        .takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })
        .catch((error: unknown) => error);

      expect(refused).toBeInstanceOf(P2pError);
      expect(refused).toMatchObject({ code: 'p2p.insufficient_balance', limit: { until: null, available: '30', shortBy: '70' } });
      expect((await p2p.getTrade(tradeId)).resolution).toBe('voided');
      expect(await availableOf(TAKER)).toBe('30');
      expect(await escrowOf(TAKER)).toBe('0');
      await expectBooksClosed();
    });
  });

  describe('CANCEL — full refund, seller made whole', () => {
    it('returns every unit to the seller', async () => {
      const trade = await escrowedTrade('250');
      expect(await escrowOf(MAKER)).toBe('250');

      const cancelled = await p2p.cancelTrade(trade.id, TAKER, 'changed_mind');

      expect(cancelled.status).toBe('cancelled');
      expect(cancelled.resolution).toBe('refunded');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      expect(await houseOf()).toBe('0');
      await expectBooksClosed();
    });

    it('hands the liquidity back to the offer', async () => {
      const trade = await escrowedTrade('250');
      expect(formatAmount((await p2p.getOffer(trade.offerId)).remainingAmt)).toBe('250');

      await p2p.cancelTrade(trade.id, TAKER);
      expect(formatAmount((await p2p.getOffer(trade.offerId)).remainingAmt)).toBe('500');
    });

    it('lets either party cancel before the buyer claims to have paid', async () => {
      const a = await escrowedTrade('100');
      await expect(p2p.cancelTrade(a.id, MAKER)).resolves.toMatchObject({ resolution: 'refunded' });

      const offer = await sellOffer();
      const b = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await expect(p2p.cancelTrade(b.id, TAKER)).resolves.toMatchObject({ resolution: 'refunded' });
      await expectBooksClosed();
    });

    it('refuses to let the BUYER cancel after declaring the fiat sent', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);

      await expect(p2p.cancelTrade(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.not_the_seller' });
      expect(await escrowOf(MAKER)).toBe('100');
    });

    it('refuses to let the SELLER cancel after the buyer declared the fiat sent; the way out is a dispute', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);

      await expect(p2p.cancelTrade(trade.id, MAKER, 'payment_never_arrived')).rejects.toMatchObject({ code: 'p2p.cancel_after_paid' });
      expect(await escrowOf(MAKER)).toBe('100');
      expect(await availableOf(MAKER)).toBe('900');
      expect((await p2p.getTrade(trade.id)).status).toBe('fiat_sent');

      await p2p.openDispute({ tradeId: trade.id, openedBy: MAKER, reason: 'payment_never_arrived' });
      expect((await p2p.getTrade(trade.id)).status).toBe('disputed');
      expect(await escrowOf(MAKER)).toBe('100');
      await expectBooksClosed();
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
      expect(await escrowOf(MAKER)).toBe('100');
    });

    it('a stranger cancel echoes the caller id spelling, same as a miss', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const stored = 'abcdabcd-abcd-4abc-8abc-abcdabcdabcd';
      await p2p.takeOffer({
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
      expect(await escrowOf(MAKER)).toBe('100');
    });
  });

  describe('DISPUTES — a moderator resolves to release OR refund, never neither', () => {
    it('holds the escrow while a dispute is open', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'seller unresponsive' });

      expect((await p2p.getTrade(trade.id)).status).toBe('disputed');
      expect(await escrowOf(MAKER)).toBe('100');
      expect(await availableOf(TAKER)).toBe('0');
    });

    it('resolves to RELEASE — buyer receives, house takes its fee', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'paid, not released' });

      const resolved = await p2p.resolveDispute({
        tradeId: trade.id,
        moderatorId: MODERATOR,
        resolution: 'release',
        notes: 'bank statement matches',
      });

      expect(resolved.status).toBe('released');
      expect(await availableOf(TAKER)).toBe('99');
      expect(await houseOf()).toBe('1');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('resolves to REFUND — seller made whole', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.openDispute({ tradeId: trade.id, openedBy: MAKER, reason: 'no payment received' });

      const resolved = await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' });

      expect(resolved.status).toBe('cancelled');
      expect(resolved.resolution).toBe('refunded');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await availableOf(TAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('RECORDS THE DECISION BEFORE THE LEDGER POST', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });

      const rows = await sql<Array<{ created_at: Date; escrowed_at: Date; resolved_at: Date; settled_at: Date }>>`
        SELECT created_at, escrowed_at, resolved_at, settled_at FROM p2p.p2p_trades WHERE id = ${trade.id}
      `;
      expect(rows[0]!.resolved_at.getTime()).toBeLessThanOrEqual(rows[0]!.settled_at.getTime());

      const { created_at, escrowed_at, resolved_at, settled_at } = rows[0]!;
      expect(created_at.getTime()).toBeLessThanOrEqual(escrowed_at.getTime());
      expect(escrowed_at.getTime()).toBeLessThanOrEqual(resolved_at.getTime());
      expect(resolved_at.getTime()).toBeLessThanOrEqual(settled_at.getTime());

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute).toMatchObject({
        status: 'resolved',
        moderatorId: MODERATOR,
        resolution: 'release',
        openedVia: 'party',
        resolutionNotes: null,
      });
      expect(dispute.resolvedAt).not.toBeNull();

      expect(dispute.resolvedAt!.getTime()).toBe(resolved_at.getTime());
    });

    it('refuses a second dispute on the same trade', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'first' });
      await expect(p2p.openDispute({ tradeId: trade.id, openedBy: MAKER, reason: 'second' })).rejects.toBeInstanceOf(TradeStateError);
    });

    it('refuses cancel once a dispute is open — moderator owns the terminal, not either party', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'stuck' });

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
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'stuck' });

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
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });

      await expect(p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' })).rejects.toMatchObject({
        code: 'p2p.dispute_already_resolved',
      });

      expect(await availableOf(TAKER)).toBe('99');
      expect(await availableOf(MAKER)).toBe('900');
      await expectBooksClosed();
    });

    it('lets only a party open a dispute', async () => {
      const trade = await escrowedTrade('100');
      const missingId = '88888888-8888-4888-8888-888888888888';
      const shape = async (id: string) => {
        try {
          await p2p.openDispute({ tradeId: id, openedBy: OTHER, reason: 'nosy' });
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
      const dispute = await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'seller unresponsive' });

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

      const dispute = await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      expect(dispute.chatThreadId).toBe(existing);
      expect((await p2p.getTrade(trade.id)).chatThreadId).toBe(existing);
    });

    it('refuses a dispute on a trade with nothing in escrow', async () => {
      const offer = await sellOffer();
      await expect(
        p2p.takeOffer({
          offerId: offer.id,
          takerId: TAKER,
          amount: amt('100'),
          method: 'sepa',
          tradeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        }),
      ).rejects.toThrow();

      await expect(
        p2p.openDispute({ tradeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', openedBy: TAKER, reason: 'x' }),
      ).rejects.toBeInstanceOf(TradeStateError);
    });

    it('records the loser of the dispute on their reputation', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'release' });

      expect((await p2p.reputationOf(MAKER)).disputesLost).toBe(1);
      expect((await p2p.reputationOf(TAKER)).disputesLost).toBe(0);
    });

    it('keeps moderator notes on the dispute record after settle via ledger recipes', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'paid' });
      await p2p.resolveDispute({
        tradeId: trade.id,
        moderatorId: MODERATOR,
        resolution: 'release',
        notes: 'bank proof matches; seller silent',
      });

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute).toMatchObject({
        status: 'resolved',
        resolution: 'release',
        resolutionNotes: 'bank proof matches; seller silent',
        openedVia: 'party',
      });
      expect((await p2p.getTrade(trade.id)).status).toBe('released');
      expect(await availableOf(TAKER)).toBe('99');
    });
  });

  describe('the moderator queue', () => {
    async function disputedTrade(evidence?: readonly unknown[], opener = TAKER) {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({
        tradeId: trade.id,
        openedBy: opener,
        reason: 'nothing arrived',
        ...(evidence ? { evidence } : {}),
      });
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
      await p2p.resolveDispute({ tradeId: ruled.id, moderatorId: MODERATOR, resolution: 'refund' });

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
      await p2p.openDispute({
        tradeId: trade.id,
        openedBy: opener,
        reason: 'nothing arrived',
        ...(evidence ? { evidence } : {}),
      });
      return trade;
    }

    it('serialises evidence at all — it used to be write-only', async () => {
      const trade = await disputedTrade([{ kind: 'receipt', ref: 'BANK-1' }]);
      const dispute = await p2p.getDispute(trade.id);

      expect(dispute.evidence).toHaveLength(1);
      expect(dispute.evidence[0]).toMatchObject({ seq: 1, submittedBy: TAKER, item: { kind: 'receipt', ref: 'BANK-1' } });
      expect(dispute.evidence[0]!.submittedAt).toBeInstanceOf(Date);
    });

    it('attributes evidence filed at open, not just evidence appended later', async () => {
      const trade = await disputedTrade(['a', 'b'], MAKER);
      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.evidence.map((e) => e.submittedBy)).toEqual([MAKER, MAKER]);
      expect(dispute.evidence.map((e) => e.seq)).toEqual([1, 2]);
    });

    it('lets a party append evidence they obtained after opening', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await expire(trade.id);
      await p2p.sweepDeadlines(undefined, 100);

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
      expect(await escrowOf(MAKER)).toBe('100');
    });

    it('refuses evidence once the dispute has been ruled on', async () => {
      const trade = await disputedTrade();
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' });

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

  describe('INVARIANT: no path releases twice', () => {
    it('rejects a second release and moves value exactly once', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await p2p.confirmFiatReceived(trade.id, MAKER);

      await expect(p2p.confirmFiatReceived(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });

      expect(await availableOf(TAKER)).toBe('99');
      expect(await houseOf()).toBe('1');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('survives eight concurrent releases without double-paying', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);

      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          p2p
            .confirmFiatReceived(trade.id, MAKER)
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(await availableOf(TAKER)).toBe('99');
      await expectBooksClosed();
    });

    it('posts exactly one ledger transaction for the release', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);
      await p2p.settle(trade.id);

      const releases = ledger.journal().filter((tx) => tx.reason === 'p2p.escrow.release');
      expect(releases).toHaveLength(1);
      expect(await availableOf(TAKER)).toBe('99');
    });
  });

  describe('INVARIANT: no path releases to both parties', () => {
    it('refuses a refund after a release', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      await expect(p2p.cancelTrade(trade.id, TAKER)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });

      expect(await availableOf(TAKER)).toBe('99');
      expect(await availableOf(MAKER)).toBe('900');
      await expectBooksClosed();
    });

    it('refuses a release after a refund', async () => {
      const trade = await escrowedTrade('100');
      await p2p.cancelTrade(trade.id, TAKER);

      await expect(p2p.confirmFiatReceived(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });

      expect(await availableOf(MAKER)).toBe('1000');
      expect(await availableOf(TAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('lets a concurrent release and refund race produce exactly one winner', async () => {
      const trade = await escrowedTrade('100');

      const [release, refund] = await Promise.all([
        p2p
          .confirmFiatReceived(trade.id, MAKER)
          .then(() => 'ok' as const)
          .catch(() => 'rejected' as const),
        p2p
          .cancelTrade(trade.id, TAKER)
          .then(() => 'ok' as const)
          .catch(() => 'rejected' as const),
      ]);

      expect([release, refund].filter((r) => r === 'ok')).toHaveLength(1);

      const buyer = amt(await availableOf(TAKER));
      const seller = amt(await availableOf(MAKER));
      const house = amt(await houseOf());
      expect(buyer + seller + house).toBe(amt('1000'));
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('makes the double resolution unrepresentable in the database', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      await expect(sql`UPDATE p2p.p2p_trades SET resolution = 'refunded' WHERE id = ${trade.id}`).rejects.toThrow(/terminal decision/);
    });

    it('refuses a terminal trade a deadline, so the sweeper can never re-resolve it', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      await expect(sql`UPDATE p2p.p2p_trades SET deadline_at = now() WHERE id = ${trade.id}`).rejects.toThrow(
        /p2p_trades_terminal_has_no_deadline_ck/,
      );
    });
  });

  describe('INVARIANT: release requires an escrow that provably exists', () => {
    it('rejects a release on a trade that never escrowed', async () => {
      const offer = await sellOffer();
      const tradeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow();

      const trade = await p2p.getTrade(tradeId);
      expect(trade.status).toBe('cancelled');
      expect(trade.resolution).toBe('voided');

      await expect(p2p.confirmFiatReceived(tradeId, MAKER)).rejects.toMatchObject({ code: 'p2p.trade_terminal' });
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('posts NOTHING at all for a voided trade', async () => {
      const offer = await sellOffer();
      const tradeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow();

      expect(ledger.journal().filter((tx) => tx.module === 'p2p')).toHaveLength(0);
      await expectBooksClosed();
    });

    it('never refunds a never-locked trade out of ANOTHER trade’s escrow', async () => {
      await fund(MAKER, '100');
      const offerA = await sellOffer();
      const tradeA = await p2p.takeOffer({
        offerId: offerA.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      const offerB = await sellOffer();
      const tradeBId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      await expect(
        p2p.takeOffer({ offerId: offerB.id, takerId: OTHER, amount: amt('100'), method: 'sepa', tradeId: tradeBId }),
      ).rejects.toThrow();

      expect((await p2p.getTrade(tradeBId)).resolution).toBe('voided');
      expect(await escrowOf(MAKER)).toBe('100');

      await p2p.confirmFiatReceived(tradeA.id, MAKER);
      expect(await availableOf(TAKER)).toBe('99');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('rejects marking fiat sent on a trade with no escrow', async () => {
      const offer = await sellOffer();
      const tradeId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
      await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow();

      await expect(p2p.markFiatSent(tradeId, TAKER)).rejects.toBeInstanceOf(TradeStateError);
    });
  });

  describe('INVARIANT: bounds are enforced before any lock', () => {
    it('rejects more than the offer maximum and locks nothing', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer();

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('501'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.amount_above_max',
      });

      expect(await escrowOf(MAKER)).toBe('0');
      expect(await availableOf(MAKER)).toBe('10000');
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });

    it('rejects less than the offer minimum and locks nothing', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer();

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('9.99'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.amount_below_min',
      });

      expect(await escrowOf(MAKER)).toBe('0');
      expect(await sql`SELECT id FROM p2p.p2p_trades`).toHaveLength(0);
    });

    it('rejects more than the offer has left even when inside the per-trade max', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ maxAmt: amt('400'), totalAmt: amt('500') });
      await p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('400'), method: 'sepa', tradeId: crypto.randomUUID() });

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: OTHER, amount: amt('200'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.insufficient_offer_liquidity',
      });

      expect(await escrowOf(MAKER)).toBe('400');
    });

    it('rejects a maker taking their own offer', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer();
      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: MAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.self_trade',
      });
      expect(await escrowOf(MAKER)).toBe('0');
    });

    it('refuses a NEW offer that declares no payment methods', async () => {
      await expect(sellOffer({ methods: [] })).rejects.toMatchObject({ code: 'p2p.offer_methods_required' });
      await expect(sellOffer({ methods: undefined })).rejects.toMatchObject({ code: 'p2p.offer_methods_required' });
    });

    it('rejects a payment method the offer does not accept', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ methods: ['sepa'] });
      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'wise', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.take_refused',
      });
      expect(await escrowOf(MAKER)).toBe('0');
    });

    it('rejects a take against a closed offer', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer();
      await p2p.closeOffer(offer.id, MAKER);

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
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
      await fund(MAKER, '10000');
      const offer = await sellOffer({ priceType: 'float', price: amt('1.02') });
      reference.price = null;

      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.reference_price_unavailable',
      });

      expect(await escrowOf(MAKER)).toBe('0');
    });

    it('prices a floating offer off the reference when one is available', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ priceType: 'float', price: amt('1.02') });
      reference.price = '0.995';

      const trade = await p2p.takeOffer({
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
      await fund(MAKER, '10000');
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
          p2p
            .takeOffer({ offerId: offer.id, takerId, amount: amt('500'), method: 'sepa', tradeId: crypto.randomUUID() })
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(1);
      expect(await escrowOf(MAKER)).toBe('500');
      expect(await availableOf(MAKER)).toBe('9500');

      const trades = await sql<Array<{ status: string }>>`SELECT status FROM p2p.p2p_trades`;
      expect(trades).toHaveLength(1);
      expect(trades[0]!.status).toBe('escrowed');
      await expectBooksClosed();
    });

    it('splits an offer between concurrent takers without over-drawing it', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ minAmt: amt('100'), maxAmt: amt('100'), totalAmt: amt('300') });

      const takers = ['a', 'b', 'c', 'd', 'e'].map((s) => `${s}0000000-0000-4000-8000-000000000000`);
      const results = await Promise.all(
        takers.map((takerId) =>
          p2p
            .takeOffer({ offerId: offer.id, takerId, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() })
            .then(() => 'ok' as const)
            .catch(() => 'rejected' as const),
        ),
      );

      expect(results.filter((r) => r === 'ok')).toHaveLength(3);
      expect(await escrowOf(MAKER)).toBe('300');
      expect(formatAmount((await p2p.getOffer(offer.id)).remainingAmt)).toBe('0');
      await expectBooksClosed();
    });

    it('never lets the offer’s remaining amount go negative', async () => {
      await fund(MAKER, '100000');
      const offer = await sellOffer({ minAmt: amt('10'), maxAmt: amt('500'), totalAmt: amt('500') });

      await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          p2p
            .takeOffer({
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
      expect(await escrowOf(MAKER)).toBe(formatAmount(amt('500') - remaining));
      await expectBooksClosed();
    });
  });

  describe('TIMEOUTS — an abandoned trade always resolves, and a disputed one never does', () => {
    it('refunds an escrowed trade the buyer never paid for', async () => {
      const trade = await escrowedTrade('100');
      await expire(trade.id);

      const result = await p2p.sweepDeadlines(undefined, 100);
      expect(result).toMatchObject({ swept: 1, failed: 0, escalated: 0, failures: [] });

      const after = await p2p.getTrade(trade.id);
      expect(after.status).toBe('cancelled');
      expect(after.resolution).toBe('refunded');
      expect(after.resolutionReason).toBe('timeout.payment_window_elapsed');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('does NOT refund a trade the buyer declared paid for while the sweep was working', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const first = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      const second = await p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '2 hours' WHERE id = ${first.id}`;
      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour'  WHERE id = ${second.id}`;

      const post = ledger.post.bind(ledger);
      let fired = false;
      ledger.post = async (request) => {
        if (!fired && request.idempotencyKey === `p2p.escrow.refund:${first.id}`) {
          fired = true;
          await p2p.markFiatSent(second.id, OTHER);
        }
        return post(request);
      };

      await p2p.sweepDeadlines(undefined, 100);
      expect(fired).toBe(true);

      const after = await p2p.getTrade(second.id);
      expect(after.status).toBe('fiat_sent');
      expect(after.resolution).toBeNull();

      expect(await escrowOf(MAKER)).toBe('100');
      await expectBooksClosed();
    });

    it('does NOT auto-release a trade the buyer merely claimed to have paid for', async () => {
      const trade = await escrowedTrade('100');
      await p2p.markFiatSent(trade.id, TAKER);
      await expire(trade.id);

      await p2p.sweepDeadlines(undefined, 100);

      const after = await p2p.getTrade(trade.id);
      expect(after.status).toBe('disputed');
      expect(await availableOf(TAKER)).toBe('0');
      expect(await escrowOf(MAKER)).toBe('100');

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.status).toBe('open');
      expect(dispute.reason).toBe('timeout.seller_did_not_confirm');
      expect(dispute.openedVia).toBe('timeout');
      expect(dispute.openedBy).toBe(TAKER);
    });

    it('ESCALATES a dispute no moderator ruled on — and moves nothing', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      await expire(trade.id);

      const swept = await p2p.sweepDeadlines(undefined, 100);
      expect(swept).toMatchObject({ escalated: 1, swept: 0, failed: 0 });

      const after = await p2p.getTrade(trade.id);
      expect(after.status).toBe('disputed');
      expect(after.resolution).toBeNull();
      expect(await escrowOf(MAKER)).toBe('100');
      expect(await availableOf(MAKER)).toBe('900');
      expect(await availableOf(TAKER)).toBe('0');
      expect(bus.emitted('p2pDisputeResolved')).toHaveLength(0);

      const dispute = await p2p.getDispute(trade.id);
      expect(dispute.status).toBe('open');
      expect(dispute.escalations).toBe(1);
      expect(dispute.escalatedAt).not.toBeNull();
      await expectBooksClosed();
    });

    it('re-arms rather than resolving, so the live-deadline constraint still holds', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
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
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });

      for (let i = 1; i <= 5; i++) {
        await expire(trade.id);
        const swept = await p2p.sweepDeadlines(undefined, 100);
        expect(swept.escalated).toBe(1);
        expect((await p2p.getDispute(trade.id)).escalations).toBe(i);
      }

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
      expect(await escrowOf(MAKER)).toBe('100');
      await expectBooksClosed();
    });

    it('the DATABASE refuses to terminate a disputed escrow without an attributed human ruling', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });

      await expect(sql`
        UPDATE p2p.p2p_trades
           SET status = 'cancelled', resolution = 'refunded', resolution_reason = 'timeout.backstop',
               resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `).rejects.toThrow(/only on a human ruling/);

      await expect(sql`
        UPDATE p2p.p2p_disputes
           SET status = 'resolved', moderator_id = 'system:p2p-backstop', resolution = 'refund', resolved_at = now()
         WHERE trade_id = ${trade.id}
      `).rejects.toThrow(/p2p_disputes_moderator_is_a_person_ck/);

      await expect(sql`
        UPDATE p2p.p2p_trades
           SET status = 'cancelled', resolution = 'refunded', resolution_reason = 'timeout.backstop',
               resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `).rejects.toThrow(/only on a human ruling/);

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
    });

    it('the SERVICE refuses a ruling that is not attributed to a person, before the database has to', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });

      for (const notAPerson of ['system:p2p-backstop', 'System:p2p-backstop', 'automation:p2p', 'p2p-backstop', '']) {
        await expect(p2p.resolveDispute({ tradeId: trade.id, moderatorId: notAPerson, resolution: 'refund' })).rejects.toMatchObject({
          code: 'p2p.ruling_not_attributed',
        });
      }

      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
      expect((await p2p.getDispute(trade.id)).status).toBe('open');
      expect(await escrowOf(MAKER)).toBe('100');
    });

    it('re-drives a lock with a lost acknowledgement from the original immutable claim', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const tradeId = crypto.randomUUID();
      const originalPost = ledger.post.bind(ledger);
      let loseAck = true;
      ledger.post = async (request) => {
        const receipt = await originalPost(request);
        if (loseAck && request.idempotencyKey === `p2p.escrow.lock:${tradeId}`) {
          loseAck = false;
          throw new Error('lost lock acknowledgement');
        }
        return receipt;
      };
      await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow(
        'lost lock acknowledgement',
      );
      const trade = await p2p.getTrade(tradeId);
      expect(trade.status).toBe('created');
      expect(trade.escrowedAt).toBeNull();
      expect(await escrowOf(MAKER)).toBe('100');
      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${trade.id}`;

      await p2p.sweepDeadlines(undefined, 100);

      const after = await p2p.getTrade(trade.id);
      expect(after.status).toBe('cancelled');
      expect(after.resolution).toBe('refunded');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('voids a `created` trade whose lock never posted and never could', async () => {
      const offer = await sellOffer();
      const tradeId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
      await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow();

      const due = await sql`SELECT id FROM p2p.p2p_trades WHERE deadline_at IS NOT NULL`;
      expect(due).toHaveLength(0);
      expect((await p2p.getTrade(tradeId)).resolution).toBe('voided');
    });

    it('leaves terminal trades alone', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      const result = await p2p.sweepDeadlines(undefined, 100);
      expect(result.swept).toBe(0);
      expect(await availableOf(TAKER)).toBe('99');
    });

    it('emits an expiry event naming the state it timed out from', async () => {
      const trade = await escrowedTrade('100');
      await expire(trade.id);
      await p2p.sweepDeadlines(undefined, 100);

      expect(bus.emitted('p2pTradeExpired')[0]?.payload).toMatchObject({
        tradeId: trade.id,
        from: 'escrowed',
        outcome: 'refunded',
      });
    });

    it('says WHY a settlement failed instead of counting it and moving on', async () => {
      const trade = await escrowedTrade('100');

      const brokenLedger = {
        post: async () => {
          throw new Error('ledger unavailable');
        },
        balance: (account: Parameters<typeof ledger.balance>[0]) => ledger.balance(account),
        balances: (kind: string, id: string) => (ledger.balances as (k: string, i: string) => unknown)(kind, id),
      } as unknown as MemoryLedger;

      const breaking = new P2pService(sql, p2pLedgerOver(brokenLedger), bus, options);
      await expect(breaking.confirmFiatReceived(trade.id, MAKER)).rejects.toThrow('ledger unavailable');

      const result = await breaking.sweepSettlements(100);
      expect(result.settled).toBe(0);
      expect(result.failed).toBe(1);
      expect(result.failures).toHaveLength(1);
      expect(result.failures[0]).toMatchObject({ tradeId: trade.id, error: 'ledger unavailable' });

      expect((await p2p.getTrade(trade.id)).resolution).toBe('released');
      expect((await p2p.getTrade(trade.id)).settledAt).toBeNull();

      const late = await p2p.listLateSettlements(50);
      const lateRow = late.find((t) => t.tradeId === trade.id);
      expect(lateRow).toBeDefined();
      expect(lateRow!.ageSeconds).toBeGreaterThanOrEqual(0);
      expect(lateRow!.lastSettleError).toMatch(/ledger unavailable/);
      expect(lateRow!.lastSettleErrorAt).toBeInstanceOf(Date);

      expect((await p2p.sweepSettlements(100)).settled).toBe(1);
      expect(await p2p.listLateSettlements(100)).toEqual([]);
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

    it('refuses sweepSettlements without limit — never invents 100', async () => {
      await expect(p2p.sweepSettlements()).rejects.toMatchObject({
        code: 'p2p.sweep_settlements_limit_unset',
      });
      expect(assertSweepSettlementsLimit(100)).toBe(100);
      expect((await p2p.sweepSettlements(100)).settled).toBe(0);
    });

    it('refuses sweepDeadlines without limit — never invents 100', async () => {
      await expect(p2p.sweepDeadlines()).rejects.toMatchObject({
        code: 'p2p.sweep_deadlines_limit_unset',
      });
      expect(assertSweepDeadlinesLimit(100)).toBe(100);
      expect((await p2p.sweepDeadlines(undefined, 100)).swept).toBe(0);
    });

    it('names the trade and the guard when a timeout sweep is refused', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });

      const failure = await sql`
        UPDATE p2p.p2p_trades SET status = 'cancelled', resolution = 'refunded', resolution_reason = 'x',
                                  resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `.catch((e: unknown) => e as Error);

      expect((failure as Error).message).toMatch(/only on a human ruling/);
      expect((await p2p.getTrade(trade.id)).resolution).toBeNull();
    });

    it('keeps sweeping after one trade fails', async () => {
      const a = await escrowedTrade('100');
      const offer = await sellOffer();
      const b = await p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      await expire(a.id);
      await expire(b.id);

      const result = await p2p.sweepDeadlines(undefined, 100);
      expect(result.swept).toBe(2);
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });
  });

  describe('DECIDE THEN POST — a decision is never lost', () => {
    it('serializes a definitive lock failure against another newly funded re-drive', async () => {
      const offer = await sellOffer();
      const tradeId = crypto.randomUUID();
      const originalPost = ledger.post.bind(ledger);
      let signalFailure!: () => void;
      let releaseFailure!: () => void;
      let releaseSecond!: () => void;
      const failed = new Promise<void>((resolve) => {
        signalFailure = resolve;
      });
      const failureGate = new Promise<void>((resolve) => {
        releaseFailure = resolve;
      });
      const secondGate = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      let lockAttempts = 0;
      let secondPosted = false;
      ledger.post = async (request) => {
        if (request.idempotencyKey !== `p2p.escrow.lock:${tradeId}`) return originalPost(request);
        lockAttempts += 1;
        if (lockAttempts === 1) {
          try {
            return await originalPost(request);
          } catch (error) {
            signalFailure();
            await failureGate;
            throw error;
          }
        }
        const receipt = await originalPost(request);
        secondPosted = true;
        await secondGate;
        return receipt;
      };
      const taking = p2p
        .takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })
        .catch((error) => error);
      let cancelling: Promise<unknown> | undefined;
      try {
        await failed;
        await fund(MAKER, '1000');
        cancelling = p2p.cancelTrade(tradeId, MAKER).catch((error) => error);
        let reached: 'blocked' | 'second_post' | undefined;
        for (let i = 0; i < 2_000 && reached === undefined; i++) {
          if (secondPosted) reached = 'second_post';
          else {
            const [row] = await sql<
              { blocked: number }[]
            >`SELECT count(*)::int AS blocked FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%p2p_trades%'`;
            if (row?.blocked) reached = 'blocked';
          }
        }
        expect(reached).toBe('blocked');
        expect(lockAttempts).toBe(1);
      } finally {
        releaseFailure();
        releaseSecond();
        const failure = await taking;
        await cancelling;
        expect(failure).toBeInstanceOf(P2pError);
        expect(failure).toMatchObject({ code: 'p2p.offer_unfunded' });
        expect(failure).not.toHaveProperty('limit.available');
      }
      expect((await p2p.getTrade(tradeId)).resolution).toBe('voided');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('preserves the original lock intent when the SQL commit fails after the ledger acknowledges', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const tradeId = crypto.randomUUID();
      let lockAttempts = 0;
      const originalPost = ledger.post.bind(ledger);
      ledger.post = async (request) => {
        if (request.idempotencyKey === `p2p.escrow.lock:${tradeId}`) lockAttempts++;
        return originalPost(request);
      };
      await sql.unsafe(
        `CREATE FUNCTION p2p.fixture_reject_escrow_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'escrowed' THEN RAISE EXCEPTION 'fixture escrow SQL commit failed' USING ERRCODE = 'serialization_failure'; END IF; RETURN NEW; END $$`,
      );
      await sql.unsafe(
        `CREATE CONSTRAINT TRIGGER fixture_reject_escrow_commit AFTER UPDATE ON p2p.p2p_trades DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION p2p.fixture_reject_escrow_commit()`,
      );
      try {
        await expect(p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId })).rejects.toThrow(
          'fixture escrow SQL commit failed',
        );
        expect((await p2p.getTrade(tradeId)).status).toBe('created');
        expect((await p2p.getTrade(tradeId)).escrowedAt).toBeNull();
        expect(await escrowOf(MAKER)).toBe('100');
        expect(bus.emitted('p2pEscrowLocked')).toHaveLength(0);
        expect(lockAttempts).toBe(1);
        expect((await sql`SELECT escrow_lock_attempts::text AS attempts FROM p2p.p2p_trades WHERE id = ${tradeId}`)[0]?.attempts).toBe('1');
        expect(formatAmount((await p2p.getOffer(offer.id)).remainingAmt)).toBe('400');
      } finally {
        await sql.unsafe('DROP TRIGGER IF EXISTS fixture_reject_escrow_commit ON p2p.p2p_trades');
        await sql.unsafe('DROP FUNCTION IF EXISTS p2p.fixture_reject_escrow_commit()');
      }
      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${tradeId}`;
      await p2p.sweepDeadlines(undefined, 100);
      expect((await p2p.getTrade(tradeId)).resolution).toBe('refunded');
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      expect(ledger.journal().filter((tx) => tx.idempotencyKey === `p2p.escrow.lock:${tradeId}`)).toHaveLength(1);
      await expectBooksClosed();
    });

    it('replays the exact release after a committed post loses its acknowledgement', async () => {
      const trade = await escrowedTrade('100');
      const originalPost = ledger.post.bind(ledger);
      let loseAck = true;
      ledger.post = async (request) => {
        const receipt = await originalPost(request);
        if (loseAck && request.idempotencyKey === `p2p.escrow.release:${trade.id}`) {
          loseAck = false;
          throw new Error('lost release acknowledgement');
        }
        return receipt;
      };
      await expect(p2p.confirmFiatReceived(trade.id, MAKER)).rejects.toThrow('lost release acknowledgement');
      expect((await p2p.getTrade(trade.id)).settledAt).toBeNull();
      expect(await escrowOf(MAKER)).toBe('0');
      await expect(sql`UPDATE p2p.p2p_trades SET fee_bps = 0 WHERE id = ${trade.id}`).rejects.toThrow(/immutable original terms/);
      expect(await p2p.sweepSettlements(100)).toMatchObject({ settled: 1, failed: 0 });
      expect(await availableOf(TAKER)).toBe('99');
      expect(await houseOf()).toBe('1');
      expect(ledger.journal().filter((tx) => tx.idempotencyKey === `p2p.escrow.release:${trade.id}`)).toHaveLength(1);
      await expectBooksClosed();
    });

    it('preserves an ambiguous lock intent and refuses a changed duplicate take before posting', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const tradeId = crypto.randomUUID();
      const originalPost = ledger.post.bind(ledger);
      let ambiguous = true;
      let attempts = 0;
      ledger.post = async (request) => {
        if (request.idempotencyKey === `p2p.escrow.lock:${tradeId}`) {
          attempts += 1;
          if (ambiguous) {
            ambiguous = false;
            throw new Error('ledger outcome unknown');
          }
        }
        return originalPost(request);
      };
      const input = { offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId };
      await expect(p2p.takeOffer(input)).rejects.toThrow('ledger outcome unknown');
      await expect(p2p.takeOffer({ ...input, amount: amt('101') })).rejects.toMatchObject({ code: 'p2p.trade_exists' });
      await expect(p2p.takeOffer(input)).rejects.toMatchObject({ code: 'p2p.trade_exists' });
      expect(attempts).toBe(1);
      expect((await p2p.getTrade(tradeId)).amount).toBe(amt('100'));
      expect((await p2p.getOffer(offer.id)).remainingAmt).toBe(amt('400'));
      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${tradeId}`;
      expect(await p2p.sweepDeadlines(undefined, 100)).toMatchObject({ swept: 1 });
      expect(await availableOf(MAKER)).toBe('1000');
      expect(await escrowOf(MAKER)).toBe('0');
      await expectBooksClosed();
    });

    it('recognizes a replay after the first take used all liquidity', async () => {
      await fund(MAKER, '1000');
      const ad = await sellOffer({ totalAmt: amt('100'), maxAmt: amt('100') });
      const input = { offerId: ad.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() };

      expect(await p2p.takeOffer(input)).toMatchObject({ status: 'escrowed' });
      await expect(p2p.takeOffer(input)).rejects.toMatchObject({ code: 'p2p.trade_exists' });
      expect((await p2p.getOffer(ad.id)).remainingAmt).toBe(amt('0'));
    });

    it('recognizes a replay after the ad dropped the method the first take used', async () => {
      await fund(MAKER, '1000');
      await instruments.registerMethodSchema({
        methodId: 'swift',
        country: ANY_COUNTRY,
        label: 'Wire transfer (test fixture)',
        fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
      });
      await instruments.createInstrument({
        ownerId: MAKER,
        methodId: 'swift',
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'USD wire destination',
        details: { account_reference: 'ref-maker-wire' },
        instrumentId: crypto.randomUUID(),
      });
      const ad = await sellOffer({ methods: ['sepa', 'swift'] });
      const input = { offerId: ad.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() };

      expect(await p2p.takeOffer(input)).toMatchObject({ status: 'escrowed' });
      await p2p.updateOffer({ offerId: ad.id, makerId: MAKER, idempotencyKey: 'drop-sepa', methods: ['swift'] });
      await expect(p2p.takeOffer(input)).rejects.toMatchObject({ code: 'p2p.trade_exists' });
      expect((await p2p.getOffer(ad.id)).remainingAmt).toBe(amt('400'));
    });

    it('posts a resolution that was recorded but never settled', async () => {
      const trade = await escrowedTrade('100');

      await sql`
        UPDATE p2p.p2p_trades
           SET status = 'released', resolution = 'released', resolution_reason = 'seller.confirmed',
               resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `;

      expect(await escrowOf(MAKER)).toBe('100');
      const result = await p2p.sweepSettlements(100);

      expect(result).toMatchObject({ settled: 1, failed: 0, failures: [] });
      expect(await availableOf(TAKER)).toBe('99');
      expect(await houseOf()).toBe('1');
      expect(await escrowOf(MAKER)).toBe('0');
      expect((await p2p.getTrade(trade.id)).settledAt).not.toBeNull();
      await expectBooksClosed();
    });

    it('posts a refund that was recorded but never settled', async () => {
      const trade = await escrowedTrade('100');
      await sql`
        UPDATE p2p.p2p_trades
           SET status = 'cancelled', resolution = 'refunded', resolution_reason = 'buyer.cancelled',
               resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `;

      await p2p.sweepSettlements(100);
      expect(await availableOf(MAKER)).toBe('1000');
      await expectBooksClosed();
    });

    it('keeps a settlement on the work list until its events have actually gone out', async () => {
      const trade = await escrowedTrade('100');
      const flaky = new BusFailingOnce('svc-p2p', 'p2pEscrowReleased');
      const service = new P2pService(sql, p2pLedgerOver(ledger), flaky, options);

      await expect(service.confirmFiatReceived(trade.id, MAKER)).rejects.toThrow('bus unavailable');

      expect(await availableOf(TAKER)).toBe('99');

      expect((await service.sweepSettlements(100)).settled).toBe(1);

      expect(flaky.emitted('p2pEscrowReleased')).toHaveLength(1);
      expect(flaky.emitted('xpEarned')).toHaveLength(2);
      expect((await service.getTrade(trade.id)).settledAt).not.toBeNull();
      await expectBooksClosed();
    });

    it('is idempotent — a second sweep moves nothing', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      const again = await p2p.sweepSettlements(100);
      expect(again.settled).toBe(0);
      expect(await availableOf(TAKER)).toBe('99');
      await expectBooksClosed();
    });

    it('never leaves a decision unexecuted across a mixed run', async () => {
      const trades = [];
      await fund(MAKER, '10000');
      const offer = await sellOffer({ totalAmt: amt('500'), maxAmt: amt('100') });

      for (const taker of [TAKER, OTHER, MODERATOR]) {
        trades.push(
          await p2p.takeOffer({ offerId: offer.id, takerId: taker, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
        );
      }

      await p2p.confirmFiatReceived(trades[0]!.id, MAKER);
      await p2p.cancelTrade(trades[1]!.id, MAKER);
      await p2p.openDispute({ tradeId: trades[2]!.id, openedBy: MAKER, reason: 'x' });
      await p2p.resolveDispute({ tradeId: trades[2]!.id, moderatorId: MODERATOR, resolution: 'refund' });

      const pending = await sql`SELECT id FROM p2p.p2p_trades WHERE resolved_at IS NOT NULL AND settled_at IS NULL`;
      expect(pending).toHaveLength(0);
    });
  });

  describe('REPUTATION → the one XP graph (§6.2 → §4.1)', () => {
    it('counts a trade from escrow, not from take', async () => {
      const offer = await sellOffer();
      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toThrow();

      expect((await p2p.reputationOf(MAKER)).tradesTotal).toBe(0);
      expect((await p2p.reputationOf(TAKER)).tradesTotal).toBe(0);
    });

    it('records a completion for both parties and an average release time', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      const maker = await p2p.reputationOf(MAKER);
      expect(maker).toMatchObject({ tradesTotal: 1, completed: 1, completionRate: 1 });
      expect(maker.badges).toContain('first-trade');
      expect(maker.avgReleaseSecs).toBeGreaterThanOrEqual(0);

      expect(await p2p.reputationOf(TAKER)).toMatchObject({ tradesTotal: 1, completed: 1 });
    });

    it('credits a completion to both parties but samples only the seller (#10041)', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      expect(await p2p.reputationOf(MAKER)).toMatchObject({ completed: 1, releaseSamples: 1 });
      expect(await p2p.reputationOf(TAKER)).toMatchObject({ completed: 1, releaseSamples: 0, avgReleaseSecs: 0 });
    });

    it('samples only the seller of each trade, and a later trade leaves the first seller its own (#11896)', async () => {
      const first = await escrowedTrade('100');
      await p2p.confirmFiatReceived(first.id, MAKER);
      const seller = await p2p.reputationOf(MAKER);
      expect(seller.releaseSamples).toBe(1);
      expect(await p2p.reputationOf(TAKER)).toMatchObject({
        completed: 1,
        releaseSamples: 0,
        totalReleaseSecs: 0,
        avgReleaseSecs: 0,
        badges: ['first-trade'],
      });

      await fund(TAKER, '1000');
      const offer = await sellOffer({ makerId: TAKER });
      const second = await p2p.takeOffer({
        offerId: offer.id,
        takerId: MAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.confirmFiatReceived(second.id, TAKER);

      expect(await p2p.reputationOf(TAKER)).toMatchObject({ completed: 2, releaseSamples: 1 });
      expect(await p2p.reputationOf(MAKER)).toMatchObject({
        completed: 2,
        releaseSamples: 1,
        totalReleaseSecs: seller.totalReleaseSecs,
        avgReleaseSecs: seller.avgReleaseSecs,
      });
    });

    it('drops the completion rate on a cancel', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('500') });

      const a = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.confirmFiatReceived(a.id, MAKER);

      const b = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.cancelTrade(b.id, TAKER);

      expect(await p2p.reputationOf(MAKER)).toMatchObject({ tradesTotal: 2, completed: 1, cancelled: 1, completionRate: 0.5 });
    });

    it('emits xpEarned for both parties on release, keyed on the trade', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      const awards = bus.emitted('xpEarned');
      expect(awards).toHaveLength(2);
      expect(awards.map((a) => a.payload.userId).sort()).toEqual([MAKER, TAKER].sort());
      expect(awards.every((a) => a.payload.sourceModule === 'p2p')).toBe(true);
      expect(awards.map((a) => a.idempotencyKey).sort()).toEqual(
        [`p2p:trade.completed.seller:${trade.id}:${MAKER}`, `p2p:trade.completed.buyer:${trade.id}:${TAKER}`].sort(),
      );
    });

    it('emits a NEGATIVE xpEarned for the party who lost a dispute', async () => {
      const trade = await escrowedTrade('100');
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' });

      const loss = bus.emitted('xpEarned').find((e) => e.payload.action === 'dispute.lost');
      expect(loss?.payload.userId).toBe(TAKER);
      expect(loss?.payload.xpDelta).toBeLessThan(0);
    });

    it('emits no XP for a cancel — nothing was achieved and nothing was lost', async () => {
      const trade = await escrowedTrade('100');
      await p2p.cancelTrade(trade.id, TAKER);
      expect(bus.emitted('xpEarned')).toHaveLength(0);
    });

    it('shows an unknown trader as empty, not as flawless', async () => {
      const snapshot = await p2p.reputationOf('99999999-9999-4999-8999-999999999999');
      expect(snapshot).toMatchObject({ tradesTotal: 0, completed: 0, completionRate: 0 });
      expect(snapshot.badges).toEqual([]);
    });
  });

  describe('doctrine §0.6 — no balance outside the ledger', () => {
    it('agrees with the ledger about what is in escrow', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('500') });
      for (const taker of [TAKER, OTHER, MODERATOR]) {
        await p2p.takeOffer({ offerId: offer.id, takerId: taker, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });
      }

      expect(await p2p.escrowIntegrity()).toEqual({ ok: true });
      expect(await escrowOf(MAKER)).toBe('300');
    });

    it('flags equal-and-opposite per-trade drift that seller aggregation would hide', async () => {
      await fund(MAKER, '10000');
      const offer = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('500') });
      const a = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      const b = await p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      await ledger.post({
        idempotencyKey: `test.cross-trade-theft:out:${a.id}`,
        module: 'p2p',
        reason: 'test.cross_trade_theft',
        entries: [
          { account: tradeEscrowAccount(MAKER, ASSET, a.id), direction: 'credit', amount: amt('10') },
          { account: userAvailable(MAKER, ASSET), direction: 'debit', amount: amt('10') },
        ],
      });
      await ledger.post({
        idempotencyKey: `test.cross-trade-theft:in:${b.id}`,
        module: 'p2p',
        reason: 'test.cross_trade_theft',
        entries: [
          { account: userAvailable(MAKER, ASSET), direction: 'credit', amount: amt('10') },
          { account: tradeEscrowAccount(MAKER, ASSET, b.id), direction: 'debit', amount: amt('10') },
        ],
      });

      const result = await p2p.escrowIntegrity();
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error('unreachable');
      const byTrade = new Map(result.drift.map((d) => [d.tradeId, d]));
      expect(byTrade.get(a.id)).toMatchObject({ sellerId: MAKER, asset: ASSET, expected: '100', actual: '90' });
      expect(byTrade.get(b.id)).toMatchObject({ sellerId: MAKER, asset: ASSET, expected: '100', actual: '110' });
      expect(await escrowOf(MAKER)).toBe('200');
    });

    it('still agrees when a decision is recorded but not yet posted', async () => {
      const trade = await escrowedTrade('100');
      await sql`
        UPDATE p2p.p2p_trades
           SET status = 'released', resolution = 'released', resolution_reason = 'seller.confirmed',
               resolved_at = now(), deadline_at = NULL
         WHERE id = ${trade.id}
      `;

      expect(await p2p.escrowIntegrity()).toEqual({ ok: true });
      await p2p.sweepSettlements(100);
      expect(await p2p.escrowIntegrity()).toEqual({ ok: true });
    });

    it('holds no numeric balance of its own — `amount` never changes after take', async () => {
      const trade = await escrowedTrade('100');
      const before = await sql<Array<{ amount: string }>>`SELECT amount FROM p2p.p2p_trades WHERE id = ${trade.id}`;
      await p2p.confirmFiatReceived(trade.id, MAKER);
      const after = await sql<Array<{ amount: string }>>`SELECT amount FROM p2p.p2p_trades WHERE id = ${trade.id}`;

      expect(after[0]!.amount).toBe(before[0]!.amount);
    });
  });

  describe('fee_bps integrality', () => {
    it('refuses constructing a service with a fractional default fee', () => {
      expect(
        () =>
          new P2pService(sql, p2pLedgerOver(ledger), bus, {
            ...options,
            feeBps: 12.5 as number,
          }),
      ).toThrow(/fee_bps/);
    });

    it('stamps the service fee on every take — no per-call override', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      expect(trade.feeBps).toBe(100);
      const again = await p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      expect(again.feeBps).toBe(100);
    });
  });

  describe('release must be postable before any decision', () => {
    it('refuses a dust take when the fee would leave the buyer nothing', async () => {
      const dusty = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, feeBps: 30 });
      await fund(MAKER, '1000');
      const offer = await sellOffer({
        totalAmt: amt('1'),
        minAmt: 1n,
        maxAmt: amt('1'),
      });
      await expect(
        dusty.takeOffer({
          offerId: offer.id,
          takerId: TAKER,
          amount: 1n,
          method: 'sepa',
          tradeId: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({
        code: expect.stringMatching(/^p2p\.(release_unpostable|invalid_amount)$/),
      });
      expect(await escrowOf(MAKER)).toBe('0');
      expect(formatAmount((await p2p.getOffer(offer.id)).remainingAmt)).toBe('1');
    });

    it('still allows a one-unit take when the fee is zero', async () => {
      const noFee = new P2pService(sql, p2pLedgerOver(ledger), bus, { ...options, feeBps: 0 });
      await fund(MAKER, '1000');
      const offer = await sellOffer({
        totalAmt: amt('1'),
        minAmt: amt('1'),
        maxAmt: amt('1'),
      });
      const trade = await noFee.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('1'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      expect(trade.status).toBe('escrowed');
      await noFee.confirmFiatReceived(trade.id, MAKER);
      expect((await noFee.getTrade(trade.id)).status).toBe('released');
    });
  });

  describe('kill-switch', () => {
    it('stops new offers and new takes', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      p2p.setTradingEnabled(false);

      await expect(sellOffer()).rejects.toMatchObject({ code: 'p2p.trading_disabled' });
      await expect(
        p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.trading_disabled',
      });
    });

    it('NEVER stops settlement — an open escrow must still be able to resolve', async () => {
      const trade = await escrowedTrade('100');
      p2p.setTradingEnabled(false);

      await expect(p2p.confirmFiatReceived(trade.id, MAKER)).resolves.toMatchObject({ status: 'released' });
      expect(await availableOf(TAKER)).toBe('99');

      const other = await escrowedTradeUnderSwitch();
      await expect(p2p.cancelTrade(other, MAKER)).resolves.toMatchObject({ resolution: 'refunded' });
      await expectBooksClosed();
    });

    async function escrowedTradeUnderSwitch(): Promise<string> {
      p2p.setTradingEnabled(true);
      const trade = await escrowedTrade('50');
      p2p.setTradingEnabled(false);
      return trade.id;
    }
  });

  describe('MIXED RUN — reconcile stays clean end to end', () => {
    it('runs every branch against one book and closes it', async () => {
      await fund(MAKER, '5000');
      await fund(TAKER, '5000');

      const sell = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('5000') });
      const buy = await p2p.createOffer({
        makerId: TAKER,
        side: 'buy',
        asset: ASSET,
        fiatCurrency: 'EUR',
        priceType: 'fixed',
        price: amt('0.92'),
        minAmt: amt('10'),
        maxAmt: amt('100'),
        totalAmt: amt('1000'),
        methods: ['sepa'],
      });

      const take = (offerId: string, takerId: string) =>
        p2p.takeOffer({ offerId, takerId, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });

      const t1 = await take(sell.id, TAKER);
      await p2p.markFiatSent(t1.id, TAKER);
      await p2p.confirmFiatReceived(t1.id, MAKER);

      const t2 = await take(sell.id, TAKER);
      await p2p.cancelTrade(t2.id, TAKER);

      const t3 = await take(sell.id, OTHER);
      await p2p.markFiatSent(t3.id, OTHER);
      await p2p.openDispute({ tradeId: t3.id, openedBy: OTHER, reason: 'paid' });
      await p2p.resolveDispute({ tradeId: t3.id, moderatorId: MODERATOR, resolution: 'release' });

      const t4 = await take(sell.id, OTHER);
      await p2p.openDispute({ tradeId: t4.id, openedBy: MAKER, reason: 'never paid' });
      await p2p.resolveDispute({ tradeId: t4.id, moderatorId: MODERATOR, resolution: 'refund' });

      const t5 = await take(sell.id, OTHER);
      await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${t5.id}`;
      await p2p.sweepDeadlines(undefined, 100);

      const t6 = await take(buy.id, MAKER);
      await p2p.confirmFiatReceived(t6.id, MAKER);

      const broke = await p2p.createOffer({
        makerId: OTHER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: amt('1'),
        minAmt: amt('10'),
        maxAmt: amt('100'),
        methods: ['sepa'],
      });
      await expect(take(broke.id, TAKER)).rejects.toThrow();

      const open = await sql`SELECT id FROM p2p.p2p_trades WHERE resolution IS NULL`;
      expect(open).toHaveLength(0);
      const unsettled = await sql`SELECT id FROM p2p.p2p_trades WHERE settled_at IS NULL`;
      expect(unsettled).toHaveLength(0);

      expect(await escrowOf(MAKER)).toBe('0');
      expect(await escrowOf(TAKER)).toBe('0');
      expect(await escrowOf(OTHER)).toBe('0');

      expect(await p2p.escrowIntegrity()).toEqual({ ok: true });
      await expectBooksClosed();
    });

    it('conserves total value exactly across the mixed run', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer({ maxAmt: amt('100'), totalAmt: amt('1000') });

      const t1 = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      const t2 = await p2p.takeOffer({
        offerId: offer.id,
        takerId: OTHER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      const t3 = await p2p.takeOffer({
        offerId: offer.id,
        takerId: MODERATOR,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });

      await p2p.confirmFiatReceived(t1.id, MAKER);
      await p2p.cancelTrade(t2.id, OTHER);
      await p2p.openDispute({ tradeId: t3.id, openedBy: MODERATOR, reason: 'x' });
      await p2p.resolveDispute({ tradeId: t3.id, moderatorId: MODERATOR, resolution: 'release' });

      const total =
        amt(await availableOf(MAKER)) +
        amt(await availableOf(TAKER)) +
        amt(await availableOf(OTHER)) +
        amt(await availableOf(MODERATOR)) +
        amt(await houseOf()) +
        amt(await escrowOf(MAKER));

      expect(formatAmount(total)).toBe('1000');
      await expectBooksClosed();
    });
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
      expect(await escrowOf(MAKER)).toBe('100');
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
      expect(await escrowOf(MAKER)).toBe('100');
    });
  });
});
