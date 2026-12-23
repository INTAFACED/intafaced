import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { describe, expect, it, beforeAll, beforeEach, afterAll } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pErasure } from './erasure.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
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

describe('svc-p2p erasure PG-hard (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('p2p export and erasure', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;
  let bus: MemoryEventBus;
  let p2p: P2pService;
  const deals = testDeals(() => p2p);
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

  async function completedTrade() {
    const offer = await sellOffer();
    const trade = await deals.take({
      offerId: offer.id,
      takerId: TAKER,
      amount: amt('100'),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
    });
    await deals.released(trade.id);
    return { offer, trade };
  }

  beforeEach(async () => {
    await db!.truncateAll();
    bus = new MemoryEventBus('svc-p2p');
    p2p = new P2pService(sql, bus, options);
    erasure = new P2pErasure(sql);
    await seedPaymentRails();
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('erase', () => {
    it('refuses while a trade is still holding escrow', async () => {
      const offer = await sellOffer();
      await deals.take({ offerId: offer.id, takerId: TAKER, amount: amt('100'), method: 'sepa', tradeId: crypto.randomUUID() });

      await expect(erasure.eraseFor(MAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });
      await expect(erasure.eraseFor(TAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });

      expect(await sql`SELECT user_id FROM p2p.p2p_reputation WHERE user_id = ${MAKER}`).toHaveLength(1);
      const snapshot = await sql`SELECT details FROM p2p.trade_payment_instruments WHERE owner_id = ${MAKER}`;
      expect(snapshot[0]!.details).not.toBeNull();
    });

    it('refuses while a decision is recorded but not yet settled — value that is LATE', async () => {
      const offer = await sellOffer();
      const trade = await deals.take({
        offerId: offer.id,
        takerId: TAKER,
        amount: amt('100'),
        method: 'sepa',
        tradeId: crypto.randomUUID(),
      });
      await sql`UPDATE p2p.p2p_trades SET status = 'released', resolution = 'released', resolution_reason = 'seller.confirmed', resolved_at = now(), deadline_at = null WHERE id = ${trade.id}`;

      await expect(erasure.eraseFor(MAKER)).rejects.toMatchObject({ code: 'p2p.erase_blocked' });
    });

    it('erases the account details, and the destination frozen onto the caller’s own trades', async () => {
      await completedTrade();

      await erasure.eraseFor(MAKER);

      const own = await sql`SELECT status, details, fingerprint FROM p2p.payment_instruments WHERE owner_id = ${MAKER}`;
      expect(own).toHaveLength(1);
      expect(own[0]!.status).toBe('removed');
      expect(own[0]!.details).toBeNull();
      expect(own[0]!.fingerprint).toBeTruthy();

      const snapshot = await sql`SELECT details, purged_at FROM p2p.trade_payment_instruments WHERE owner_id = ${MAKER}`;
      expect(snapshot).toHaveLength(1);
      expect(snapshot[0]!.details).toBeNull();
      expect(snapshot[0]!.purged_at).not.toBeNull();
    });

    it('does not touch a counterparty’s account details', async () => {
      await completedTrade();

      await erasure.eraseFor(MAKER);

      const theirs = await sql`SELECT status, details FROM p2p.payment_instruments WHERE owner_id = ${TAKER}`;
      expect(theirs[0]!.status).toBe('active');
      expect(theirs[0]!.details).not.toBeNull();
    });
  });
});
