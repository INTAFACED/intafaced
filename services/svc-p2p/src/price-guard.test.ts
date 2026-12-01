import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount, recipes, type Amount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { p2pLedgerOver } from './ledger-client.js';
import { createLocalTestReferencePrices } from './local-test-reference.js';
import { P2pService } from './p2p-service.js';
import { PriceGuardBootError, adOutsideBand, outsideBand, parsePriceGuardBps, resolvedAdPrice } from './price-guard.js';
import { PricingError } from './pricing.js';
import { answerTestReferenceDoor } from './test-reference-door.js';

/**
 * J-p2p-03 #3 (P-ads-merchant-03): a floating ad's price resolves to an exact decimal from the reference; an ad whose
 * price sits outside the owner's band around the reference, at post or after the reference moves, is hidden with the
 * reason `price_out_of_range`, and comes back once inside.
 */

const a = parseAmount;

describe('price guard rails (pure)', () => {
  it('a floating price is the reference times the multiplier, exactly', () => {
    expect(formatAmount(resolvedAdPrice({ priceType: 'float', price: a('1.025') }, a('100.00')))).toBe('102.5');
    expect(formatAmount(resolvedAdPrice({ priceType: 'float', price: a('1.025') }, a('0.92')))).toBe('0.943');
    expect(formatAmount(resolvedAdPrice({ priceType: 'fixed', price: a('0.93') }, a('0.92')))).toBe('0.93');
  });

  it('the band is exact either way, and its edge is inside', () => {
    // 1000 bps of 0.92 is 0.092: 1.012 and 0.828 are on the edge, one unit further is outside.
    expect(outsideBand(a('1.012'), a('0.92'), 1000)).toBe(false);
    expect(outsideBand(a('1.012000000000000001'), a('0.92'), 1000)).toBe(true);
    expect(outsideBand(a('0.828'), a('0.92'), 1000)).toBe(false);
    expect(outsideBand(a('0.827999999999999999'), a('0.92'), 1000)).toBe(true);
  });

  it('no band or no reference judges nothing', () => {
    const far = { priceType: 'fixed' as const, price: a('5') };
    expect(adOutsideBand(far, a('0.92'), null)).toBe(false);
    expect(adOutsideBand(far, null, 1000)).toBe(false);
    expect(adOutsideBand(far, a('0.92'), 1000)).toBe(true);
    expect(adOutsideBand({ priceType: 'float', price: a('1.2') }, a('0.92'), 1000)).toBe(true);
    expect(adOutsideBand({ priceType: 'float', price: a('1.05') }, a('0.92'), 1000)).toBe(false);
  });

  it('the owner value is blank or whole basis points from 1 to 10000; anything else refuses to start', () => {
    expect(parsePriceGuardBps(undefined)).toBeNull();
    expect(parsePriceGuardBps(' ')).toBeNull();
    expect(parsePriceGuardBps('1000')).toBe(1000);
    for (const bad of ['0', '10001', '2.5', '-1', 'ten']) expect(() => parsePriceGuardBps(bad)).toThrow(PriceGuardBootError);
  });
});

