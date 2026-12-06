import { readFileSync } from 'node:fs';
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { optionsCatalogueAnswer } from '@intafaced/contracts/trade-call-schemas';
import { listOptionsCatalogue } from './options-catalogue.js';
import { deribitDayVolume, deribitInstrument, deribitQuotes, optionQuoteSource, optionsVolumeReader } from './options-outside-quotes.js';
import { optionsVolumeAnswer } from '@intafaced/contracts/trade-options-volume-procedures';
import type { OutsideFetch } from '../market-facts/outside-json.js';

/** Deribit's own ticker answers, recorded on 6 Dec 2026 and trimmed to the fields read. */
const tickers = Object.fromEntries(
  ['BTC-29JAN27-55000-C', 'BTC-29JAN27-65000-P', 'ETH-26MAR27-2000-P', 'missing'].map((name) => [
    name,
    readFileSync(new URL(`./fixtures/deribit-ticker-${name}.json`, import.meta.url), 'utf8'),
  ]),
);

function deribit() {
  const asked: string[] = [];
  const fetch: OutsideFetch = (url) => {
    const instrument = new URL(url).searchParams.get('instrument_name') ?? '';
    asked.push(instrument);
    const body = tickers[instrument];
    return Promise.resolve(body ? new Response(body) : new Response(tickers.missing, { status: 400 }));
  };
  return { fetch, asked };
}

const JAN = new Date('2027-01-29T08:00:00Z');
const MAR = new Date('2027-03-26T08:00:00Z');

