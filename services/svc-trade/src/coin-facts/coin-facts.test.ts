// intafaced#13947: the asset panel's market cap, supply and description, read by svc-trade from CoinPaprika's free public
// API. The replies below are in the source's own v1 shapes (search, tickers, coins), every figure labelled TEST.
import { describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger } from '@intafaced/ledger-client';
import type { Sql } from 'postgres';
import { TRADE_COIN_FACTS } from '@intafaced/contracts/trade-coin-facts-procedures';
import { layeredTradeService } from '../controls/test-admission.js';
import { createTradeRouter } from '../router.js';
import { PUBLISHED_TEST_FEE_SCHEDULE, READY_MARKET_LIFECYCLE, StubMatching, StubPerks } from '../spot/testing.js';
import { tradeLedgerOver } from '../trade-ledger.js';
import {
  COIN_FACTS_KEEP_MS,
  COIN_FACTS_UNREAD,
  COINPAPRIKA_API_BASE,
  createCoinFacts,
  plainDecimal,
  shortDescription,
  type CoinFactsReader,
} from './coin-facts.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');

/** TEST replies in the source's shapes: two coins share the ticker TST; the better ranked one is the coin. */
const SEARCH = `{"currencies":[
  {"id":"tst-test-copy","name":"TEST Copy","symbol":"TST","rank":812,"is_new":false,"is_active":true,"type":"token"},
  {"id":"tst-test-coin","name":"TEST Coin","symbol":"TST","rank":7,"is_new":false,"is_active":true,"type":"coin"},
  {"id":"tst-test-dead","name":"TEST Dead","symbol":"TST","rank":1,"is_new":false,"is_active":false,"type":"coin"},
  {"id":"tstx-other","name":"Other","symbol":"TSTX","rank":2,"is_new":false,"is_active":true,"type":"coin"}]}`;
const TICKER = `{"id":"tst-test-coin","name":"TEST Coin","symbol":"TST","rank":7,
  "circulating_supply":19876543.123456789012345678,"total_supply":20000000,"max_supply":21000000,
  "last_updated":"2026-12-06T09:58:00Z",
  "quotes":{"USD":{"price":60000.12,"market_cap":1192592587407,"volume_24h":1e10}}}`;
const COIN = `{"id":"tst-test-coin","name":"TEST Coin","symbol":"TST",
  "description":"TEST Coin is a <b>test</b> coin.\\n\\nThis second paragraph is left out."}`;

type Reply = { status: number; body: string } | Error;

function source(replies: Record<string, Reply>) {
  const calls: string[] = [];
  const fetch: typeof globalThis.fetch = async (url) => {
    const path = String(url).slice(COINPAPRIKA_API_BASE.length);
    calls.push(path);
    const key = Object.keys(replies).find((k) => path.startsWith(k));
    const reply = key === undefined ? { status: 404, body: '{"error":"id not found"}' } : replies[key]!;
    if (reply instanceof Error) throw reply;
    return new Response(reply.body, { status: reply.status });
  };
  return { fetch, calls };
}

const known = {
  '/search': { status: 200, body: SEARCH },
  '/tickers/tst-test-coin': { status: 200, body: TICKER },
  '/coins/tst-test-coin': { status: 200, body: COIN },
};

describe('a coin the source knows', () => {
  it('answers its market cap, circulating, total and maximum supply and a short description, each as the source sent it', async () => {
    const { fetch, calls } = source(known);
    const facts = await createCoinFacts({ fetch, now: () => NOW }).facts('TST');
    expect(facts).toEqual({
      status: 'known',
      asset: 'TST',
      name: 'TEST Coin',
      description: 'TEST Coin is a test coin.',
      marketCapUsd: '1192592587407',
      // Never rounded through a float: the source's own digits, to 18 places.
      circulatingSupply: '19876543.123456789012345678',
      totalSupply: '20000000',
      maxSupply: '21000000',
      updatedAt: '2026-12-06T09:58:00.000Z',
      source: { name: 'CoinPaprika', url: 'https://coinpaprika.com/coin/tst-test-coin/', readAt: NOW.toISOString() },
    });
    expect(calls[0]).toBe('/search?q=TST&c=currencies&modifier=symbol_search&limit=250');
    expect(TRADE_COIN_FACTS.output.parse(facts)).toEqual(facts);
  });

  it('leaves a figure the source does not publish blank: no cap on supply (0), no market cap, no description', async () => {
    const ticker = TICKER.replace('"max_supply":21000000', '"max_supply":0').replace('"market_cap":1192592587407', '"market_cap":0');
    const { fetch } = source({
      ...known,
      '/tickers/tst-test-coin': { status: 200, body: ticker },
      '/coins/tst-test-coin': { status: 404, body: '{}' },
    });
    const facts = await createCoinFacts({ fetch, now: () => NOW }).facts('TST');
    expect(facts).toMatchObject({ status: 'known', maxSupply: null, marketCapUsd: null, description: null, totalSupply: '20000000' });
    expect(TRADE_COIN_FACTS.output.parse(facts)).toEqual(facts);
  });
});

