import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pError, P2pService } from './p2p-service.js';
import { testDeals } from './testing/contract-deals.js';
import type { TakerRequirements } from './taker-requirements.js';
import { parseAdContentRules } from './ad-content-rules.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '55555555-5555-4555-8555-555555555555';
const TAKER = '66666666-6666-4666-8666-666666666666';
const ASSET = 'USDT';

async function refusal(p: Promise<unknown>): Promise<P2pError> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(P2pError);
  return err as P2pError;
}

describe('svc-p2p methods cap and counterparty requirements (P-ads-merchant-04, J-p2p-03 #5)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;

  let running!: P2pService;
  const deals = testDeals(() => running);
  const service = (adMaxMethods: number | null | undefined = 2) =>
    (running = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      adMaxMethods,
      adContentRules: parseAdContentRules(JSON.stringify({ messenger: ['telegram'] })),
    }));

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    instruments = new InstrumentService(sql);
    for (const methodId of ['sepa', 'wise', 'revolut']) {
      await instruments.registerMethodSchema({
        methodId,
        country: ANY_COUNTRY,
        label: `Test rail ${methodId}`,
        fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
      });
      await instruments.createInstrument({
        ownerId: MAKER,
        methodId,
        country: 'DE',
        fiatCurrency: 'EUR',
        label: methodId,
        details: { account_reference: `ref-${methodId}` },
        instrumentId: crypto.randomUUID(),
      });
    }
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  let n = 0;
  const sellAd = (p2p: P2pService, extra: { methods?: string[]; takerRequirements?: TakerRequirements; autoReply?: string } = {}) =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType: 'fixed',
      price: parseAmount('0.92'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('20'),
      totalAmt: parseAmount('200'),
      methods: ['sepa'],
      terms: 'TEST terms',
      idempotencyKey: `requirements-${++n}`,
      ...extra,
    });

  const take = (_p2p: P2pService, offerId: string, tier = 'basic') =>
    deals.take({ tradeId: crypto.randomUUID(), offerId, takerId: TAKER, amount: parseAmount('20'), method: 'sepa', tier });

  const tradeCount = async () => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM p2p.p2p_trades`)[0]!.n);

  it('a taker below the level is refused with theirs and the one needed; a rate with no finished order names only the target', async () => {
    const p2p = service();
    const level = await sellAd(p2p, { takerRequirements: { minKycTier: 'full' } });
    expect((await refusal(take(p2p, level.id, 'basic'))).limit).toEqual({
      until: null,
      check: 'kyc_tier',
      current: 'basic',
      required: 'full',
    });
    const rate = await sellAd(p2p, { takerRequirements: { minCompletionRatePct: '90' } });
    expect((await refusal(take(p2p, rate.id))).limit).toEqual({ until: null, check: 'completion_rate', required: '90' });
    const count = await sellAd(p2p, { takerRequirements: { minCompletedOrders: '3' } });
    expect((await refusal(take(p2p, count.id))).limit).toEqual({
      until: null,
      check: 'completed_orders',
      current: '0',
      required: '3',
    });
    expect(await tradeCount()).toBe(0);
  });
});
