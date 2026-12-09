import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes } from '@intafaced/ledger-client';
import { P2pService } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pErasure } from './erasure.js';
import { p2pLedgerOver } from './ledger-client.js';

/**
 * P2P EXPORT AND ERASURE — stage 1.
 *
 * Postgres is real because every claim here is about rows: what came back, what
 * is gone, and what is still there on purpose. The interesting assertions are
 * the LAST two in each test — an erase is only correct if you can also say what
 * it did not do.
 *
 * Public `offers.create` still named-refuses until OWNER KMS (Q-p2p). This
 * file drives `P2pService` + `P2pErasure` directly. Fixture rails here are
 * not a live method registry.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `p2p.*` SQL stays on `p2p`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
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
      `H8a: svc-p2p erasure is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

describe('p2p export and erasure', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let p2p: P2pService;
  let erasure: P2pErasure;
  let options!: {
    instruments: InstrumentService;
    feeBps: number;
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
      feeBps: 0,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    };
  }, 120_000);

  /**
   * A take is refused before any lock unless the SELLER holds a destination in
   * the trade's currency, so every seller here needs one.
   *
   * The schema is a FIXTURE and asserts nothing about how any real payment rail
   * works — the registry ships empty precisely because that is not this repo's
   * knowledge to invent.
   */
  async function seedPaymentRails() {
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Bank transfer (test fixture)',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });

    for (const ownerId of [MAKER, TAKER]) {
      await instruments.createInstrument({
        ownerId,
        methodId: 'sepa',
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'USD destination',
        details: { account_reference: `ref-${ownerId}` },
        instrumentId: crypto.randomUUID(),
      });
    }
  }

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({ userId, assetId: ASSET, amount: amt(amount), rail: 'test', railRef: `${userId}:${crypto.randomUUID()}` }),
    );
  }

  async function sellOffer() {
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
    });
  }

  /** The caller's own instrument id — the one `seedPaymentRails` gave them. */

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, options);
    erasure = new P2pErasure(sql);
    await seedPaymentRails();
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('export', () => {
    it('includes the disputes and the evidence filed about the caller', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'nothing arrived', evidence: [{ ref: 'R-1' }] });

      // The SELLER's export carries it: it is a record made ABOUT them, which
      // is the clearest case in this file for a subject-access request.
      const out = await erasure.exportFor(MAKER);
      expect(out.disputes).toHaveLength(1);
      expect(JSON.stringify(out.disputes)).toContain('R-1');
    });
  });

  describe('erase', () => {
    /**
     * THE REFUSAL, AND WHY IT IS THE RIGHT ANSWER.
     *
     * svc-ledger is holding this person's value. Deleting our copy of who it
     * belongs to and what should happen to it does not remove the money — it
     * removes the only record that can explain it, which is the stranded-funds
     * condition the whole service exists to prevent.
     */
    it('refuses while a trade is still holding escrow', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      await p2p.takeOffer({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });

      await expect(erasure.eraseFor(MAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });
      await expect(erasure.eraseFor(TAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });

      // And nothing was half-done on the way to refusing — including the
      // destination the buyer is mid-payment to.
      expect(await sql`SELECT user_id FROM p2p.p2p_reputation WHERE user_id = ${MAKER}`).toHaveLength(1);
      const snapshot = await sql`SELECT details FROM p2p.trade_payment_instruments WHERE owner_id = ${MAKER}`;
      expect(snapshot[0]!.details).not.toBeNull();
    });

    it('refuses while a decision is recorded but not yet settled — value that is LATE', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      // A real undecided-to-decided transition, before its ledger post.
      await sql`UPDATE p2p.p2p_trades SET status = 'released', resolution = 'released', resolution_reason = 'seller.confirmed', resolved_at = now(), deadline_at = null WHERE id = ${trade.id}`;

      await expect(erasure.eraseFor(MAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });
    });

    it('refuses while a dispute is open', async () => {
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x' });

      await expect(erasure.eraseFor(MAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });
    });

    /**
     * THE PART THAT MAKES IT HONEST.
     *
     * An erase that silently keeps half the record is worse than one that
     * refuses — the person believes something untrue and only discovers it in a
     * dispute. Every retained category is named, counted, and given a reason
     * that would survive being read out loud.
     */
    it('names, counts and explains everything it kept', async () => {
      // A real disputed trade, ruled on by a real moderator, then settled —
      // the only shape in which a dispute exists and nothing is live.
      await fund(MAKER, '1000');
      const offer = await sellOffer();
      const trade = await p2p.takeOffer({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await p2p.openDispute({ tradeId: trade.id, openedBy: TAKER, reason: 'x', evidence: [{ ref: 'R-1' }] });
      await p2p.resolveDispute({ tradeId: trade.id, moderatorId: MODERATOR, resolution: 'refund' });

      const report = await erasure.eraseFor(MAKER);
      const categories = report.retained.map((r) => r.category);

      expect(categories).toContain('settled trades');
      expect(categories).toContain('disputes and their evidence');
      expect(categories).toContain('offers (traded against)');
      expect(categories).toContain('payment instrument records, without their details');

      // Every reason is a real sentence, not the word "compliance".
      for (const line of report.retained) {
        expect(line.rows).toBeGreaterThan(0);
        expect(line.reason!.length).toBeGreaterThan(40);
        expect(line.reason!.toLowerCase()).not.toBe('compliance');
      }

      // The rows really are still there — the manifest is not a story.
      expect(await sql`SELECT id FROM p2p.p2p_trades WHERE id = ${trade.id}`).toHaveLength(1);
      expect(await sql`SELECT id FROM p2p.p2p_disputes WHERE trade_id = ${trade.id}`).toHaveLength(1);
    });
  });
});
