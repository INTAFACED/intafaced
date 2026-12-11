import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import { P2pService, P2pError } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import type { ReferencePriceSource } from './pricing.js';
import { p2pLedgerOver } from './ledger-client.js';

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

  describe('HAPPY PATH — lock, then release', () => {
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
});
