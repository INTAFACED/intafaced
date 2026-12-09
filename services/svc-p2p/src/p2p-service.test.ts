import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, houseFees, userAvailable } from '@intafaced/ledger-client';
import { P2pService, P2pError } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import type { ReferencePriceSource } from './pricing.js';
import { p2pLedgerOver } from './ledger-client.js';

/**
 * svc-p2p ESCROW MONEY PATHS.
 *
 * Postgres is real, because the trade row / ledger interaction is exactly where
 * a stranded-funds bug would hide. The ledger is `MemoryLedger` — the reference
 * implementation the conformance suite proves equivalent to svc-ledger's
 * Postgres engine (§4.4) — so these tests are about svc-p2p's decisions and
 * ordering, not about the ledger.
 *
 * The standing assertion in almost every test is `totalsByAsset()` being zero.
 * Escrow is the one place where value sits between two owners, and a book that
 * does not close is a book where some of it went somewhere nobody asked for.
 *
 * Public `offers.create` still named-refuses until OWNER KMS (Q-p2p). This
 * file drives `P2pService` directly. Fixture rails here are not a live method
 * registry.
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

  /** A reference feed that can be switched off, for the floating-price cases. */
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
      feeBps: 100, // 1% — large enough that a mis-split is visible in a balance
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

  /**
   * A take now requires the SELLER to have somewhere the buyer can pay, and is
   * refused before any lock otherwise (`p2p.take_refused`). So every
   * account that ends up on the sell side of a trade in this file needs a
   * destination, in the currency that trade is priced in.
   *
   * The schema below is a FIXTURE, not a claim about any real payment scheme.
   * The registry ships empty precisely because what a market's rails require is
   * not this repo's knowledge to invent — a single opaque "account reference"
   * field is enough to exercise the escrow paths and asserts nothing about how
   * anyone's bank actually works.
   */
  async function seedPaymentRails() {
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Bank transfer (test fixture)',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });

    // Every fiat a sellOffer test may list — sell create requires a live destination.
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

  /** Put real value in a user's available balance so an escrow has something behind it. */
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

  /** The standing invariant: the book closes and replays identically. */
  async function expectBooksClosed() {
    expect(ledger.totalsByAsset()[ASSET] ?? '0').toBe('0');
    expect(ledger.reconcile()).toEqual({ ok: true });
    expect(ledger.verifyChain()).toEqual({ ok: true });
  }

  /** A standard sell offer: maker sells USDT for USD at 1.00, 10–500 per trade. */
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

  /** Age a trade past its deadline without waiting for a real clock. */
  async function expire(tradeId: string) {
    await sql`UPDATE p2p.p2p_trades SET deadline_at = now() - interval '1 hour' WHERE id = ${tradeId}`;
  }

  /** Funded seller + a taken trade, ready to release. */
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

  // ── Offers ────────────────────────────────────────────────────────────────

  // ── Happy path ────────────────────────────────────────────────────────────

  describe('HAPPY PATH — lock, then release', () => {
    // P-trade-orders-23 / J-p2p-01 #7: the seller is told once that the buyer marked the order paid.
    const fiatSentNotices = () => bus.published.filter((env) => env.subject === 'intafaced.p2p.trade_fiat.sent');
    const noticeOwed = async (tradeId: string) =>
      (await sql<Array<{ owed: boolean }>>`SELECT handed_at IS NULL AS owed FROM p2p.fiat_sent_notices WHERE trade_id = ${tradeId}`)[0]!
        .owed;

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

  // ── Cancel → refund ───────────────────────────────────────────────────────

  // ── Disputes ──────────────────────────────────────────────────────────────

  // ── The moderator queue, and the evidence in it ───────────────────────────

  // ── The invariants, tested to destruction ─────────────────────────────────

  // ── Timeouts ──────────────────────────────────────────────────────────────

  // ── The settlement sweep — decided, but not yet posted ────────────────────

  describe('DECIDE THEN POST — a decision is never lost', () => {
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

  // ── Reputation ────────────────────────────────────────────────────────────

  describe('REPUTATION → the one XP graph (§6.2 → §4.1)', () => {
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

      // The rows as the old code left them: the buyer holds ten fast samples and the badge they earned, and the seller's
      // counters hold buyer-side samples on top of its own.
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

      // Found by name, so on code without the migration nothing runs and the expectations below fail on their own.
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

      // Running it again changes nothing.
      await sql.unsafe(recount);
      expect(await p2p.reputationOf(MAKER)).toEqual(seller);
    });
  });

  // ── Doctrine ──────────────────────────────────────────────────────────────

  // ── Kill-switch ───────────────────────────────────────────────────────────

  // ── The full mixed run ────────────────────────────────────────────────────
});