describe('the TEST reference door', () => {
  it('is closed without LOCAL_TEST_P2P_REFERENCE_DOOR=on, and changes nothing', async () => {
    const fixed = createLocalTestReferencePrices({ APP_ENV: 'test', LOCAL_TEST_P2P_REFERENCE_PRICES: '{"USDT/EUR":"0.92"}' });
    expect(answerTestReferenceDoor(fixed, { pair: 'USDT/EUR', price: '0.5' })).toMatchObject({
      status: 403,
      body: { error: 'test_reference.door_closed' },
    });
    expect(answerTestReferenceDoor(undefined, { pair: 'USDT/EUR', price: '0.5' }).status).toBe(403);
    expect(await fixed?.price('USDT', 'EUR')).toBe(a('0.92'));
  });

  it('open, publishes a price for one pair or none, over the fixed map', async () => {
    const source = createLocalTestReferencePrices({
      APP_ENV: 'test',
      LOCAL_TEST_P2P_REFERENCE_DOOR: 'on',
      LOCAL_TEST_P2P_REFERENCE_PRICES: '{"USDT/EUR":"0.92"}',
    });
    expect(answerTestReferenceDoor(source, { pair: 'USDT/EUR', price: '0.8' }).status).toBe(200);
    expect(await source?.price('USDT', 'EUR')).toBe(a('0.8'));
    expect(answerTestReferenceDoor(source, { pair: 'USDT/EUR', price: null }).status).toBe(200);
    expect(await source?.price('USDT', 'EUR')).toBeNull();
    for (const body of [{ pair: 'usdt-eur', price: '1' }, { pair: 'USDT/EUR', price: '0' }, { pair: 'USDT/EUR', price: 'x' }, {}]) {
      expect(answerTestReferenceDoor(source, body)).toMatchObject({ status: 400, body: { error: 'test_reference.invalid' } });
    }
  });

  it('open with no fixed prices publishes none until the door sets one', async () => {
    const source = createLocalTestReferencePrices({ APP_ENV: 'dev', LOCAL_TEST_P2P_REFERENCE_DOOR: 'on' });
    expect(await source?.price('USDT', 'EUR')).toBeNull();
    source?.setPrice?.('USDT/EUR', a('1'));
    expect(await source?.price('USDT', 'EUR')).toBe(a('1'));
  });

  it('refuses to start outside a test stack, or with a value other than on or off', () => {
    expect(() => createLocalTestReferencePrices({ APP_ENV: 'production', LOCAL_TEST_P2P_REFERENCE_DOOR: 'on' })).toThrow(
      'APP_ENV must be exactly dev or test',
    );
    expect(() => createLocalTestReferencePrices({ APP_ENV: 'test', LOCAL_TEST_P2P_REFERENCE_DOOR: 'yes' })).toThrow(
      'must be unset, off or on',
    );
    expect(createLocalTestReferencePrices({ APP_ENV: 'production', LOCAL_TEST_P2P_REFERENCE_DOOR: 'off' })).toBeUndefined();
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const MAKER = '77777777-7777-4777-8777-777777777777';
const ASSET = 'USDT';

describe('svc-p2p price guard (P-ads-merchant-03, J-p2p-03 #3)', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger!: MemoryLedger;
  let instruments!: InstrumentService;
  let reference: Amount | null;

  const service = (priceMaxDeviationBps: number | null = 1000) =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      referencePrices: { price: async () => reference },
      priceMaxDeviationBps,
    });

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    reference = a('0.92');
    ledger = new MemoryLedger();
    instruments = new InstrumentService(sql);
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Test rail sepa',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    await instruments.createInstrument({
      ownerId: MAKER,
      methodId: 'sepa',
      country: 'DE',
      fiatCurrency: 'EUR',
      label: 'sepa',
      details: { account_reference: 'ref-sepa' },
      instrumentId: crypto.randomUUID(),
    });
    await ledger.post(recipes.deposit({ userId: MAKER, assetId: ASSET, amount: a('500'), rail: 'test', railRef: `${MAKER}:fund` }));
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  let n = 0;
  const sellAd = (p2p: P2pService, priceType: 'fixed' | 'float', price: string) =>
    p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'EUR',
      priceType,
      price: a(price),
      minAmt: a('10'),
      maxAmt: a('20'),
      totalAmt: a('200'),
      methods: ['sepa'],
      terms: 'TEST terms',
      idempotencyKey: `guard-${++n}`,
    });

  it('an ad inside the band is listed; one outside it is posted hidden with the reason, and resuming it refuses', async () => {
    const p2p = service();
    await expect(sellAd(p2p, 'float', '1.025')).resolves.toMatchObject({ status: 'active', pauseReason: null });
    await expect(sellAd(p2p, 'fixed', '0.93')).resolves.toMatchObject({ status: 'active', pauseReason: null });
    const far = await sellAd(p2p, 'float', '1.2');
    expect(far).toMatchObject({ status: 'paused', pauseReason: 'price_out_of_range' });
    const refused = await p2p.resumeOffer(far.id, MAKER).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused).toBeInstanceOf(PricingError);
    expect((refused as PricingError).code).toBe('p2p.price_out_of_range');
    expect((await p2p.listOffers({ makerId: MAKER, limit: 50 })).map((o) => o.id)).not.toContain(far.id);
  });

  it('a reference move outside the band hides an ad within one sweep, and moving back restores it; a rerun changes nothing', async () => {
    const p2p = service();
    const ad = await sellAd(p2p, 'fixed', '0.93');
    const byHand = await sellAd(p2p, 'fixed', '0.93');
    await p2p.pauseOffer(byHand.id, MAKER);
    reference = a('0.80');
    expect(await p2p.sweepPriceGuard()).toEqual({ hidden: 1, restored: 0 });
    expect(await p2p.sweepPriceGuard()).toEqual({ hidden: 0, restored: 0 });
    expect(await p2p.getOffer(ad.id)).toMatchObject({ status: 'paused', pauseReason: 'price_out_of_range' });
    reference = a('0.92');
    expect(await p2p.sweepPriceGuard()).toEqual({ hidden: 0, restored: 1 });
    expect(await p2p.getOffer(ad.id)).toMatchObject({ status: 'active', pauseReason: null });
    // The maker's own pause is never lifted by the sweep.
    expect(await p2p.getOffer(byHand.id)).toMatchObject({ status: 'paused', pauseReason: null });
  });

  it('one pass judges every ad, however many pages they take', async () => {
    const p2p = service();
    const ads = [await sellAd(p2p, 'fixed', '0.93'), await sellAd(p2p, 'fixed', '0.94'), await sellAd(p2p, 'fixed', '0.95')];
    reference = a('0.80');
    expect(await p2p.sweepPriceGuard(1)).toEqual({ hidden: 3, restored: 0 });
    reference = a('0.92');
    expect(await p2p.sweepPriceGuard(2)).toEqual({ hidden: 0, restored: 3 });
    for (const ad of ads) expect(await p2p.getOffer(ad.id)).toMatchObject({ status: 'active', pauseReason: null });
  });

  it('no reference judges nothing, and no band hides nothing', async () => {
    const far = await sellAd(service(null), 'fixed', '5');
    expect(far).toMatchObject({ status: 'active' });
    expect(await service(null).sweepPriceGuard()).toEqual({ hidden: 0, restored: 0 });
    reference = null;
    expect(await service().sweepPriceGuard()).toEqual({ hidden: 0, restored: 0 });
    // An ad hidden while a reference said so is listed again once that reference is withdrawn.
    reference = a('0.92');
    const hidden = await sellAd(service(), 'fixed', '5');
    expect(hidden).toMatchObject({ status: 'paused', pauseReason: 'price_out_of_range' });
    reference = null;
    expect(await service().sweepPriceGuard()).toEqual({ hidden: 0, restored: 1 });
    expect(await service().getOffer(hidden.id)).toMatchObject({ status: 'active', pauseReason: null });
    await expect(sellAd(service(), 'fixed', '5')).resolves.toMatchObject({ status: 'active' });
  });
});
