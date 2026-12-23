// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Entry } from './select';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const reads = vi.hoisted(() => ({
  days: { status: 'loading' } as unknown,
  spot: { status: 'empty' } as unknown,
  fine: { status: 'loading' } as unknown,
}));
vi.mock('../../../../data/venue-day', async (original) => ({
  ...(await original<object>()),
  useVenueSpan: (symbol: string | null) => (symbol === null ? { status: 'empty' } : reads.fine),
}));
vi.mock('./deps', async (original) => {
  const real = await original<typeof import('./deps')>();
  const asked = (read: unknown, symbols: readonly string[]) => {
    const r = read as { status: string; data?: Record<string, unknown> };
    if (r.status !== 'ready' || !r.data) return read;
    return { ...r, data: Object.fromEntries(Object.entries(r.data).filter(([symbol]) => symbols.includes(symbol))) };
  };
  return {
    ...real,
    useSparklines: (symbols: readonly string[]) => asked(reads.spot, symbols),
    useVenueDays: (symbols: readonly string[]) => asked(reads.days, symbols),
  };
});

import { Board } from './Board';
import { TestSessionProvider } from '../../../session';

const perp = (base: string, volume: string, orderable = true): Entry => ({
  market: {
    symbol: `${base}-PERP`,
    base,
    quote: 'USDC',
    orderable,
    tickSize: '0.1',
    lotSize: '0.001',
    minAmount: null,
    listedAt: null,
  },
  ticker: {
    symbol: `${base}-PERP`,
    last: '100',
    bid: null,
    ask: null,
    open24h: null,
    high24h: null,
    low24h: null,
    change24h: null,
    changePct24h: '0.01',
    baseVolume24h: null,
    quoteVolume24h: volume,
    windowStart: null,
    source: 'server',
  },
  perp: { maxLeverage: null, funding1h: null, openInterest: null },
});

const spot = (base: string, volume: string): Entry => {
  const { market, ticker } = perp(base, volume);
  const symbol = `${base}-USDC`;
  return { market: { ...market, symbol }, ticker: { ...ticker!, symbol } };
};

let host: HTMLDivElement;
let root: Root;
const draw = (...entries: Entry[]) =>
  act(() =>
    root.render(
      <TestSessionProvider value={{ session: null }}>
        <Board entries={entries} mode="pro" />
      </TestSessionProvider>,
    ),
  );
const trade = () => [...host.querySelectorAll('[data-testid="mkt-hero"] a')].find((a) => a.textContent?.startsWith('Trade'));
const expectTrade = (base: string) => {
  expect(trade()?.textContent).toBe(`Trade ${base}-PERP`);
  expect(trade()?.getAttribute('href')).toContain(`${base}-PERP`);
};

beforeEach(() => {
  reads.days = { status: 'loading' };
  reads.spot = { status: 'empty' };
  reads.fine = { status: 'loading' };
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

it('stays on its market when another market’s day line arrives first', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expect(host.querySelector('[data-testid="mkt-hero"]')?.textContent).toMatch(/Open interest.*Funding 1h.*Max leverage/);
  expectTrade('BTC');
  reads.days = { status: 'ready', asOf: 1, data: { 'ETH-PERP': { closes: ['1', '2'], high: '2', low: '1' } } };
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expectTrade('BTC');
});

it('stays on its market when another becomes the most traded, until the person picks another', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  draw(perp('BTC', '900'), perp('ETH', '1000'));
  expectTrade('BTC');
  const eth = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="mkt-hero"] button')].find((b) => b.textContent === 'ETH');
  act(() => eth!.click());
  expectTrade('ETH');
  draw(perp('BTC', '2000'), perp('ETH', '1000'));
  expectTrade('ETH');
});

it('replaces a market that closes, and stays on the replacement when it opens again', () => {
  draw(perp('BTC', '900'), perp('ETH', '500'));
  draw(perp('BTC', '900', false), perp('ETH', '500'));
  expectTrade('ETH');
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expectTrade('ETH');
});