describe("The options chain's quotes from Deribit's public market data (#13946)", () => {
  it("names each contract by Deribit's instrument: the coin-settled two by coin, any other by its USDC options", () => {
    expect(deribitInstrument({ underlying: 'BTC', expiry: JAN, strike: '55000', type: 'call' })).toBe('BTC-29JAN27-55000-C');
    expect(deribitInstrument({ underlying: 'ETH', expiry: MAR, strike: '2000', type: 'put' })).toBe('ETH-26MAR27-2000-P');
    expect(deribitInstrument({ underlying: 'XRP', expiry: new Date('2027-01-09T08:00:00Z'), strike: '0.5', type: 'put' })).toBe(
      'XRP_USDC-9JAN27-0d5-P',
    );
  });

  it("gives a BTC call's bid, ask, volatility, open interest, volume and delta from one snapshot, in dollars at its underlying", async () => {
    const { fetch } = deribit();
    const read = await deribitQuotes({ fetch }).quote({ underlying: 'BTC', expiry: JAN, strike: '55000', type: 'call' });
    expect(read).toEqual({
      kind: 'quoted',
      quote: {
        // 0.0365 BTC and 0.0375 BTC at the snapshot's underlying, 43,067.19.
        bid: '1571.95',
        ask: '1615.02',
        iv: '0.7573',
        openInterest: '1579.4',
        volume: '1647.2',
        delta: '0.24465',
        source: {
          name: 'Deribit',
          instrument: 'BTC-29JAN27-55000-C',
          url: 'https://www.deribit.com/',
          at: '2026-12-06T01:12:43.273Z',
          stale: false,
        },
      },
    });
  });

  it('a put keeps its delta below zero', async () => {
    const { fetch } = deribit();
    const read = await deribitQuotes({ fetch }).quote({ underlying: 'ETH', expiry: MAR, strike: '2000', type: 'put' });
    expect(read.kind === 'quoted' && read.quote.delta).toMatch(/^-0\.\d+$/);
  });

  it('a contract the market does not list answers no_contract; a market that cannot be reached answers unread, not kept', async () => {
    const { fetch } = deribit();
    expect(await deribitQuotes({ fetch }).quote({ underlying: 'BTC', expiry: JAN, strike: '55001', type: 'call' })).toEqual({
      kind: 'no_contract',
    });
    let calls = 0;
    const down = deribitQuotes({
      fetch: () => {
        calls += 1;
        return Promise.reject(new Error('ECONNRESET'));
      },
    });
    const terms = { underlying: 'BTC', expiry: JAN, strike: '55000', type: 'call' } as const;
    expect(await down.quote(terms)).toEqual({ kind: 'unread' });
    expect(await down.quote(terms)).toEqual({ kind: 'unread' });
    expect(calls).toBe(2);
  });

  it('reads each contract once inside thirty seconds, and again after', async () => {
    let now = 0;
    const { fetch, asked } = deribit();
    const source = deribitQuotes({ fetch, now: () => now });
    const terms = { underlying: 'BTC', expiry: JAN, strike: '65000', type: 'put' } as const;
    await Promise.all([source.quote(terms), source.quote(terms)]);
    await source.quote(terms);
    expect(asked).toEqual(['BTC-29JAN27-65000-P']);
    now += 30_000;
    await source.quote(terms);
    expect(asked).toHaveLength(2);
  });

  it('a failed read stands in the last quote for five minutes, never older: past that the contract reads unread', async () => {
    let now = 0;
    let down = false;
    const { fetch: up } = deribit();
    const fetch: OutsideFetch = (url, init) => (down ? Promise.reject(new Error('ECONNRESET')) : up(url, init));
    const source = deribitQuotes({ fetch, now: () => now });
    const terms = { underlying: 'BTC', expiry: JAN, strike: '65000', type: 'put' } as const;
    const first = await source.quote(terms);
    expect(first.kind).toBe('quoted');
    down = true;
    now += 60_000;
    // The last good quote stands in, marked stale, so the chain and the ticket say its time beside it.
    const standIn = await source.quote(terms);
    expect(standIn.kind === 'quoted' && standIn.quote).toEqual(
      first.kind === 'quoted' && { ...first.quote, source: { ...first.quote.source, stale: true } },
    );
    expect(first.kind === 'quoted' && first.quote.source.stale).toBe(false);
    now += 4 * 60_000;
    expect(await source.quote(terms)).toEqual({ kind: 'unread' });
  });

  it('a first read of a 500-contract page keeps a fixed number of reads in flight, and every contract is quoted (#14030)', async () => {
    let inFlight = 0;
    let most = 0;
    const asked = new Set<string>();
    const fetch: OutsideFetch = async (url) => {
      asked.add(new URL(url).searchParams.get('instrument_name') ?? '');
      inFlight += 1;
      most = Math.max(most, inFlight);
      // The market answers a few turns later, so reads started together overlap.
      for (let turn = 0; turn < 3; turn += 1) await Promise.resolve();
      inFlight -= 1;
      return new Response(tickers['BTC-29JAN27-55000-C']);
    };
    const source = deribitQuotes({ fetch });
    const page = Array.from(
      { length: 500 },
      (_, i) => ({ underlying: 'BTC', expiry: JAN, strike: String(10_000 + i * 100), type: 'call' }) as const,
    );
    const reads = await Promise.all(page.map((terms) => source.quote(terms)));
    // A fixed eight at once, however long the page.
    expect(most).toBe(8);
    expect(asked.size).toBe(500);
    expect(reads.every((read) => read.kind === 'quoted')).toBe(true);
  });

  it('no source set: none', () => {
    expect(optionQuoteSource('')).toBeNull();
  });
});

