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
import { TradeService } from '../controls/test-admission.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks, principalFor } from './testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import { type PaperOptionMarkSource } from './paper-options.js';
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
});
