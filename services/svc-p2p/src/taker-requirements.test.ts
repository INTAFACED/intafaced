import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { formatAmount, MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { InstrumentService } from './instrument-service.js';
import { ANY_COUNTRY } from './instruments.js';
import { P2pError, P2pService } from './p2p-service.js';
import type { TakerRequirements } from './taker-requirements.js';
import { parseAdContentRules } from './ad-content-rules.js';
import { p2pLedgerOver } from './ledger-client.js';

/**
 * J-p2p-03 #5 (P-ads-merchant-04): methods over the owner's cap refuse with the cap and post nothing; a taker below an
 * ad's counterparty requirement is refused with what they would need, before anything is reserved or locked.
 */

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
  let ledger!: MemoryLedger;
  let instruments!: InstrumentService;

  const service = (adMaxMethods: number | null | undefined = 2) =>
    new P2pService(sql, p2pLedgerOver(ledger), new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 0,
      adMaxMethods,
      adContentRules: parseAdContentRules(JSON.stringify({ messenger: ['telegram'] })),
    });

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'p2p', url: process.env.TEST_DATABASE_URL, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    ledger = new MemoryLedger();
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
    await ledger.post(
      recipes.deposit({ userId: MAKER, assetId: ASSET, amount: parseAmount('500'), rail: 'test', railRef: `${MAKER}:fund` }),
    );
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

  const take = (p2p: P2pService, offerId: string, tier = 'basic') =>
    p2p.takeOffer({ tradeId: crypto.randomUUID(), offerId, takerId: TAKER, amount: parseAmount('20'), method: 'sepa', tier });

  const offerCount = async () => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM p2p.offers`)[0]!.n);
  const tradeCount = async () => Number((await sql<{ n: string }[]>`SELECT count(*) AS n FROM p2p.p2p_trades`)[0]!.n);
  const escrowOf = async (userId: string) =>
    formatAmount(
      (await ledger.balances('user', userId))
        .filter((b) => b.account.kind === 'escrow' && b.account.assetId === ASSET)
        .reduce((acc, b) => acc + b.amount, 0n),
    );

  it('an ad listing more methods than the cap refuses with the cap and posts nothing; at the cap it posts', async () => {
    const p2p = service(2);
    const over = await refusal(sellAd(p2p, { methods: ['sepa', 'wise', 'revolut'] }));
    expect(over.code).toBe('p2p.methods_over_cap');
    expect(over.limit).toEqual({ until: null, cap: '2' });
    expect(await offerCount()).toBe(0);
    // A method named twice counts once.
    await expect(sellAd(p2p, { methods: ['sepa', 'wise', 'sepa'] })).resolves.toMatchObject({ status: 'active' });
    await expect(sellAd(p2p, { methods: ['sepa', 'wise'] })).resolves.toMatchObject({ status: 'active' });
  });

  it('a blank cap refuses every post as unset, and posts nothing', async () => {
    const unset = await refusal(sellAd(service(null)));
    expect(unset.code).toBe('p2p.config_unset');
    expect(unset.message).toContain('P2P_AD_MAX_METHODS');
    expect(await offerCount()).toBe(0);
  });

  it('a taker with fewer finished orders than the ad asks is refused with both numbers; nothing is reserved or locked', async () => {
    const p2p = service();
    const ad = await sellAd(p2p, { takerRequirements: { minCompletedOrders: '3' } });
    expect(ad.takerRequirements).toEqual({ minCompletedOrders: '3' });
    // The review step refuses the same, with the same figures, before a quote is held.
    const quoted = await refusal(
      p2p.quoteTake({ offerId: ad.id, takerId: TAKER, method: 'sepa', tier: 'basic', amount: parseAmount('20') }),
    );
    expect(quoted.limit).toEqual({ until: null, check: 'completed_orders', current: '0', required: '3' });
    const refused = await refusal(take(p2p, ad.id));
    expect(refused.code).toBe('p2p.requirement_not_met');
    expect(refused.limit).toEqual({ until: null, check: 'completed_orders', current: '0', required: '3' });
    expect(await tradeCount()).toBe(0);
    expect((await p2p.getOffer(ad.id, MAKER)).remainingAmt).toBe(parseAmount('200'));
    expect(await escrowOf(MAKER)).toBe('0');
  });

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
    expect(await tradeCount()).toBe(0);
  });

  it('a taker who meets every requirement takes the ad, and a relist keeps what the ad asks', async () => {
    const p2p = service();
    const requirements = { minKycTier: 'basic', minCompletedOrders: '0', minCompletionRatePct: '0' } as const;
    const ad = await sellAd(p2p, { takerRequirements: requirements });
    await expect(take(p2p, ad.id)).resolves.toMatchObject({ status: 'escrowed' });
    // An ad that asks nothing stores none.
    expect((await sellAd(p2p)).takerRequirements).toBeNull();
    const closable = await sellAd(p2p, { takerRequirements: { minCompletedOrders: '5' } });
    await p2p.closeOffer(closable.id, MAKER);
    const relisted = await p2p.relistOffer({ offerId: closable.id, makerId: MAKER });
    expect(relisted.takerRequirements).toEqual({ minCompletedOrders: '5' });
  });

  it('an auto-reply is stored with the ad, screened like the terms, and kept on relist', async () => {
    const p2p = service();
    const flagged = await refusal(sellAd(p2p, { autoReply: 'Hi! Message me on Telegram first.' }));
    expect(flagged.code).toBe('p2p.content_rule_violation');
    expect(flagged.limit).toEqual({ until: null, ruleClass: 'messenger' });
    expect(await offerCount()).toBe(0);
    const ad = await sellAd(p2p, { autoReply: '  Thanks for your order; I release within ten minutes of payment.  ' });
    expect(ad.autoReply).toBe('Thanks for your order; I release within ten minutes of payment.');
    expect((await sellAd(p2p)).autoReply).toBe('');
    await p2p.closeOffer(ad.id, MAKER);
    expect((await p2p.relistOffer({ offerId: ad.id, makerId: MAKER })).autoReply).toBe(ad.autoReply);
  });
});