describe("The catalogue shows the outside market's quote in place of a TEST figure, named and dated (#13946)", () => {
  const row = (symbol: string, strike: string, type: 'call' | 'put', expiry: Date) => ({
    id: `id-${symbol}`,
    symbol,
    base_asset: 'BTC',
    option_expiry_at: expiry,
    option_strike: strike,
    option_type: type,
    option_style: 'european',
    settlement_fixing: 'TEST paper: no price source',
    paper: true,
  });
  const ROWS = [row('TESTBTC55000C/USDC', '55000', 'call', JAN), row('TESTBTC55001C/USDC', '55001', 'call', JAN)];
  // A stand-in for the database that answers the two listed rows to the one select the catalogue makes.
  const sql: Sql = (() => Promise.resolve(ROWS)) as never;
  const reader: Principal = {
    sub: 'u',
    userId: 'u',
    sid: 's',
    scopes: ['trade:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
  const TEST = new Map([
    [
      'TESTBTC55000C/USDC',
      {
        bid: '6600',
        ask: '6810',
        iv: '0.56',
        openInterest: '162',
        volume: '67',
        chanceOfProfit: { buy: '0.4', sell: '0.6' },
        delta: '0.73',
      },
    ],
    ['TESTBTC55001C/USDC', { bid: '1', ask: '2', iv: '0.5', openInterest: '1', volume: '1', chanceOfProfit: { buy: '0.4', sell: '0.6' } }],
  ]);

  it('a quoted contract shows the real figures, not TEST; one the market does not list keeps its TEST figure and says why', async () => {
    const { fetch } = deribit();
    const page = await listOptionsCatalogue(sql, reader, { limit: 500 }, '', TEST, deribitQuotes({ fetch }));
    expect(optionsCatalogueAnswer.parse(page)).toEqual(page);
    expect(page.quoteReason).toBeNull();
    expect(page.rows[0]).toMatchObject({
      symbol: 'TESTBTC55000C/USDC',
      bid: '1571.95',
      ask: '1615.02',
      iv: '0.7573',
      openInterest: '1579.4',
      volume: '1647.2',
      delta: '0.24465',
      chanceOfProfit: null,
      test: false,
      quoteSource: { name: 'Deribit', instrument: 'BTC-29JAN27-55000-C' },
      quoteReason: null,
    });
    expect(page.rows[1]).toMatchObject({ bid: '1', test: true, quoteSource: null, quoteReason: 'no_outside_contract' });
  });

  it('with no source set the page says no quote feed, as before', async () => {
    const page = await listOptionsCatalogue(sql, reader, { limit: 500 }, '', TEST, null);
    expect(page.quoteReason).toBe('no_quote_feed');
    expect(page.rows[0]).toMatchObject({ bid: '6600', test: true, quoteSource: null, quoteReason: 'no_quote_feed' });
  });
});

describe("The asset panel's options volume: contracts traded on the coin in 24 hours, from Deribit's book summaries (#13946)", () => {
  const SUMMARY = {
    BTC: readFileSync(new URL('./fixtures/deribit-summary-BTC.json', import.meta.url), 'utf8'),
    USDC: readFileSync(new URL('./fixtures/deribit-summary-USDC.json', import.meta.url), 'utf8'),
  };
  const summaries = () => {
    const asked: string[] = [];
    const fetch: OutsideFetch = (url) => {
      const currency = new URL(url).searchParams.get('currency') as keyof typeof SUMMARY;
      asked.push(currency);
      return Promise.resolve(new Response(SUMMARY[currency]));
    };
    return { fetch, asked };
  };

  it('sums every option on the coin, coin-settled for BTC and USDC-settled for SOL, exactly', async () => {
    const { fetch } = summaries();
    const reader = deribitDayVolume({ fetch, now: () => Date.parse('2026-12-06T01:15:00Z') });
    expect(await reader.dayVolume('BTC')).toEqual({
      status: 'known',
      asset: 'BTC',
      volume: '759.4',
      readAt: '2026-12-06T01:15:00.000Z',
      source: { name: 'Deribit', url: 'https://www.deribit.com/' },
    });
    expect(await reader.dayVolume('SOL')).toMatchObject({ status: 'known', volume: '1370' });
    expect(optionsVolumeAnswer.parse(await reader.dayVolume('XRP'))).toMatchObject({ volume: '27000' });
  });

  it('a coin the market lists no options on answers none, never zero', async () => {
    const { fetch } = summaries();
    expect(await deribitDayVolume({ fetch }).dayVolume('PURR')).toMatchObject({ status: 'none', asset: 'PURR' });
  });

  it('one read a currency every five minutes; unreachable with nothing kept refuses by name; no source set refuses', async () => {
    let now = 0;
    const { fetch, asked } = summaries();
    const reader = deribitDayVolume({ fetch, now: () => now });
    await Promise.all([reader.dayVolume('SOL'), reader.dayVolume('XRP'), reader.dayVolume('BTC')]);
    expect(asked.sort()).toEqual(['BTC', 'USDC']);
    now += 5 * 60_000;
    await reader.dayVolume('BTC');
    expect(asked).toHaveLength(3);
    const down = deribitDayVolume({ fetch: () => Promise.reject(new Error('ECONNRESET')) });
    await expect(down.dayVolume('BTC')).rejects.toMatchObject({ code: 'trade.options_volume_unavailable' });
    await expect(optionsVolumeReader('').dayVolume('BTC')).rejects.toMatchObject({ code: 'trade.options_volume_source_unset' });
  });
});
