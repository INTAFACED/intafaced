import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { Principal } from '@intafaced/auth';
import { describe, expect, it, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import { P2pService } from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { createP2pRouter } from './router.js';
import { p2pLedgerOver } from './ledger-client.js';

/**
 * Acceptance for the P2P screens that were built with these controls off.
 * Postgres is the shared test server (TEST_DATABASE_URL). No balances are invented.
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

describe('svc-p2p customer depth', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let p2p!: P2pService;
  let instruments!: InstrumentService;
  let ledger!: MemoryLedger;
  let bus!: MemoryEventBus;
  // P-ads-merchant-03: a floating ad posts only while a reference prices its pair. These board tests post one while a
  // TEST feed answers, then stop the feed, which is how a listed floating ad comes to need a market feed.
  let referenceFeed: bigint | null = null;
  const TEST_REFERENCE = parseAmount('0.99');
  async function whileFed<T>(post: () => Promise<T>): Promise<T> {
    referenceFeed = TEST_REFERENCE;
    try {
      return await post();
    } finally {
      referenceFeed = null;
    }
  }

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-p2p');
    instruments = new InstrumentService(sql);
    referenceFeed = null;
    p2p = new P2pService(sql, p2pLedgerOver(ledger), bus, {
      instruments,
      feeBps: 100,
      referencePrices: { price: async (asset, fiat) => (asset === ASSET && fiat === 'USD' ? referenceFeed : null) },
      // P-trade-orders-14: trades.export now refuses without owner caps; generous caps keep this test about export content.
      exportPolicy: { maxRangeDays: 36_500, maxRows: 10_000, exportDailyQuota: 100 },
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    for (const methodId of ['sepa', 'wire']) {
      await instruments.registerMethodSchema({
        methodId,
        country: ANY_COUNTRY,
        label: 'Test rail',
        fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
      });
    }
    for (const ownerId of [MAKER, TAKER, OTHER]) {
      for (const methodId of ['sepa', 'wire']) {
        await instruments.createInstrument({
          ownerId,
          methodId,
          country: 'DE',
          fiatCurrency: 'USD',
          label: methodId,
          details: { account_reference: `ref-${ownerId}-${methodId}` },
          instrumentId: crypto.randomUUID(),
        });
      }
    }
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  async function sell(overrides: Partial<Parameters<P2pService['createOffer']>[0]> = {}, { fed = true } = {}) {
    const post = () =>
      p2p.createOffer({
        makerId: MAKER,
        side: 'sell',
        asset: ASSET,
        fiatCurrency: 'USD',
        priceType: 'fixed',
        price: parseAmount('1'),
        minAmt: parseAmount('10'),
        maxAmt: parseAmount('100'),
        totalAmt: parseAmount('500'),
        methods: ['sepa'],
        terms: 'pay within 15 minutes',
        ...overrides,
      });
    return fed && overrides.priceType === 'float' ? whileFed(post) : post();
  }

  it('the board shows a floating ad at its resolved price, the reference times the multiplier, as an exact decimal (J-p2p-03 #3)', async () => {
    const floating = await sell({ price: parseAmount('1.025'), priceType: 'float', idempotencyKey: 'resolved-float' });
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-depth');
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
    const secret = 'p2p-depth-edge-secret-long-enough-ok';
    const edge = createEdgeContext({ secret, serviceName: 'svc-p2p' });
    const raw = encodePrincipal({
      sub: TAKER,
      userId: TAKER,
      sid: '55555555-5555-4555-8555-555555555556',
      scopes: ['p2p:read'],
      tier: 'basic',
      mfa: false,
      expiresAt: new Date(Date.now() + 60_000),
    } as Principal);
    const board = createP2pRouter(p2p, instruments).createCaller(
      edge({
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, secret, 'DE'),
          'x-intafaced-region': 'DE',
        },
        id: 'req-board-resolved',
      }),
    );
    // 0.99 × 1.025 = 1.01475 exactly, with no rounding of the price.
    referenceFeed = TEST_REFERENCE;
    try {
      const [ad] = (await board.offers.page({ limit: 10 })).offers.filter((o) => o.id === floating.id);
      expect([ad?.referencePrice, ad?.resolvedPrice]).toEqual(['0.99', '1.01475']);
    } finally {
      referenceFeed = null;
    }
    // With no reference the ad has no price now either.
    const [unpriced] = (await board.offers.page({ limit: 10 })).offers.filter((o) => o.id === floating.id);
    expect([unpriced?.referencePrice, unpriced?.resolvedPrice]).toEqual([null, null]);
  });
});