describe('a coin the source does not know', () => {
  it('says so, naming the source and when it was read; nothing is invented', async () => {
    const { fetch, calls } = source({ '/search': { status: 200, body: '{"currencies":[]}' } });
    const facts = await createCoinFacts({ fetch, now: () => NOW }).facts('NOPE');
    expect(facts).toEqual({
      status: 'unknown',
      asset: 'NOPE',
      source: { name: 'CoinPaprika', url: 'https://coinpaprika.com/', readAt: NOW.toISOString() },
    });
    expect(calls).toHaveLength(1);
  });

  it('does not take a coin with only an inactive or unranked match for the ticker', async () => {
    const only =
      '{"currencies":[{"id":"a","name":"A","symbol":"QQ","rank":0,"is_active":true},{"id":"b","name":"B","symbol":"QQ","rank":3,"is_active":false}]}';
    const { fetch: f2 } = source({ '/search': { status: 200, body: only } });
    expect((await createCoinFacts({ fetch: f2, now: () => NOW }).facts('QQ')).status).toBe('unknown');
  });
});

describe('a read that fails', () => {
  it.each([
    ['the source is not reached', { '/search': new Error('connect ECONNREFUSED') }],
    ['the source answers 429', { '/search': { status: 429, body: '' } }],
    ['the search is not JSON', { '/search': { status: 200, body: '<html>' } }],
    ['the search has no list', { '/search': { status: 200, body: '{}' } }],
    ['the ticker fails', { ...known, '/tickers/tst-test-coin': { status: 500, body: '' } }],
  ] as const)('refuses trade.coin_facts_unread when %s, and keeps nothing', async (_why, replies) => {
    const { fetch, calls } = source(replies as Record<string, Reply>);
    const reader = createCoinFacts({ fetch, now: () => NOW });
    await expect(reader.facts('TST')).rejects.toMatchObject({ code: COIN_FACTS_UNREAD });
    const before = calls.length;
    await expect(reader.facts('TST')).rejects.toMatchObject({ code: COIN_FACTS_UNREAD });
    expect(calls.length).toBeGreaterThan(before);
  });
});

describe('the source is read once per coin per keep period', () => {
  it('serves a coin again from what it read, and reads anew once the period has passed', async () => {
    let now = NOW.getTime();
    const { fetch, calls } = source(known);
    const reader = createCoinFacts({ fetch, now: () => new Date(now) });
    await Promise.all([reader.facts('TST'), reader.facts('tst')]);
    expect(calls).toHaveLength(3);
    now += COIN_FACTS_KEEP_MS - 1;
    await reader.facts('TST');
    expect(calls).toHaveLength(3);
    now += 1;
    await reader.facts('TST');
    expect(calls).toHaveLength(6);
  });
});

describe('figures as plain decimals', () => {
  it.each([
    ['19876543', '19876543'],
    ['1.5e3', '1500'],
    ['1e21', '1000000000000000000000'],
    ['2.5E-3', '0.0025'],
    ['0.1000000000000000000009', '0.1'],
    ['0', null],
    ['-5', null],
    ['NaN', null],
  ])('%s is %s', (raw, out) => expect(plainDecimal(raw)).toBe(out));
  it('a number that did not come as source text is refused, never converted', () => expect(plainDecimal(5)).toBeNull());
});

describe('a short description', () => {
  it('is the first paragraph, cut at a sentence end when long', () => {
    const long = `${'TEST sentence here. '.repeat(40)}`;
    const out = shortDescription(long);
    expect(out!.length).toBeLessThanOrEqual(600);
    expect(out!.endsWith('.')).toBe(true);
    expect(shortDescription('   ')).toBeNull();
  });
});

describe('coins.facts on the router', () => {
  const trade = new (layeredTradeService())(
    {} as Sql,
    tradeLedgerOver(new MemoryLedger()),
    new StubMatching(),
    new StubPerks(),
    new MemoryEventBus('svc-trade'),
    { feeSchedule: PUBLISHED_TEST_FEE_SCHEDULE, marketLifecycle: READY_MARKET_LIFECYCLE },
  );
  const callerWith = (reader: CoinFactsReader | null) => {
    const args: unknown[] = [trade];
    args[26] = reader;
    return createTradeRouter(...(args as Parameters<typeof createTradeRouter>)).createCaller({ principal: null } as never);
  };

  it('answers anyone, signed in or not, with the reader’s facts', async () => {
    const { fetch } = source(known);
    const facts = await callerWith(createCoinFacts({ fetch, now: () => NOW })).coins.facts({ asset: 'TST' });
    expect(facts.status).toBe('known');
  });

  it('refuses a source that fails, and a service with no source wired, as trade.coin_facts_unread (503)', async () => {
    const { fetch } = source({ '/search': { status: 503, body: '' } });
    for (const reader of [createCoinFacts({ fetch, now: () => NOW }), null]) {
      await expect(callerWith(reader).coins.facts({ asset: 'TST' })).rejects.toMatchObject({
        code: 'SERVICE_UNAVAILABLE',
        cause: { code: COIN_FACTS_UNREAD },
      });
    }
  });

  it('refuses a ticker that is not one', async () => {
    await expect(callerWith(null).coins.facts({ asset: 'BTC/USDT' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });
});
