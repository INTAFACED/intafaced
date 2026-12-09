import { TradeService } from '../controls/test-admission.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import {
  LedgerError,
  MemoryLedger,
  formatAmount,
  marketMaker,
  parseAmount as amt,
  recipes,
  stampPostAttempts,
  userAvailable,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Market } from '../spot/types.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from '../spot/testing.js';
import { acceptConvertQuote, buildFirmConvertQuote, estimateConvert } from './quote.js';
import { planConvertSettle } from './settle.js';
import { convertSettleIdsFor } from './ids.js';
import { SqlConvertQuoteStore } from './quote-store.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { type RecipePoster } from '@intafaced/ledger-client/post-recipe';

/**
 * CARD B7 money proof — convert settle binds quoted in/out.
 *
 * H8a PG-hard: never describe.skip; CI uses TEST_DATABASE_URL; local starts Testcontainers postgres:16-alpine.
 * Fresh acceptance refuses after quote expiry. Already bound immutable effects
 * recover using their original acceptedAt, including legacy persisted bindings.
 * The standalone planner still checks its supplied/default time. No spread invent.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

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
      `H8a: svc-trade convert-settle is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
/** Owner-published convert spread fixture — not listing 10, never invented. */
const OWNER_CONVERT_SPREAD_BPS = 25;
const SCOPES = ['trade:read', 'trade:write'] as const;

