import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus, type Envelope, type EventName, type Payload, type PublishOptions } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, houseFees, userAvailable } from '@intafaced/ledger-client';
import { P2pService, P2pError } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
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

  });


  describe('HAPPY PATH — lock, then release', () => {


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





  });


  describe('INVARIANT: no path releases to both parties', () => {



    it('makes the double resolution unrepresentable in the database', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      await expect(sql`UPDATE p2p.p2p_trades SET resolution = 'refunded' WHERE id = ${trade.id}`).rejects.toThrow(/terminal decision/);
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

  });


  describe('TIMEOUTS — an abandoned trade always resolves, and a disputed one never does', () => {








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
        for (let i = 0; i < 100 && reached === undefined; i++) {
          if (secondPosted) reached = 'second_post';
          else {
            const [row] = await sql<
              { blocked: number }[]
            >`SELECT count(*)::int AS blocked FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%p2p_trades%'`;
            if (row?.blocked) reached = 'blocked';
          }
          if (!reached) await new Promise((resolve) => setTimeout(resolve, 10));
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


    it('credits a completion to both parties but samples only the seller (#10041)', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);

      expect(await p2p.reputationOf(MAKER)).toMatchObject({ completed: 1, releaseSamples: 1 });
      expect(await p2p.reputationOf(TAKER)).toMatchObject({ completed: 1, releaseSamples: 0, avgReleaseSecs: 0 });
    });

    it('the recount migration drops buyer samples written before #10041 and keeps the seller its own (#11896)', async () => {
      const trade = await escrowedTrade('100');
      await p2p.confirmFiatReceived(trade.id, MAKER);
      const seller = await p2p.reputationOf(MAKER);
      expect(seller.releaseSamples).toBe(1);

      await sql`
        UPDATE p2p.p2p_reputation
           SET release_samples = 10, total_release_secs = 100, avg_release_secs = 10,
               badges = ARRAY['first-trade', 'fast-release']::text[]
         WHERE user_id = ${TAKER}
      `;
      await sql`
        UPDATE p2p.p2p_reputation SET release_samples = 3, total_release_secs = 999999, avg_release_secs = 333333
         WHERE user_id = ${MAKER}
      `;

      const recount =
        readdirSync(drizzle)
          .filter((f) => f.endsWith('_p2p_reputation_seller_release_samples.sql'))
          .map((f) => readFileSync(join(drizzle, f), 'utf8'))
          .join('\n') || 'SELECT 1';
      await sql.unsafe(recount);

      expect(await p2p.reputationOf(TAKER)).toMatchObject({
        completed: 1,
        releaseSamples: 0,
        totalReleaseSecs: 0,
        avgReleaseSecs: 0,
        badges: ['first-trade'],
      });
      expect(await p2p.reputationOf(MAKER)).toEqual(seller);

      await sql.unsafe(recount);
      expect(await p2p.reputationOf(MAKER)).toEqual(seller);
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


    async function escrowedTradeUnderSwitch(): Promise<string> {
      p2p.setTradingEnabled(true);
      const trade = await escrowedTrade('50');
      p2p.setTradingEnabled(false);
      return trade.id;
    }
  });


  describe('errors', () => {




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
