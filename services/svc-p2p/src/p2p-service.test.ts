import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { P2pService, P2pError } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { testDeals } from './testing/contract-deals.js';
import type { ReferencePriceSource } from './pricing.js';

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
    it('lets only the maker close an offer', async () => {
      const offer = await sellOffer();
      await expect(p2p.closeOffer(offer.id, OTHER)).rejects.toMatchObject({ code: 'p2p.not_a_party' });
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
  });

  describe('an order that goes well', () => {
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

      it('only the buyer reminds; a stranger is told the order does not exist', async () => {
        remindingService();
        const trade = await paid();
        await later(trade.id, WAIT);
        await expect(p2p.remindSeller(trade.id, MAKER)).rejects.toMatchObject({ code: 'p2p.not_the_buyer' });
        await expect(p2p.remindSeller(trade.id, crypto.randomUUID())).rejects.toMatchObject({ code: 'p2p.trade_not_found' });
        expect(reminders()).toHaveLength(0);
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
  });

  describe('cancelling', () => {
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
  });

  describe('DISPUTES — a moderator resolves to release OR refund, never neither', () => {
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
  });

  describe('dispute evidence', () => {
    async function disputedTrade(evidence?: readonly unknown[], opener = TAKER) {
      const trade = await escrowedTrade('100');
      await deals.disputed(trade.id, opener);
      if (evidence) await p2p.appendDisputeEvidence({ tradeId: trade.id, actorId: opener, evidence });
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
      expect(await heldFor(MAKER)).toBe('100');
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
  });

  describe('INVARIANT: no path releases to both parties', () => {
    it('makes the double resolution unrepresentable in the database', async () => {
      const trade = await escrowedTrade('100');
      await deals.released(trade.id);

      await expect(sql`UPDATE p2p.p2p_trades SET resolution = 'refunded' WHERE id = ${trade.id}`).rejects.toThrow(/terminal decision/);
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

    it('rejects a maker taking their own offer', async () => {
      const offer = await sellOffer();
      await expect(
        deals.order({ offerId: offer.id, takerId: MAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() }),
      ).rejects.toMatchObject({
        code: 'p2p.self_trade',
      });
      expect(await heldFor(MAKER)).toBe('0');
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
