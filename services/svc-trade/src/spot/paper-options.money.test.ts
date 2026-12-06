/**
 * The paper options book, against a real Postgres (PG-hard, never skipped).
 *
 * Before this, a paper option order was recorded with no hold and never filled: no buying power, no position. Now a
 * marketable paper buy fills at the contract's ask and opens a position, a resting one holds its cost from the paper
 * balance until it is cancelled, a buy above the paper buying power and a blank starting amount are refused by name, and
 * expiry settles a position at intrinsic value. On every one of these paths nothing is posted to the ledger and no real
 * balance moves. Every figure is a TEST fixture, never product law.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { toCcxtError } from '../ccxt-errors.js';
import { TradeService } from '../controls/test-admission.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from './testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { intrinsicValue, paperOptionMatch, PaperOptionsBook, type PaperOptionMarkSource } from './paper-options.js';
import type { OptionContractTerms, OptionQuoteSource } from './options-outside-quotes.js';
import type { OptionTestQuotes } from './options-test-quotes.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const ALICE = '11111111-1111-4111-8111-111111111111';
const CALL = 'TESTBTC65000C/USDC';
const PUT = 'TESTBTC55000P/USDC';
const NO_QUOTE = 'TESTBTC70000C/USDC';
const TEST_FIGURES = { iv: '0.5', openInterest: '1', volume: '1', chanceOfProfit: { buy: '0.2', sell: '0.8' } };
const QUOTES: OptionTestQuotes = new Map([
  [CALL, { bid: '1830', ask: '1890', ...TEST_FIGURES }],
  [PUT, { bid: '1680', ask: '1730', ...TEST_FIGURES }],
]);

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_paper_options_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('the paper options book (PG-hard)', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let ledger: MemoryLedger;
  let marks: Map<string, string>;
  let ids: Record<string, string>;
  const alice = principalFor(ALICE, ['trade:read', 'trade:write']);
  const markSource: PaperOptionMarkSource = { markAt: async (u) => (marks.has(u) ? amt(marks.get(u)!) : null) };

  const service = (startBalance: string | null, optionsQuoteSource: OptionQuoteSource | null = null) =>
    new TradeService(db.sql, tradeLedgerOver(ledger), new StubMatching(), new StubPerks(), new MemoryEventBus('svc-trade'), {
      feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE,
      marketLifecycle: READY_MARKET_LIFECYCLE,
      spotEnabled: true,
      optionsTestQuotes: QUOTES,
      optionsQuoteSource,
      paperOptionsStartBalance: startBalance === null ? null : amt(startBalance),
      paperOptionMarks: markSource,
    });
  const place = (trade: TradeService, symbol: string, side: 'buy' | 'sell', price: string, qty: string, key: string, tif?: string) =>
    trade.placeOrder(alice, {
      marketId: ids[symbol]!,
      side,
      type: 'limit',
      qty: amt(qty),
      price: amt(price),
      clientOrderId: key,
      ...(tif ? { tif } : {}),
    } as never);
  const realBalance = async () => (await ledger.balance(userAvailable(ALICE, 'USDC'))).amount;

  async function list(symbol: string, type: 'call' | 'put', strike: string, expiresAt: Date): Promise<string> {
    const [row] = await db.sql<Array<{ id: string }>>`
      INSERT INTO trade.markets (
        symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
        maker_bps, taker_bps, status, display_name, listed_at, paper, contract_size,
        option_type, option_style, option_strike, option_expiry_at, settlement_fixing
      ) VALUES (
        ${symbol}, 'BTC', 'USDC', 'options', '0.5'::numeric, '0.1'::numeric, '0.1'::numeric, '0.05'::numeric, 0, 0,
        'active', ${`TEST paper ${type}`}, now(), true, '1'::numeric, ${type}, 'european', ${strike}::numeric, ${expiresAt},
        'TEST paper: no price source'
      ) RETURNING id::text AS id
    `;
    return row!.id;
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    stop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`TRUNCATE trade.paper_option_positions, trade.paper_option_orders, trade.paper_option_accounts, trade.fills, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
    ledger = new MemoryLedger();
    await ledger.post(recipes.deposit({ userId: ALICE, assetId: 'USDC', amount: amt('500'), rail: 'test', railRef: 'alice:usdc' }));
    marks = new Map();
    const in30Days = new Date(Date.now() + 30 * 86_400_000);
    ids = {
      [CALL]: await list(CALL, 'call', '65000', in30Days),
      [PUT]: await list(PUT, 'put', '55000', in30Days),
      [NO_QUOTE]: await list(NO_QUOTE, 'call', '70000', in30Days),
    };
  });

  it('a marketable paper buy fills at the ask and opens a position; buying power falls by its cost', async () => {
    const trade = service('100000');
    const order = await place(trade, CALL, 'buy', '2000', '1', 'buy-1');
    expect(order.status).toBe('filled');
    expect(await trade.paperOptionsAccount(alice)).toEqual({
      asset: 'USDC',
      startBalance: '100000',
      cash: '98110',
      held: '0',
      buyingPower: '98110',
      paper: true,
    });
    const [position] = await trade.paperOptionsPositions(alice);
    expect(position).toMatchObject({
      symbol: CALL,
      type: 'call',
      strike: '65000',
      side: 'long',
      qty: '1',
      avgPrice: '1890',
      cost: '1890',
      mark: '1830',
      unrealized: '-60',
      paper: true,
    });
  });

  it('a non-marketable paper buy rests, says why, and holds its cost; cancel releases the hold', async () => {
    const trade = service('100000');
    const order = await place(trade, CALL, 'buy', '1200', '2', 'rest-1');
    expect(order.status).toBe('open');
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '100000', held: '2400', buyingPower: '97600' });
    const quoteless = await place(trade, NO_QUOTE, 'buy', '5000', '1', 'rest-2');
    expect(quoteless.status).toBe('open');
    const book = new PaperOptionsBook(db.sql, { startBalance: amt('100000'), quotes: QUOTES, marks: markSource });
    expect(Object.fromEntries(await book.waitReasons([order.id, quoteless.id]))).toEqual({
      [order.id]: 'not_marketable',
      [quoteless.id]: 'no_quote',
    });
    expect(await trade.paperOptionsPositions(alice)).toEqual([]);

    await trade.cancelOrder(alice, order.id);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '100000', held: '5000', buyingPower: '95000' });
    await trade.cancelOrder(alice, quoteless.id);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '100000', held: '0', buyingPower: '100000' });
  });

  it('with an outside market quoting the contract, a paper buy fills at the ask the chain shows and marks at its bid', async () => {
    const asked: OptionContractTerms[] = [];
    const outside: OptionQuoteSource = {
      quote: (terms) => {
        asked.push(terms);
        if (terms.strike !== '65000') return Promise.resolve({ kind: 'no_contract' });
        return Promise.resolve({
          kind: 'quoted',
          quote: {
            bid: '181.79',
            ask: '216.41',
            iv: '0.7587',
            openInterest: '440.5',
            volume: '11.3',
            delta: '0.04',
            source: {
              name: 'Deribit',
              instrument: 'BTC-TEST-65000-C',
              url: 'https://www.deribit.com/',
              at: new Date(0).toISOString(),
              stale: false,
            },
          },
        });
      },
    };
    const trade = service('100000', outside);
    // The TEST ask is 1,890: priced at or above the outside ask, the buy fills at that ask, not at the TEST figure.
    const bought = await place(trade, CALL, 'buy', '216.5', '1', 'outside-1');
    expect(bought.status).toBe('filled');
    expect(asked[0]).toMatchObject({ underlying: 'BTC', strike: '65000', type: 'call' });
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '99783.59', held: '0' });
    expect((await trade.paperOptionsPositions(alice))[0]).toMatchObject({ qty: '1', cost: '216.41', mark: '181.79' });
    // A contract the outside market doesn't list keeps its TEST figure, as the chain shows it.
    const put = await place(trade, PUT, 'buy', '1730', '1', 'outside-2');
    expect(put.status).toBe('filled');
  });

  it('a paper buy above the paper buying power is refused by name, and nothing is written', async () => {
    const trade = service('3000');
    await place(trade, CALL, 'buy', '1200', '2', 'hold-1'); // holds 2,400
    const caught = await place(trade, CALL, 'buy', '1890', '1', 'over-1').catch((e: unknown) => e);
    expect(caught).toMatchObject({ name: 'TradeError', code: 'trade.paper_options_buying_power' });
    expect(String((caught as Error).message)).toContain('not enough buying power');
    expect(toCcxtError(caught)?.status).toBe(400);
    expect(await db.sql`SELECT id FROM trade.orders WHERE client_order_id = 'over-1'`).toHaveLength(0);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '3000', held: '2400', buyingPower: '600' });
  });

  it('a blank starting balance refuses every paper option order and read by name', async () => {
    const trade = service(null);
    const caught = await place(trade, CALL, 'buy', '2000', '1', 'blank-1').catch((e: unknown) => e);
    expect(caught).toMatchObject({ name: 'TradeError', code: 'trade.paper_options_balance_unset' });
    await expect(trade.paperOptionsAccount(alice)).rejects.toMatchObject({ code: 'trade.paper_options_balance_unset' });
    await expect(trade.paperOptionsPositions(alice)).rejects.toMatchObject({ code: 'trade.paper_options_balance_unset' });
    expect(await db.sql`SELECT id FROM trade.orders`).toHaveLength(0);
    expect(await db.sql`SELECT user_id FROM trade.paper_option_accounts`).toHaveLength(0);
  });

  it('a paper sell closes what is held at the bid and books the P&L; it never sells what is not held', async () => {
    const trade = service('100000');
    await place(trade, CALL, 'buy', '1890', '2', 'open-2');
    await expect(place(trade, CALL, 'sell', '1800', '3', 'too-many')).rejects.toMatchObject({ code: 'trade.paper_option_no_position' });
    const sold = await place(trade, CALL, 'sell', '1800', '1', 'close-1');
    expect(sold.status).toBe('filled');
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: String(100000 - 2 * 1890 + 1830), buyingPower: '98050' });
    expect((await trade.paperOptionsPositions(alice))[0]).toMatchObject({ qty: '1', cost: '1890', realized: '-60' });
  });

  it('expiry expires open paper orders and settles a position at intrinsic value against the underlying mark', async () => {
    const trade = service('100000');
    await place(trade, CALL, 'buy', '1890', '1', 'call-1'); // cash 98,110
    await place(trade, PUT, 'buy', '1730', '1', 'put-1'); // cash 96,380
    const resting = await place(trade, CALL, 'buy', '1000', '1', 'rest-exp');
    await db.sql`UPDATE trade.markets SET option_expiry_at = now() - interval '1 minute' WHERE kind = 'options'`;

    // No mark for the underlying: the open order expires, the positions wait, nothing is invented.
    const waiting = await trade.settlePaperOptions(new Date());
    expect(waiting).toMatchObject({ expiredOrders: 1, settled: 0 });
    expect(waiting.waiting.sort()).toEqual([ids[CALL], ids[PUT]].sort());
    expect((await trade.getOrder(alice, resting.id)).status).toBe('expired');
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '96380', held: '0' });

    marks.set('BTC', '67500');
    expect(await trade.settlePaperOptions(new Date())).toMatchObject({ settled: 2, waiting: [] });
    // The call pays 67,500 − 65,000 = 2,500; the put is out of the money and pays 0.
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: String(96380 + 2500), buyingPower: '98880' });
    const settled = Object.fromEntries((await trade.paperOptionsPositions(alice)).map((p) => [p.symbol, p]));
    expect(settled[CALL]).toMatchObject({ qty: '0', realized: '610', settleMark: '67500' });
    expect(settled[PUT]).toMatchObject({ qty: '0', realized: '-1730', settleMark: '67500' });

    // Never settled twice.
    expect(await trade.settlePaperOptions(new Date())).toMatchObject({ settled: 0 });
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '98880' });
  });

  it('a contract at or past expiry takes no new paper order, so a settled position is never bought into again', async () => {
    const trade = service('100000');
    await place(trade, CALL, 'buy', '1890', '1', 'pre-exp');
    await db.sql`UPDATE trade.markets SET option_expiry_at = now() - interval '1 minute' WHERE kind = 'options'`;
    marks.set('BTC', '67500');
    expect(await trade.settlePaperOptions(new Date())).toMatchObject({ settled: 1 });
    await expect(place(trade, CALL, 'buy', '1890', '1', 'post-exp')).rejects.toMatchObject({ code: 'trade.paper_option_expired' });
    // A retry of the order placed before expiry is still that order.
    expect((await place(trade, CALL, 'buy', '1890', '1', 'pre-exp')).status).toBe('filled');
    expect(await db.sql`SELECT order_id FROM trade.paper_option_orders`).toHaveLength(1);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: String(100000 - 1890 + 2500), held: '0' });
  });

  it('IOC and FOK fill now or are refused with nothing held; post-only rests or is refused', async () => {
    const trade = service('100000');
    for (const tif of ['IOC', 'FOK']) {
      await expect(place(trade, CALL, 'buy', '1000', '1', `rest-${tif}`, tif)).rejects.toMatchObject({
        code: 'trade.paper_option_not_marketable',
      });
      await expect(place(trade, NO_QUOTE, 'buy', '1000', '1', `noq-${tif}`, tif)).rejects.toMatchObject({
        code: 'trade.paper_option_not_marketable',
      });
    }
    expect((await place(trade, CALL, 'buy', '1890', '1', 'ioc-fill', 'IOC')).status).toBe('filled');
    await expect(place(trade, CALL, 'buy', '1890', '1', 'po-take', 'PO')).rejects.toMatchObject({ code: 'trade.paper_option_post_only' });
    expect((await place(trade, CALL, 'buy', '1000', '1', 'po-rest', 'PO')).status).toBe('open');
    await expect(place(trade, CALL, 'buy', '1890', '1', 'gtd', 'GTD')).rejects.toMatchObject({ code: 'trade.invalid_tif' });
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '98110', held: '1000' });
    expect(await db.sql`SELECT order_id FROM trade.paper_option_orders`).toHaveLength(2);
  });

  it('a contract in another quote asset than the paper balance is refused, never mixed', async () => {
    const trade = service('100000');
    await db.sql`UPDATE trade.markets SET quote_asset = 'USDT' WHERE id = ${ids[CALL]!}`;
    // Refused before the balance exists, so it never opens in USDT and the next USDC order still places.
    await expect(place(trade, CALL, 'buy', '1890', '1', 'usdt')).rejects.toMatchObject({ code: 'trade.paper_option_asset_mismatch' });
    expect(await db.sql`SELECT user_id FROM trade.paper_option_accounts`).toHaveLength(0);
    expect((await place(trade, PUT, 'buy', '1730', '1', 'usdc')).status).toBe('filled');
    await db.sql`UPDATE trade.markets SET quote_asset = 'USDC' WHERE id = ${ids[CALL]!}`;
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ asset: 'USDC', cash: String(100000 - 1730), held: '0' });
  });

  it('two identical submissions at once are one order, even when it spends the whole balance', async () => {
    const trade = service('1890');
    const [a, b] = await Promise.all([place(trade, CALL, 'buy', '1890', '1', 'twin'), place(trade, CALL, 'buy', '1890', '1', 'twin')]);
    expect(a.id).toBe(b.id);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '0', held: '0' });
  });

  it('a retry under the same client id is the same order, not a second hold or fill', async () => {
    const trade = service('100000');
    const first = await place(trade, CALL, 'buy', '1890', '1', 'retry-1');
    const again = await place(trade, CALL, 'buy', '1890', '1', 'retry-1');
    expect(again.id).toBe(first.id);
    expect(await trade.paperOptionsAccount(alice)).toMatchObject({ cash: '98110' });
    expect((await trade.paperOptionsPositions(alice))[0]).toMatchObject({ qty: '1' });
  });

  it('no path posts to the ledger or moves a real balance', async () => {
    const trade = service('100000');
    const before = { journal: ledger.journal().length, usdc: await realBalance() };
    const filled = await place(trade, CALL, 'buy', '1890', '1', 'm-fill');
    const rested = await place(trade, CALL, 'buy', '1000', '1', 'm-rest');
    await trade.cancelOrder(alice, rested.id);
    await place(trade, CALL, 'sell', '1830', '1', 'm-sell');
    await place(trade, PUT, 'buy', '1730', '1', 'm-put');
    await expect(place(trade, CALL, 'buy', '999999', '1', 'm-over')).rejects.toMatchObject({ code: 'trade.paper_options_buying_power' });
    await expect(place(service(null), CALL, 'buy', '1890', '1', 'm-blank')).rejects.toMatchObject({
      code: 'trade.paper_options_balance_unset',
    });
    await db.sql`UPDATE trade.markets SET option_expiry_at = now() - interval '1 minute' WHERE kind = 'options'`;
    marks.set('BTC', '50000');
    await trade.settlePaperOptions(new Date());
    expect(filled.status).toBe('filled');
    expect(ledger.journal()).toHaveLength(before.journal);
    expect(await realBalance()).toBe(before.usdc);
    expect(await db.sql`SELECT order_id FROM trade.fills`).toHaveLength(0);
  });
});

describe('the paper option match and payoff', () => {
  const quote = { bid: '100', ask: '110' };
  it('a buy fills at the ask when priced at or above it; a sell at the bid when priced at or below it', () => {
    expect(paperOptionMatch('buy', amt('110'), quote)).toEqual({ kind: 'filled', price: amt('110') });
    expect(paperOptionMatch('buy', amt('109.5'), quote)).toEqual({ kind: 'resting', reason: 'not_marketable' });
    expect(paperOptionMatch('sell', amt('100'), quote)).toEqual({ kind: 'filled', price: amt('100') });
    expect(paperOptionMatch('sell', amt('100.5'), quote)).toEqual({ kind: 'resting', reason: 'not_marketable' });
    expect(paperOptionMatch('buy', amt('1000000'), undefined)).toEqual({ kind: 'resting', reason: 'no_quote' });
  });
  it('intrinsic value is never below zero', () => {
    expect(intrinsicValue('call', amt('100'), amt('130'))).toBe(amt('30'));
    expect(intrinsicValue('call', amt('100'), amt('70'))).toBe(0n);
    expect(intrinsicValue('put', amt('100'), amt('70'))).toBe(amt('30'));
    expect(intrinsicValue('put', amt('100'), amt('130'))).toBe(0n);
  });
});