it('offers no Trade button until the first spot market’s day is read, then opens on a market with a day to draw', () => {
  reads.spot = { status: 'loading' };
  draw(spot('PURR', '900'), perp('SOL', '500'));
  expect(host.querySelector('[data-testid="mkt-hero"]')).toBeNull();
  reads.spot = { status: 'ready', asOf: 1, data: {} };
  draw(spot('PURR', '900'), perp('SOL', '500'));
  expectTrade('SOL');
});

it('keeps a lit chip for its market when four other coins trade more', () => {
  draw(perp('BTC', '900'));
  draw(perp('BTC', '1'), perp('ETH', '9'), perp('SOL', '8'), perp('XRP', '7'), perp('DOGE', '6'));
  expectTrade('BTC');
  expect(host.querySelector('[data-testid="mkt-hero"] [aria-pressed="true"]')?.textContent).toBe('BTC');
});

// Catches: a venue-listed spot market charting our own engine's candles beside the venue's price; both reads type as Decimal[], so only the drawn figures show it.
it('draws a venue spot market’s day from the venue’s candles, not our own engine’s (#15698)', () => {
  const btc = spot('BTC', '900');
  const venueBtc: Entry = { ...btc, market: { ...btc.market, venue: true }, ticker: { ...btc.ticker!, last: '60010' } };
  reads.spot = { status: 'ready', asOf: 1, data: { 'BTC-USDC': ['64990', '65186.35'] } };
  reads.days = { status: 'ready', asOf: 1, data: { 'BTC-USDC': { closes: ['59981.3', '60010'], high: '60010', low: '59981.3' } } };
  act(() =>
    root.render(
      <TestSessionProvider value={{ session: { userId: 'test' } }}>
        <Board entries={[perp('BTC', '8000'), venueBtc]} mode="simple" />
      </TestSessionProvider>,
    ),
  );
  expect(host.querySelector('[data-testid="mkt-hero"] .app-gridlink')?.getAttribute('href')).toBe('/coin/BTC?quote=USDC');
  expect(
    host.querySelector('[data-testid="mkt-hero"] a.app-key[href="/coin/BTC?quote=USDC"]')?.textContent,
    'a USDC pair the simple buy trades opens its coin page (#16126)',
  ).toBe('Buy BTC');
  draw(venueBtc);
  const hero = host.querySelector('[data-testid="mkt-hero"]')!.textContent ?? '';
  expect(hero).not.toMatch(/Open interest|Funding 1h|Max leverage/);
  expect(hero).not.toContain('65,186.35');
  expect(hero).not.toContain('64,990');
  const chart = host.querySelector<HTMLElement>('[data-testid="mkt-hero"] [role="slider"]');
  if (!chart) throw new Error('Missing venue price history');
  expect(chart.getAttribute('aria-valuetext')).toBe('60,010.0 USDC 2 / 2');
  act(() => {
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  expect(chart.getAttribute('aria-valuetext')).toBe('59,981.3 USDC 1 / 2');
  act(() => {
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  expect(chart.getAttribute('aria-valuetext')).toBe('60,010.0 USDC 2 / 2');
  const history = host.querySelector('[data-testid="mkt-hero"] table');
  expect(history?.querySelector('caption')?.textContent).toBe('BTC/USDC, last 24 hours');
  expect(Array.from(history?.querySelectorAll('th[scope="row"]') ?? [], (cell) => cell.textContent)).toEqual(['1 / 2', '2 / 2']);
  expect(Array.from(history?.querySelectorAll('td') ?? [], (cell) => cell.textContent)).toEqual(['59,981.3 USDC', '60,010.0 USDC']);
  expect(hero).toContain('24h low59,981.3 USDC');
  expect(hero).toContain('24h high60,010.0 USDC');
});

// Catches: pricing an hourly close at the wrong horizontal position when an interval is missing.
it('uses the venue time for the trace, cursor and table, with no invented candles', () => {
  reads.days = {
    status: 'ready',
    asOf: 1,
    data: {
      'BTC-PERP': {
        opensAt: ['2026-12-14T00:00:00Z', '2026-12-14T01:00:00Z', '2026-12-14T04:00:00Z'],
        closes: ['100', '101', '102'],
        high: '103',
        low: '99',
      },
    },
  };
  draw(perp('BTC', '100'));
  const chart = host.querySelector<HTMLElement>('[data-testid="mkt-hero"] [role="slider"]');
  if (!chart) throw new Error('Missing price history');
  expect(chart.querySelector('[data-line]')?.getAttribute('d')).toBe('M0 92L250 50M981.481 8H1000');
  act(() => {
    chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
  });
  expect(chart.querySelector('.app-scale__reticle')?.getAttribute('style')).toContain('25%');
  const rows = host.querySelectorAll('[data-testid="mkt-hero"] tbody th');
  expect(rows.length).toBe(3);
  expect(rows[1]?.textContent).toMatch(/\d\d:\d\d/);
  expect(chart.getAttribute('aria-valuetext')).toContain(rows[1]?.textContent);
  expect(Array.from(host.querySelectorAll('.app-scale__values span'), (s) => s.textContent)).toEqual(['102.0', '101.0', '100.0']);
});

// Catches: FeaturedMarket painting directional color on null/zero 24h change or synthetic null gap padding.
it('paints FeaturedMarket directionally only for real 24h timed endpoints, never on null/zero 24h change or padded/trailing gaps', () => {
  const hr = (h: number) => new Date(Date.UTC(2026, 11, 14, h)).toISOString();
  const bar = (h: number, o: string, c: string) => ({
    openAt: hr(h),
    openPrice: o,
    highPrice: c,
    lowPrice: o,
    closePrice: c,
    baseVolume: '10',
  });
  const day = (opensAt: string[], closes: (string | null)[], candles: unknown[]) => ({
    status: 'ready',
    asOf: 1,
    data: { 'BTC-PERP': { opensAt, closes, candles, high: '105', low: '100' } },
  });
  const show = (changePct24h: string | null) => {
    const e = perp('BTC', '900');
    draw({ ...e, ticker: { ...e.ticker!, changePct24h } });
  };
  const paint = () => host.querySelectorAll('[data-testid="mkt-hero"] .app-scale :is(.app-gain, .app-down)').length;
  reads.days = day([hr(0), hr(10), hr(23)], ['99', '106', '100'], [bar(0, '100', '99'), bar(10, '99', '106'), bar(23, '106', '100')]);
  draw(perp('BTC', '900'), perp('ETH', '500'));
  expect(paint()).toBe(0);
  expect(host.querySelector('[data-testid="mkt-mover"] .app-spark--flat')).not.toBeNull();
  const day24 = day([hr(0), hr(10), hr(23)], ['101', '103', '105'], [bar(0, '100', '101'), bar(10, '101', '103'), bar(23, '103', '105')]);

  reads.days = day24;
  show(null);
  expect(paint()).toBe(0);
  show('0');
  expect(paint()).toBe(0);
  reads.days = day(
    [hr(0), hr(1), hr(2), hr(23)],
    [null, '101', '105', null],
    [undefined, bar(1, '100', '101'), bar(2, '101', '105'), undefined],
  );
  show('0.05');
  expect(paint()).toBe(0);
  expect(host.querySelector('[data-testid="mkt-hero"] .app-scale__tools')?.textContent).toContain('No trades in the level parts');
  expect(host.querySelector('[data-testid="mkt-hero"] [role="slider"]')?.getAttribute('aria-valuetext')).toContain('105.0 USDC');
  reads.days = day([hr(0), hr(1), hr(23)], ['101', '105', null], [bar(0, '100', '101'), bar(1, '101', '105'), undefined]);
  show('0.05');
  expect(paint()).toBe(0);
  reads.days = day24;
  show('0.05');
  expect(paint()).toBeGreaterThan(0);
  expect(host.querySelector('[data-testid="mkt-hero"] .app-scale__wedge.app-gain')).not.toBeNull();
  expect(host.querySelector('[data-testid="mkt-hero"] .app-scale__tools')?.textContent).toContain('No trades in the level parts');
  expect(host.querySelector('[data-testid="mkt-hero"] [role="slider"]')?.getAttribute('aria-valuetext')).toContain('105.0 USDC');
});

// Catches: the venue's own prefix ("xyz:TSLA-PERP") on the board, or two markets that read the same once it is dropped.
it('names a market without its venue prefix unless another listing reads the same', () => {
  draw(perp('xyz:TSLA', '900'), { ...perp('xyz:GOLD', '800'), readsLikeAnother: true }, perp('GOLD', '700'));
  const names = [...host.querySelectorAll('[data-testid="mkt-mover"] .app-row__name')].map((e) => e.textContent);
  expect(names).toEqual(['TSLA-PERP', 'xyz:GOLD-PERP', 'GOLD-PERP']);
  expect(host.querySelector('[data-testid="mkt-hero"]')?.textContent).not.toContain('xyz:TSLA');
  expect(trade()?.textContent).toBe('Trade TSLA-PERP');
  expect(trade()?.getAttribute('href')).toBe('/trade/futures/xyz%3ATSLA-PERP');
});

// Catches: a row chart of loose dots, or a slope nobody traded, where a market missed hours or its points carry no times.
it('draws a row chart as one whole line, level where nobody traded, and none from a single point', () => {
  const hr = (h: number) => new Date(Date.UTC(2026, 11, 14, h)).toISOString();
  const path = () => host.querySelector('[data-testid="mkt-mover"] .app-spark [data-part="line"]')?.getAttribute('d');
  const show = (data: object) => {
    reads.days = { status: 'ready', asOf: 1, data: { 'BTC-PERP': { high: '4', low: '1', ...data } } };
    draw(perp('BTC', '900'), perp('ETH', '500'));
  };
  show({ opensAt: [hr(0), hr(5), hr(6), hr(20)], closes: ['1', null, '3', '2'] });
  expect(path()).toBe('M0 92L300 92L300 8L1000 8L1000 50');
  show({ closes: ['1', '2', '3'] });
  expect(path()).toBe('M0 92L500 50L1000 8');
  show({ opensAt: [hr(0), hr(5)], closes: [null, '3'] });
  expect(host.querySelector('[data-testid="mkt-mover"] .app-spark, [data-testid="mkt-mover"] [role="img"]')).toBeNull();
});

// Catches: the board's chart keeping only the hourly closes, which hide a move that came and went inside an hour (#16715).
it('draws the day by five minutes once that is read, and the hours until then', () => {
  const start = Date.UTC(2026, 11, 14);
  const bar = (minutes: number, close: string) => ({
    openAt: new Date(start + minutes * 60_000).toISOString(),
    openPrice: '100',
    highPrice: close,
    lowPrice: '100',
    closePrice: close,
    baseVolume: '1',
  });
  const hours = [bar(0, '100'), bar(60, '100')];
  reads.days = {
    status: 'ready',
    asOf: 1,
    data: { 'BTC-PERP': { candles: hours, opensAt: hours.map((h) => h.openAt), closes: ['100', '100'], high: '103', low: '100' } },
  };
  const rows = () => host.querySelectorAll('[data-testid="mkt-hero"] tbody th').length;
  const chart = () => host.querySelector('[data-testid="mkt-hero"] .app-history')?.textContent;
  draw(perp('BTC', '100'));
  expect(chart()).toContain('1h close');
  expect(rows()).toBe(2);
  const fine = Array.from({ length: 24 }, (_, i) => bar(i * 5, i === 6 ? '103' : '100'));
  reads.fine = { status: 'ready', asOf: start + 23 * 5 * 60_000, data: fine };
  draw(perp('BTC', '100'));
  expect(chart()).toContain('5m close');
  expect(rows()).toBe(24);
  expect(chart()).toContain('103.0 USDC');
});
