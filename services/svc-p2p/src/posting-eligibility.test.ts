import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AdvertiserTermsAcceptances, createAdvertiserTerms, type AdvertiserTerms } from './advertiser-terms.js';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pService } from './p2p-service.js';
import { parsePostingThresholds, type PostingThresholds } from './posting-eligibility.js';
import { p2pLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '55555555-5555-4555-8555-555555555555';
const ASSET = 'USDT';
const THRESHOLDS = parsePostingThresholds(JSON.stringify({ EUR: { minKycTier: 'basic', minCompletedOrders: '0' }, USD: 'none' }));

describe('svc-p2p posting thresholds at post, and the posting checklist (P-ads-merchant-12)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let instruments!: InstrumentService;
  let ledger!: MemoryLedger;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
    instruments = new InstrumentService(sql);
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Test rail',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    for (const fiatCurrency of ['EUR', 'USD', 'GBP'])
      await instruments.createInstrument({
        ownerId: MAKER,
        methodId: 'sepa',
        country: 'DE',
        fiatCurrency,
        label: `sepa ${fiatCurrency}`,
        details: { account_reference: `ref-maker-${fiatCurrency}` },
        instrumentId: crypto.randomUUID(),
      });
    await ledger.post(
      recipes.deposit({ userId: MAKER, assetId: ASSET, amount: parseAmount('100'), rail: 'test', railRef: `${MAKER}:fund` }),
    );
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  const service = (postingThresholds: PostingThresholds | null = THRESHOLDS, advertiserTerms?: AdvertiserTerms) =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      ...(postingThresholds === null ? {} : { postingThresholds }),
      ...(advertiserTerms ? { advertiserTerms } : {}),
    });

  let n = 0;
  const ad = (fiatCurrency = 'EUR', makerTier: string | null = 'basic') => ({
    makerId: MAKER,
    side: 'sell' as const,
    asset: ASSET,
    fiatCurrency,
    priceType: 'fixed' as const,
    price: parseAmount('0.93'),
    minAmt: parseAmount('10'),
    maxAmt: parseAmount('50'),
    totalAmt: parseAmount('100'),
    methods: ['sepa'],
    idempotencyKey: `posting-${++n}`,
    ...(makerTier === null ? {} : { makerTier }),
  });
  const offers = async () => sql<{ id: string }[]>`SELECT id FROM p2p.offers`;

  it('posts no ad without the current terms, below the requirements, or in a currency that has none set', async () => {
    const terms = createAdvertiserTerms({ acceptances: new AdvertiserTermsAcceptances(sql), version: 'v2' });
    const p2p = service(THRESHOLDS, terms);
    const refused = async (post: Parameters<P2pService['createOffer']>[0], code: string) => {
      await expect(p2p.createOffer(post)).rejects.toMatchObject({ code });
      expect(await offers()).toEqual([]);
    };
    await refused(ad(), 'p2p.terms_not_accepted');
    await sql`INSERT INTO p2p.advertiser_terms_acceptances (user_id, version) VALUES (${MAKER}, 'v1')`;
    await refused(ad(), 'p2p.terms_not_accepted');
    await p2p.acceptAdvertiserTerms(MAKER, 'v2');
    await refused({ ...ad(), advertiserTermsVersion: 'v1' }, 'p2p.terms_version_stale');
    await refused(ad('EUR', 'none'), 'p2p.posting_threshold_not_met');
    await refused(ad('EUR', null), 'p2p.posting_threshold_not_met');
    await refused(ad('GBP'), 'p2p.config_unset');

    await p2p.createOffer(ad('EUR'));
    await p2p.createOffer(ad('USD', null));
    expect(await offers()).toHaveLength(2);
  });

  it('posts exactly one of two ads sent at the same moment against a quota of one (#11824)', async () => {
    const p2p = service(parsePostingThresholds(JSON.stringify({ EUR: { maxOnlineAds: '1' } })));
    const side = postgres(db!.url, { max: 2, onnotice: () => undefined });
    const waiting = async () =>
      (
        await side<{ n: number }[]>`
        SELECT count(*)::int AS n FROM pg_stat_activity
         WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`
      )[0]?.n ?? 0;
    let held: { posts: Promise<PromiseSettledResult<unknown>[]> };
    try {
      held = await side.begin(async (hold) => {
        await hold`LOCK TABLE p2p.offers IN EXCLUSIVE MODE`;
        const posts = Promise.allSettled([p2p.createOffer(ad('EUR')), p2p.createOffer(ad('EUR'))]);
        for (let look = 0; look < 5_000 && (await waiting()) < 2; look++);
        expect(await waiting()).toBe(2);
        return { posts };
      });
    } finally {
      await side.end();
    }
    const results = await held.posts;
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(refused?.reason).toMatchObject({
      code: 'p2p.posting_threshold_not_met',
      limit: { until: null, currency: 'EUR', check: 'online_ads', current: '1', required: '1' },
    });
    expect(await offers()).toHaveLength(1);
  });
});