describe('svc-trade convert-settle (H8a PG-hard)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  describe('svc-trade convert settle B7 money', () => {
    let ledger: MemoryLedger & RecipePoster;
    let bus: MemoryEventBus;
    let matching: StubMatching;
    let perks: StubPerks;
    let trade: TradeService;
    let btcusdt: Market;
    let nowFn: () => Date;

    const principal = principalFor(ALICE, [...SCOPES]);
    const avail = async (assetId: string) => formatAmount((await ledger.balance(userAvailable(ALICE, assetId))).amount);
    const fillPosts = () => ledger.journal().filter((tx) => tx.reason === 'trade.fill.mm_maker');

    async function fundUser(assetId: string, amount: string) {
      await ledger.post(
        recipes.deposit({
          userId: ALICE,
          assetId,
          amount: amt(amount),
          rail: 'test',
          railRef: `${ALICE}:${assetId}:${amount}:${Math.random()}`,
        }),
      );
    }

    beforeEach(async () => {
      await sql`TRUNCATE trade.convert_quotes, trade.order_replace_requests, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
      ledger = tradeLedgerOver(new MemoryLedger());
      bus = new MemoryEventBus('svc-trade');
      matching = new StubMatching();
      perks = new StubPerks();
      nowFn = () => new Date();
      trade = new TradeService(sql, ledger, matching, perks, bus, {
        marketLifecycle: READY_MARKET_LIFECYCLE,
        spotEnabled: true,
        convertEnabled: true,
        convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
        convertQuoteTtlMs: 60_000,
        feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
        now: () => nowFn(),
      });
      matching.asks = [['100', '5']];
      matching.bids = [['99', '5']];
      btcusdt = await trade.listMarket({
        symbol: 'BTC/USDT',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        tickSize: amt('0.01'),
        lotSize: amt('0.0001'),
        minQty: amt('0.0001'),
        maxQty: amt('1000'),
        minNotional: amt('1'),
        makerBps: 10,
        takerBps: 20,
      });
      await fundUser('USDT', '1000');
      await ledger.post(recipes.marketMakerSeedFund({ assetId: 'BTC', amount: amt('10'), seedId: `cvt-btc-${Math.random()}` }));
    });

    it('already bound Convert with the customer hold booked recovers after expiry using its immutable acceptedAt exactly once', async () => {
      const created = new Date(Date.now() - 20_000);
      const estimate = estimateConvert({
        side: 'buy',
        qty: amt('1'),
        levels: [['100', '5']],
        convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
        tickSize: amt('0.01'),
      });
      const quote = buildFirmConvertQuote({
        quoteId: crypto.randomUUID(),
        userId: ALICE,
        symbol: btcusdt.symbol,
        marketId: btcusdt.id,
        side: 'buy',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        requestedQty: amt('1'),
        estimate,
        convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
        source: { kind: 'book', symbol: btcusdt.symbol, asOf: created.toISOString() },
        now: created,
        quoteTtlMs: 15_000,
      });
      const bound = acceptConvertQuote({ quote, now: new Date(created.getTime() + 1_000) });
      await new SqlConvertQuoteStore(sql).saveBound(quote, bound);
      // The customer hold is already booked (an earlier attempt got that far), so recovery stands.
      const ids = convertSettleIdsFor(quote.quoteId);
      await ledger.postRecipe(planConvertSettle({ bound, ...ids, now: new Date(bound.acceptedAt) }).hold);
      const usdt = await avail('USDT');
      const btc = await avail('BTC');

      const first = await trade.convertExecute(principal, { quoteId: quote.quoteId });
      expect(fillPosts()).toHaveLength(1);
      // USDT already left available when the hold was booked above; the fill must not hold again.
      expect(amt(await avail('USDT'))).toBe(amt(usdt));
      expect(amt(await avail('BTC'))).toBe(amt(btc) + amt('1'));
      expect((await trade.convertExecute(principal, { quoteId: quote.quoteId })).fillId).toBe(first.fillId);
      expect(fillPosts()).toHaveLength(1);
    });

    it('bound quote with NO customer hold, past the TTL: refuses trade.convert_quote_expired, posts nothing, stays bound', async () => {
      const created = new Date(Date.now() - 20_000);
      const estimate = estimateConvert({
        side: 'buy',
        qty: amt('1'),
        levels: [['100', '5']],
        convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
        tickSize: amt('0.01'),
      });
      const quote = buildFirmConvertQuote({
        quoteId: crypto.randomUUID(),
        userId: ALICE,
        symbol: btcusdt.symbol,
        marketId: btcusdt.id,
        side: 'buy',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        requestedQty: amt('1'),
        estimate,
        convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
        source: { kind: 'book', symbol: btcusdt.symbol, asOf: created.toISOString() },
        now: created,
        quoteTtlMs: 15_000,
      });
      const bound = acceptConvertQuote({ quote, now: new Date(created.getTime() + 1_000) });
      await new SqlConvertQuoteStore(sql).saveBound(quote, bound);
      const journalBefore = ledger.journal().length;

      await expect(trade.convertExecute(principal, { quoteId: quote.quoteId })).rejects.toMatchObject({
        code: 'trade.convert_quote_expired',
      });
      expect(ledger.journal()).toHaveLength(journalBefore);
      expect(ledger.journal().filter((tx) => tx.reason === 'order.hold' || tx.reason === 'order.hold.mm')).toHaveLength(0);
      expect(fillPosts()).toHaveLength(0);
    });

    describe('legacy bound quote with the house hold already booked (house-first order)', () => {
      const reasonsOf = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason);
      const houseBtc = async () => formatAmount((await ledger.balance(marketMaker('BTC'))).amount);

      async function legacyBound(createdAgoMs: number, level: [string, string], qty: string) {
        const created = new Date(Date.now() - createdAgoMs);
        const estimate = estimateConvert({
          side: 'buy',
          qty: amt(qty),
          levels: [level],
          convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
          tickSize: amt('0.01'),
        });
        const quote = buildFirmConvertQuote({
          quoteId: crypto.randomUUID(),
          userId: ALICE,
          symbol: btcusdt.symbol,
          marketId: btcusdt.id,
          side: 'buy',
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          requestedQty: amt(qty),
          estimate,
          convertSpreadBps: OWNER_CONVERT_SPREAD_BPS,
          source: { kind: 'book', symbol: btcusdt.symbol, asOf: created.toISOString() },
          now: created,
          quoteTtlMs: 15_000,
        });
        const bound = acceptConvertQuote({ quote, now: new Date(created.getTime() + 1_000) });
        await new SqlConvertQuoteStore(sql).saveBound(quote, bound);
        const plan = planConvertSettle({ bound, ...convertSettleIdsFor(quote.quoteId), now: new Date(bound.acceptedAt) });
        const before = await houseBtc();
        await ledger.postRecipe(plan.mmHold); // the old order: house first
        expect(await houseBtc()).not.toBe(before);
        return { quote, before };
      }

      it('past the TTL: refused trade.convert_quote_expired, house hold released once, repeat posts nothing', async () => {
        const { quote, before } = await legacyBound(20_000, ['100', '5'], '1');
        await expect(trade.convertExecute(principal, { quoteId: quote.quoteId })).rejects.toMatchObject({
          code: 'trade.convert_quote_expired',
        });
        expect(await houseBtc()).toBe(before);
        expect(reasonsOf('order.hold.mm.released')).toHaveLength(1);
        expect(reasonsOf('order.hold')).toHaveLength(0);
        expect(fillPosts()).toHaveLength(0);

        const journalAfter = ledger.journal().length;
        await expect(trade.convertExecute(principal, { quoteId: quote.quoteId })).rejects.toMatchObject({
          code: 'trade.convert_quote_expired',
        });
        expect(ledger.journal()).toHaveLength(journalAfter);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });

      it('inside the TTL but customer cannot cover: refused ledger.insufficient_funds, house hold released once, repeat posts nothing', async () => {
        const { quote, before } = await legacyBound(2_000, ['300', '5'], '5');
        await expect(trade.convertExecute(principal, { quoteId: quote.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });
        expect(await houseBtc()).toBe(before);
        expect(reasonsOf('order.hold.mm.released')).toHaveLength(1);
        expect(reasonsOf('order.hold')).toHaveLength(0);
        expect(fillPosts()).toHaveLength(0);

        const journalAfter = ledger.journal().length;
        await expect(trade.convertExecute(principal, { quoteId: quote.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });
        expect(ledger.journal()).toHaveLength(journalAfter);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });
    });

    describe('convert hold order — customer first, no stranded house inventory (#4676)', () => {
      const houseAvail = async (assetId: string) => formatAmount((await ledger.balance(marketMaker(assetId))).amount);
      const reasons = (reason: string) => ledger.journal().filter((tx) => tx.reason === reason);

      it('customer cannot cover: refuses ledger.insufficient_funds, house BTC untouched, quote not left bound, retry safe', async () => {
        matching.asks = [['300', '5']];
        const quoted = await trade.convertQuote(principal, { symbol: btcusdt.symbol, side: 'buy', qty: amt('5') });
        expect(amt(quoted.inAmount)).toBeGreaterThan(amt('1000'));
        const house = await houseAvail('BTC');
        const usdt = await avail('USDT');

        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });
        // A second fresh-looking retry must not strand a second hold either.
        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });

        expect(await houseAvail('BTC')).toBe(house);
        expect(await avail('USDT')).toBe(usdt);
        expect(reasons('order.hold.mm')).toHaveLength(0);
        expect(reasons('order.hold')).toHaveLength(0);
        expect((await new SqlConvertQuoteStore(sql).load(quoted.quoteId))?.lifecycle).not.toBe('bound');
        expect(ledger.reconcile()).toEqual({ ok: true });

        // Within the TTL (documented): the same quote keeps its recorded price, so a top-up
        // inside the TTL settles it exactly once. After the TTL it is refused (next test).
        await fundUser('USDT', '1000');
        const settled = await trade.convertExecute(principal, { quoteId: quoted.quoteId });
        expect(settled.outAmount).toBe(quoted.outAmount);
        expect(reasons('order.hold.mm')).toHaveLength(1);
        expect(reasons('order.hold')).toHaveLength(1);
        expect(fillPosts()).toHaveLength(1);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });

      it('customer short, top-up AFTER the TTL: same quote refuses trade.convert_quote_expired, nothing held or filled', async () => {
        matching.asks = [['300', '5']];
        const quoted = await trade.convertQuote(principal, { symbol: btcusdt.symbol, side: 'buy', qty: amt('5') });
        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });
        await fundUser('USDT', '1000');
        const house = await houseAvail('BTC');
        const usdt = await avail('USDT');
        const journalBefore = ledger.journal().length;

        nowFn = () => new Date(Date.parse(quoted.expiresAt) + 1);
        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'trade.convert_quote_expired',
        });
        expect(ledger.journal()).toHaveLength(journalBefore);
        expect(reasons('order.hold')).toHaveLength(0);
        expect(reasons('order.hold.mm')).toHaveLength(0);
        expect(fillPosts()).toHaveLength(0);
        expect(await houseAvail('BTC')).toBe(house);
        expect(await avail('USDT')).toBe(usdt);
        expect((await new SqlConvertQuoteStore(sql).load(quoted.quoteId))?.lifecycle).toBe('open');
      });

      it('house cannot cover: distinct trade.convert_liquidity_unavailable, customer hold released once, quote not bound, retry never double-holds', async () => {
        matching.asks = [['100', '20']];
        await fundUser('USDT', '5000');
        const quoted = await trade.convertQuote(principal, { symbol: btcusdt.symbol, side: 'buy', qty: amt('20') });
        const house = await houseAvail('BTC');
        const usdt = await avail('USDT');
        expect(amt(house)).toBeLessThan(amt('20'));

        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'trade.convert_liquidity_unavailable',
        });

        expect(await houseAvail('BTC')).toBe(house);
        expect(await avail('USDT')).toBe(usdt);
        expect(reasons('order.hold')).toHaveLength(1);
        expect(reasons('order.hold.released')).toHaveLength(1);
        expect(reasons('order.hold.mm')).toHaveLength(0);
        expect(fillPosts()).toHaveLength(0);
        expect((await new SqlConvertQuoteStore(sql).load(quoted.quoteId))?.lifecycle).not.toBe('bound');

        const journalBefore = ledger.journal().length;
        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'trade.convert_liquidity_unavailable',
        });
        expect(ledger.journal()).toHaveLength(journalBefore);
        expect(await avail('USDT')).toBe(usdt);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });
      it('a retried customer hold refused after its earlier attempt booked: the quote stays bound, never reopened', async () => {
        await fundUser('USDT', '1000');
        const quoted = await trade.convertQuote(principal, { symbol: btcusdt.symbol, side: 'buy', qty: amt('1') });
        const postRecipe = ledger.postRecipe.bind(ledger);
        // The hold's first attempt commits and its reply is lost; the client's retry is refused for funds.
        const spy = vi.spyOn(ledger, 'postRecipe').mockImplementation(async (call) => {
          const done = await postRecipe(call);
          if (call.recipe !== 'orderHold') return done;
          spy.mockRestore();
          const err = new LedgerError('short', 'ledger.insufficient_funds');
          stampPostAttempts(err, 2);
          throw err;
        });
        await expect(trade.convertExecute(principal, { quoteId: quoted.quoteId })).rejects.toMatchObject({
          code: 'ledger.insufficient_funds',
        });
        expect(reasons('order.hold')).toHaveLength(1);
        expect(reasons('order.hold.released')).toHaveLength(0);
        expect((await new SqlConvertQuoteStore(sql).load(quoted.quoteId))?.lifecycle).toBe('bound');
        // Recovery finds the hold it booked and settles once.
        const settled = await trade.convertExecute(principal, { quoteId: quoted.quoteId });
        expect(settled.outAmount).toBe(quoted.outAmount);
        expect(reasons('order.hold')).toHaveLength(1);
        expect(fillPosts()).toHaveLength(1);
        expect(ledger.reconcile()).toEqual({ ok: true });
      });
    });
  });
});
