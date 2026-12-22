import { describe, expect, it } from 'vitest';
import { venueMarketStateSchema } from '@intafaced/contracts/trade-venue-door';
import type { MarketRow } from '../data/types';
import { venueMarketRow } from '../data/venue-market-states';
import type { VenuePosition } from '../features/trade/venue-api';
import type { RiskAmount } from '../shared/last-risk';
import { searchAnswerCopy } from './search-answer-copy';
import { answerAsk, type AnswerWorld } from './search-answers';
import { readAsk } from './search-ask';
import { findMarkets, indexMarkets } from './search-markets';
import { wordInALine } from '../data/market-names';
import { riskLine } from '../features/trade/screen/perps/chart-risk';

const listed = (base: string, names?: unknown): MarketRow =>
  venueMarketRow(
    venueMarketStateSchema.parse({
      symbol: `${base}-PERP`,
      kind: 'perpetual',
      baseAsset: base,
      quoteAsset: 'USDC',
      tickSize: '0.01',
      lotSize: '0.001',
      status: 'trading',
      session: { known: false },
      listing: { opensAt: '2026-01-01T00:00:00Z', delistsAt: null, routing: 'show', open: true, delisted: false },
      ...(names === undefined ? {} : { names }),
    }),
  );
const VOLUMES: Readonly<Record<string, string>> = {
  'xyz:NVDA': '194925000',
  'io:NVDA': '16447000',
  BTC: '900000000',
  'xyz:EWY': '20856000',
};
const ROWS = [
  listed('BTC'),
  listed('io:NVDA', { display: 'NVDA', words: ['nvda', 'nvidia'] }),
  listed('xyz:NVDA', { display: 'NVDA', words: ['nvidia', 'semis'] }),
  listed('xyz:TSLA', { display: 'TSLA', words: ['tesla', 'ev'] }),
  listed('xyz:EWY', { display: 'EWY', words: ['korea', 'etf'] }),
  listed('xyz:KR200', { display: 'KR200', words: ['kospi200', 'korea'] }),
];
const indexOf = (source: readonly MarketRow[]) =>
  indexMarkets({
    source,
    perps: new Set(source.map((row) => row.symbol)),
    tickers: Object.fromEntries(
      source.map(({ symbol, base }) => [
        symbol,
        {
          symbol,
          last: '100',
          bid: null,
          ask: null,
          open24h: null,
          high24h: null,
          low24h: null,
          change24h: null,
          changePct24h: null,
          baseVolume24h: null,
          quoteVolume24h: VOLUMES[base] ?? '1000',
          windowStart: null,
          source: 'server' as const,
        },
      ]),
    ),
    facts: {},
    mainList: 'Venue',
    favorites: [],
    futuresHidden: false,
    desktop: true,
    dollar: 'USDC',
    nameOf: () => null,
    deskOf: (symbol) => `/trade/futures/${symbol}`,
    pageOf: (base) => `/coin/${base}`,
  });
const INDEX = indexOf(ROWS);
const long = (symbol: string): VenuePosition => ({
  symbol,
  side: 'long',
  size: '2',
  entryPrice: '90',
  markPrice: '100',
  unrealisedPnl: '20',
  marginMode: 'cross',
  margin: '20',
  leverageBps: 100_000,
  liquidationPrice: { known: false },
});

function answered(typed: string, held: readonly string[] = [], here: string | null = null) {
  const ask = readAsk(typed, INDEX.coins);
  if (!ask) throw new Error(`"${typed}" was read as a plain search`);
  const world: AnswerWorld = {
    markets: INDEX.tradable,
    named: INDEX,
    account: { connected: true, hidden: false, positions: held.map(long), orders: [], spotFree: null },
    onFutures: true,
    spotForm: false,
    typed,
    top: [],
    here,
    near: () => null,
    t: searchAnswerCopy.forLocale('en').t,
  };
  return answerAsk(ask, world);
}
const opens = (typed: string, held?: readonly string[]) =>
  answered(typed, held).rows.map(({ act }) => (act.do === 'desk' && 'symbol' in act.ask ? act.ask.symbol : act.do));

