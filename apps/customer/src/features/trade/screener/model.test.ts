import { describe, expect, it } from 'vitest';
import type { SavedScreen } from '@intafaced/contracts/watchlists-preferences';
import { savedScreenSchema } from '@intafaced/contracts/watchlists-preferences';
import type { MarketRow, TickerRow } from '../../../data';
import {
  BLANK_FILTERS,
  copyName,
  draftOf,
  filtersOf,
  isBadBound,
  partsSet,
  sameScan,
  screen,
  screenId,
  withoutPart,
  type ScreenFilters,
} from './model';

const PERPS: ScreenFilters = { ...BLANK_FILTERS, kind: 'perpetual' };
const typed = (fields: Record<string, string>, kind: 'perpetual' | 'spot' = 'perpetual') =>
  filtersOf({ ...draftOf({ ...BLANK_FILTERS, ...(kind === 'perpetual' ? { kind } : {}) }), ...fields });
const market = (base: string): MarketRow => ({
  symbol: `${base}-PERP`,
  base,
  quote: 'USDC',
  orderable: true,
  tickSize: '0.1',
  lotSize: '0.1',
  minAmount: null,
  listedAt: null,
});
const ticker = (base: string, changePct24h: string | null): TickerRow => ({
  symbol: `${base}-PERP`,
  last: '100',
  bid: null,
  ask: null,
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h,
  baseVolume24h: null,
  quoteVolume24h: '5000000',
  windowStart: null,
  source: 'server',
});

describe('a bound as a trader types it', () => {
  // Catches: “10m” read as 10, which lets every market through; both are valid numbers.
  it.each([
    ['10m', '10000000'],
    ['2.5K', '2500'],
    ['0.25b', '250000000'],
    ['1,250,000', '1250000'],
    ['5%', '5'],
    ['-0.01', '-0.01'],
    ['1.2345k', '1234.5'],
  ])('%s is %s', (text, plain) => {
    expect(typed({ volumeMin: text }).volumeMin).toBe(plain);
    expect(isBadBound(text)).toBe(false);
  });
  // Catches: a mistyped bound taken for a number, so the list answers a question the trader didn't ask.
  it.each(['1,5', 'ten', '5x', '1.2.3', '--1'])('%s is refused, not guessed at', (text) => expect(isBadBound(text)).toBe(true));
});

describe('funding and open interest', () => {
  const markets = ['BTC', 'ETH', 'NEW'].map(market);
  const tickers = Object.fromEntries(['BTC', 'ETH', 'NEW'].map((base) => [`${base}-PERP`, ticker(base, base === 'NEW' ? null : '0.02')]));
  const figures = {
    funding: { 'BTC-PERP': '0.0001', 'ETH-PERP': '-0.0002', 'NEW-PERP': null },
    openInterest: { 'BTC-PERP': '90000000', 'ETH-PERP': '1000', 'NEW-PERP': null },
  };
  const names = (filters: ScreenFilters) => {
    const found = screen(markets, tickers, filters, null, figures);
    return { rows: found.rows.map((row) => row.market.base), noFigure: found.noFigure, removedBy: found.removedBy };
  };
  // Catches: a market with no figure dropped as if it had failed the filter, with nothing said about it.
  it('screens by them, and counts the market whose figure is missing instead of calling it a miss', () => {
    expect(names(typed({ fundingMin: '0.005' }))).toEqual({ rows: ['BTC'], noFigure: 1, removedBy: null });
    expect(names(typed({ fundingMax: '0' }))).toEqual({ rows: ['ETH'], noFigure: 1, removedBy: null });
    expect(names(typed({ openInterestMin: '50m' }))).toEqual({ rows: ['BTC'], noFigure: 1, removedBy: null });
    expect(names(PERPS)).toEqual({ rows: ['BTC', 'ETH', 'NEW'], noFigure: 0, removedBy: null });
  });
  // Catches: the wrong filter named as the one that emptied the list.
  it('names the bound that left nothing', () =>
    expect(names(typed({ changeMin: '1', openInterestMin: '1b' }))).toEqual({ rows: [], noFigure: 1, removedBy: 'openInterestMin' }));
  // Catches: every screen saved before these filters shown as edited, because a field was added to it.
  it('leaves them off a spot screen, so a screen saved before them reads the same', () => {
    expect(Object.keys(typed({ fundingMin: '1' }, 'spot'))).not.toContain('fundingMin');
    expect(Object.keys(typed({ changeMin: '1' }))).not.toContain('fundingMin');
  });
});

// Catches: one filter's removal that also clears another or changes the kind of market.
it('takes one filter off and leaves the rest', () => {
  const filters = typed({ changeMin: '5', fundingMax: '0', quote: 'USDC' });
  expect(partsSet(filters)).toEqual(['quote', 'changeMin', 'fundingMax']);
  expect(partsSet(withoutPart(filters, 'fundingMax'))).toEqual(['quote', 'changeMin']);
  expect(partsSet(withoutPart(filters, 'changeMin'))).toEqual(['quote', 'fundingMax']);
  expect(partsSet(withoutPart(typed({ quote: 'USDT' }, 'spot'), 'kind'))).toEqual([]);
});

describe('a saved scan', () => {
  const saved = (over: Partial<SavedScreen> = {}): SavedScreen =>
    savedScreenSchema.parse({ id: 's-1', name: 'Movers', filters: PERPS, columns: ['last', 'change'], changeTimeframe: '24h', ...over });
  // Catches: “Save changes” offered on a scan nobody touched, or missing on one that was changed.
  it('is unchanged when only what its market kind never shows differs, and changed by a bound, a column’s place or the sort', () => {
    expect(sameScan(saved(), saved({ columns: ['last', 'change', 'high'], changeTimeframe: '1h' }))).toBe(true);
    expect(sameScan(saved(), saved({ filters: typed({ fundingMin: '1' }) }))).toBe(false);
    expect(sameScan(saved(), saved({ columns: ['change', 'last'] }))).toBe(false);
    expect(sameScan(saved(), saved({ sort: { by: 'openInterest', direction: 'desc' } }))).toBe(false);
  });
  // Catches: a copy that overwrites another scan of the same name, or that the server refuses for a name over its limit.
  it('a copy takes a free name of at most 60 characters and an id of its own', () => {
    const long = saved({ name: 'M'.repeat(60) });
    expect(copyName([long], long.name, 'copy')).toHaveLength(60);
    const first = saved({ id: screenId('Movers copy'), name: 'Movers copy' });
    expect(copyName([saved(), first], 'Movers', 'copy')).toBe('Movers copy 2');
    expect(screenId('Movers copy', [first])).not.toBe(first.id);
  });
});