describe('a name that is two markets', () => {
  // Catches: a trade typed as "nvda" opening on whichever list came first; both markets are valid, so nothing else notices the wrong one.
  it('is asked about before a trade, busiest first, and the answer goes on with the rest of the line', () => {
    for (const typed of ['long nvda $200', 'buy nvidia $200', 'sell 2 nvda', 'tell me when nvda hits 150', 'long korea $200']) {
      const { rows, choose } = answered(typed);
      expect(choose, typed).toBe(true);
      expect(new Set(rows.map((row) => row.act.do)), typed).toEqual(new Set(['type']));
      expect(rows, typed).toHaveLength(2);
    }
    const [busiest, other] = answered('long nvda $200').rows.map(({ act }) => (act.do === 'type' ? act.text : ''));
    expect([busiest, other]).toEqual(['long xyz:nvda-perp $200', 'long io:nvda-perp $200']);
    expect(answered(other!).rows[0]?.act).toMatchObject({ ask: { kind: 'order', symbol: 'io:NVDA-PERP', side: 'buy', value: '200' } });
    expect(answered(other!).rows[0]?.label).toContain('(io)');
    expect(opens('long tesla $200')).toEqual(['xyz:TSLA-PERP']);
  });

  // Catches: closing or trading the busier market while the person's position is in the other one.
  it('offers the one a person holds first; closing takes it, and asks only when they hold both', () => {
    expect(answered('long nvda $200', ['io:NVDA-PERP'], 'xyz:NVDA').rows.map((row) => [row.key, row.tag])).toEqual([
      ['which:io:NVDA-PERP', 'Held'],
      ['which:xyz:NVDA-PERP', 'On desk'],
    ]);
    expect(opens('close nvda', ['io:NVDA-PERP'])).toEqual(['io:NVDA-PERP']);
    expect(opens('sell half my nvda', ['io:NVDA-PERP'])).toEqual(['io:NVDA-PERP']);
    expect(opens('close nvda', ['io:NVDA-PERP', 'xyz:NVDA-PERP'])).toEqual(['type', 'type']);
    expect(opens('close nvda', ['BTC-PERP'])).toEqual([]);
  });
});

describe('R on a chart', () => {
  // Catches: the line filled in from a chart read as another market or with another risk, as when a coin's ticker is an everyday word; the text is valid either way.
  it('writes a line the box reads back as that market, that stop and the last risk', () => {
    const rows = ['BTC', 'ME', 'OP', 'xyz:TSLA', 'xyz:NOW', 'io:NVDA', 'xyz:NVDA'].map((base) => listed(base));
    const index = indexOf(rows);
    const line = (row: MarketRow, stop: string, risk: RiskAmount | null = { in: 'dollars', amount: '200' }) =>
      riskLine({ stop, mark: '45000', word: wordInALine(row, rows), risk });
    expect(line(rows[0]!, '44120')).toEqual({ text: 'long btc risk $200 stop 44,120', picked: { from: 15, to: 18 } });
    expect(line(rows[0]!, '45000')).toBeNull();
    for (const row of rows) {
      const symbolOf = (text: string) => index.tradable.find((one) => one.coin === readAsk(text, index.coins)?.coin)?.symbol;
      const [below, above, first] = [line(row, '44120'), line(row, '45120.5', { in: 'share', percent: '1' }), line(row, '44120', null)];
      expect(readAsk(below!.text, index.coins)).toMatchObject({
        verb: 'buy',
        risk: { in: 'dollars', amount: '200' },
        stop: { in: 'price', price: '44120' },
        unread: [],
      });
      expect(readAsk(above!.text, index.coins)).toMatchObject({
        verb: 'sell',
        risk: { in: 'share', percent: '1' },
        stop: { in: 'price', price: '45120.5' },
        unread: [],
      });
      expect(readAsk(first!.text, index.coins)).toMatchObject({ verb: 'buy', awaits: 'risk', unread: [] });
      expect([below, above, first].map((one) => symbolOf(one!.text))).toEqual([row.symbol, row.symbol, row.symbol]);
    }
  });
});

describe('the names the venue says', () => {
  // Catches: an odd names answer failing the whole market list, or a word such as a leverage read as a market; the listing still parses either way.
  it('an odd names answer leaves the markets and the names already known as they were', () => {
    const bases = ['BTC', 'xyz:NVDA', 'xyz:TSLA'];
    const without = indexOf(bases.map((base) => listed(base)));
    for (const odd of [null, 'NVDA', { display: 7 }, { display: 'NVDA', words: 'nvidia' }, { display: 'x'.repeat(500), words: [] }]) {
      const index = indexOf(bases.map((base) => listed(base, odd)));
      expect([...index.coins]).toEqual([...without.coins]);
      expect(index.tradable).toEqual(without.tradable);
    }
    const numbers = indexOf([listed('BTC'), listed('xyz:KORU', { display: 'KORU', words: ['3x', '2513'] })]);
    expect(['3x', '2513'].map((word) => numbers.coins.get(word))).toEqual([undefined, undefined]);
  });

  // Catches: the market people mean by a ticker or a name listed under a busier one that only mentions it.
  it('search puts the exact ticker first, then the exact name, then the busiest', () => {
    const found = (text: string) => findMarkets(INDEX, text, { ranked: true, futuresFirst: true }).map((market) => market.symbol);
    expect(found('nvidia')).toEqual(['xyz:NVDA-PERP', 'io:NVDA-PERP']);
    expect(found('korea')).toEqual(['xyz:EWY-PERP', 'xyz:KR200-PERP']);
    expect(found('tesla')).toEqual(['xyz:TSLA-PERP']);
  });
});
