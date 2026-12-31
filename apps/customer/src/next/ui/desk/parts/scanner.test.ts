// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug';
import { Engine, Shell } from '../core';
import { ScanMenu } from './ScanMenu';
import { settled, useScans } from './scans';
import { Scanner, type ScannerChosen } from './Scanner';
import { closeBefore, coversOf, HOUR, Interest, marked, rowsOf, sinceOf, sorted, turnoverOf } from './scanner-rules';
import { feedOf } from './scanner-feed';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T>(some: Partial<T>): T => some as T;
const T0 = Date.UTC(2026, 11, 29, 12, 10);
const top = Date.UTC(2026, 11, 29, 12);
const bars = (n: number, upTo: number, f: (i: number) => Partial<Candle> = () => ({})): Candle[] =>
  Array.from({ length: n }, (_, i) => ({ t: upTo - (n - 1 - i) * HOUR, o: 100, h: 101, l: 99, c: 100, v: 10, ...f(n - 1 - i) }));
const quote = (over: Partial<Quote>): Quote => ({
  mark: '100',
  last: null,
  index: null,
  bid: null,
  ask: null,
  change24h: '0',
  high24h: null,
  low24h: null,
  volume24h: '5000000',
  openInterest: '1000',
  funding: { rate: '0.0000125', everyHours: 1, next: 0 },
  ...over,
});
const market = (id: string, over: Partial<Market> = {}) =>
  partial<Market>({ id, base: id.split('-')[0]!, name: null, kind: 'perp', group: 'crypto', open: true, priceStep: () => '0.01', ...over });

// Catches: strength counted from an hour that was still running when our service read it; the types only see a price.
test('a close needs a later candle to prove it is over', () => {
  expect(
    closeBefore(
      bars(5, top, (i) => ({ c: 100 - i })),
      top,
    ),
  ).toBe(99);
  expect(closeBefore(bars(5, top - HOUR), top)).toBeNull();
  expect(closeBefore(bars(2, top), top - 5 * HOUR)).toBeNull();
  expect(closeBefore(undefined, top)).toBeNull();
  expect(sinceOf(T0, 1)).toBe(top - HOUR);
});
// Catches: the running hour, or one without trades, taken for a full one, so that every market looks quiet or busy at the turn of the hour.
test('turnover: last full hour, silent hours count as nothing, never the running one', () => {
  expect(
    turnoverOf(
      bars(25, top, (i) => (i === 1 ? { v: 40 } : i === 0 ? { v: 999 } : {})),
      T0,
    ),
  ).toMatchObject({ times: 4, hour: top - HOUR, of: 23 });
  const gap = bars(25, top, (i) => (i === 1 ? { v: 40 } : {})).filter((b) => b.t !== top - 3 * HOUR);
  expect(turnoverOf(gap, T0)!.times).toBeCloseTo(40 / (220 / 23));
  // read before the hour was over: the hour before it, which is
  expect(
    turnoverOf(
      bars(25, top - HOUR, (i) => (i === 0 ? { v: 1 } : {})),
      T0,
    ),
  ).toMatchObject({ times: 1, hour: top - 2 * HOUR });
  expect(turnoverOf(bars(25, top - 4 * HOUR), T0)).toBeNull();
  expect(turnoverOf(bars(6, top), T0)).toBeNull();
});
// Catches: what isn't known shown as zero or sorted first (AGENTS.md, floor 8).
test('strength is against bitcoin over the same time; unknown is null and last', () => {
  const quotes = {
    'BTC-PERP': quote({ mark: '110', change24h: '0.1' }),
    'UP-PERP': quote({ mark: '121', change24h: '0.21' }),
    'NEW-PERP': quote({ change24h: null, openInterest: null, funding: null }),
    'S-USDC': quote({}),
  };
  const markets = [market('BTC-PERP'), market('UP-PERP'), market('NEW-PERP'), market('S-USDC', { kind: 'spot' })];
  const days = { 'BTC-PERP': bars(25, top), 'UP-PERP': bars(25, top) };
  for (const span of [1, 24] as const) {
    const rows = rowsOf({ markets, quotes, days, now: T0, span, since: () => null });
    expect(rows.map((r) => r.id)).toEqual(['BTC-PERP', 'UP-PERP', 'NEW-PERP']);
    expect(rows[0]!.strength).toBeCloseTo(0);
    expect(rows[1]!.strength).toBeCloseTo(0.1);
    expect(rows[1]!.funding).toBeCloseTo(0.1095);
    expect(rows[2]).toMatchObject({ strength: null, turnover: null, interest: null, funding: null, range: null, open: null });
    for (const up of [true, false]) expect(sorted(rows, 'strength', up).at(-1)!.id).toBe('NEW-PERP');
  }
});
test('a position or watchlist can select either listing even when the public ranking only shows the busiest', () => {
  const markets = [market('A-PERP'), market('xyz:A-PERP', { base: 'A' })];
  const quotes = { 'A-PERP': quote({}), 'xyz:A-PERP': quote({ volume24h: '1' }) };
  const ask = { markets, quotes, now: T0, days: {}, span: 1 as const, since: () => null };
  expect(rowsOf(ask).map((row) => row.id)).toEqual(['A-PERP']);
  expect(rowsOf({ ...ask, exactListings: true }).map((row) => row.id)).toEqual(['A-PERP', 'xyz:A-PERP']);
});
// Catches: a price move told as a change of open interest, and a note of last evening told as "1h".
test('interest: a price that moves is no change, bounded', () => {
  const one = new Interest();
  const at = (mark: string, oi: string) => ({ X: quote({ mark, openInterest: oi }) });
  one.take(T0, at('100', '1000'));
  expect(one.from(T0 + 30_000, 1)).toBeNull();
  one.take(T0 + 30_000, at('110', '1000')); // a visitor: the sum is of before
  expect(one.since(T0 + 90_000, 1)('X')!.held).toBeCloseTo(0);
  expect(one.since(T0 + 90_000, 1)('X')!.price).toBeCloseTo(0.1);
  one.take(T0 + 60_000, at('110', '1210'));
  const now = one.since(T0 + 90_000, 1)('X')!;
  expect(now).toMatchObject({ at: T0 });
  expect(now.held).toBeCloseTo(0.1);
  expect(coversOf(T0 + 23 * 60_000, T0, 1)).toBe('23m');
  let t = T0;
  for (let i = 1; i <= 2880; i++) one.take((t = T0 + i * 60_000), at('100', String(1000 + i)));
  expect(one.size).toBeLessThan(125);
  for (const span of [1, 4, 24] as const) expect(Math.abs(t - one.from(t, span)! - span * HOUR) / (span * HOUR)).toBeLessThan(0.05);
  // a night with the lid closed: the note of last evening is no "1h"
  expect(one.from(t + 9 * HOUR, 1)).toBeNull();
});

// Catches: a desk opened after a night that waits for its own first note, one market's short history told as a day, and an answer of long ago told as now.
test('interest: what our service noted overnight stands at the first look, with the time each market counts from', () => {
  const one = new Interest(),
    now = T0 + 24 * HOUR,
    all = (change: string, from: number) => ({ from, change, mark: '100' });
  one.take(now, { X: quote({ mark: '110' }), Y: quote({ mark: '50' }), Z: quote({ mark: '90' }), LATE: quote({ mark: '100' }) });
  expect(one.from(now, 24)).toBeNull();
  one.hear(
    {
      1: { X: all('0.02', now - HOUR), Y: all('0', now - HOUR) },
      24: { X: all('-0.25', T0), Y: all('0.1', T0), LATE: all('3', now - 2 * HOUR) },
    },
    now,
  );
  expect([one.isTold(now, 24), one.from(now, 24), one.from(now, 1)]).toEqual([true, T0, now - HOUR]);
  expect(one.since(now, 24)('X')).toMatchObject({ at: T0, held: -0.25 });
  expect(one.since(now, 24)('X')!.price).toBeCloseTo(0.1);
  // Prices reconnect: the service still told the change, and only the price in that time isn't known.
  const away = new Interest();
  away.hear({ 24: { X: all('-0.25', T0) } }, now);
  expect(away.since(now, 24)('X')).toEqual({ at: T0, held: -0.25, price: null });
  // Nobody noted this one: that is not a change of zero.
  expect(one.since(now, 24)('Z')).toBeNull();
  const rows = rowsOf({
    markets: ['X', 'Y', 'LATE'].map((id) => market(id)),
    quotes: { X: quote({}), Y: quote({}), LATE: quote({}) },
    now,
    days: {},
    span: 24,
    since: one.since(now, 24),
  });
  expect(rows.map((row) => [row.id, row.interestCovers])).toEqual([
    ['X', '24h'],
    ['Y', '24h'],
    ['LATE', '2h'],
  ]);
  // The service stopped answering: what it said is no change up to now, and the desk's own notes begin to count.
  expect(one.isTold(now + 6 * 60_000, 24)).toBe(false);
  expect(one.from(now + 6 * 60_000, 24)).toBe(now);
});
// Catches: the notes of three hours at this desk dropped for a service that began ten minutes ago.
test('interest: whoever noted closer to the moment asked for is believed', () => {
  const one = new Interest(),
    x = { X: quote({}) };
  for (let at = T0; at <= T0 + 3 * HOUR; at += 60_000) one.take(at, x);
  const now = T0 + 3 * HOUR;
  one.hear(
    { 4: { X: { from: now - 600_000, change: '0.5', mark: '100' } }, 1: { X: { from: now - HOUR - 60_000, change: '0.5', mark: '100' } } },
    now,
  );
  expect([one.isTold(now, 4), one.from(now, 4)]).toEqual([false, T0]);
  expect(one.isTold(now, 1)).toBe(true);
});

function live<T>(value: T) {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (all.add(f), () => void all.delete(f)),
    all,
    put: (next: Known<T>) => {
      now = next;
      all.forEach((f) => f());
    },
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  sessionStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => vi.useRealTimers());
// Catches: four hundred rows worked out at every price, and a listener that stays after the box is gone.
test('one look per three seconds however many prices come, and nothing after it is gone', () => {
  const quotes = live<Record<string, Quote>>({ X: quote({}) });
  const feed = feedOf({ markets: live([market('X')]) as Live<readonly Market[]>, quotes, lately: live({}) });
  let n = 0;
  const [a, b] = [feed.watch(() => n++), feed.watch(() => {})];
  n = 0;
  for (let i = 0; i < 600; i++) {
    quotes.put({ is: 'known', value: { X: quote({ mark: String(100 + i) }) }, at: i });
    vi.advanceTimersByTime(10);
  }
  expect(n).toBe(2);
  quotes.put({ is: 'old', value: {}, at: 1 });
  expect(n).toBe(3);
  a();
  b();
  expect(quotes.all.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
// Catches: a row that slides under the hand, so that the press opens another market than the one aimed at.
test('a press shows that market, and the order stands still under the hand', async () => {
  const ids = ['BTC-PERP', 'A-PERP', 'B-PERP'];
  const vol = (map: Record<string, string>) => Object.fromEntries(ids.map((id) => [id, quote({ volume24h: map[id]! })]));
  const quotes = live(vol({ 'BTC-PERP': '9000000', 'A-PERP': '8000000', 'B-PERP': '7000000' }));
  const plug = partial<Plug>({
    mode: 'test',
    markets: live(ids.map((id) => market(id))),
    quotes,
    lately: live({}),
    positions: live([]),
    watchlist: live([]) as never,
    who: live({ as: 'visitor', name: null }) as never,
  });
  const show = vi.fn(),
    choose = vi.fn();
  const root: Root = createRoot(document.getElementById('root')!);
  const draw = (chosen: ScannerChosen) =>
    act(async () =>
      root.render(
        createElement(
          Engine.Provider,
          { value: plug },
          createElement(
            Shell.Provider,
            { value: {} as never },
            createElement(Scanner, { id: 's', market: 'A-PERP', show, w: 980, h: 240, chosen, choose }),
          ),
        ),
      ),
    );
  await draw({ sort: 'volume' });
  const order = () => [...document.querySelectorAll('tbody tr')].map((r) => (r as HTMLElement).dataset.market);
  expect(order()).toEqual(ids);
  expect(document.querySelector('[data-market="A-PERP"] [data-col="strength"]')!.textContent).toBe('–');
  expect(document.querySelector('.selected')!.getAttribute('data-market')).toBe('A-PERP');
  const box = document.querySelector('.scroll')!;
  await act(async () => void box.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
  await act(async () => {
    quotes.put({ is: 'known', value: vol({ 'BTC-PERP': '9000000', 'A-PERP': '2000000', 'B-PERP': '7000000' }), at: 1 });
    vi.advanceTimersByTime(3000);
  });
  expect(order()).toEqual(ids);
  expect(document.querySelector('[data-market="A-PERP"] [data-col="volume"]')!.textContent).toBe('$2.00M');
  await act(async () => (document.querySelector('[data-market="B-PERP"] [data-col="volume"]') as HTMLElement).click());
  expect(show).toHaveBeenCalledExactlyOnceWith('B-PERP');
  await act(async () => void box.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
  expect(order()).toEqual(['BTC-PERP', 'B-PERP', 'A-PERP']);
  await act(async () => (document.querySelector('th[data-col="funding"] button') as HTMLElement).click());
  expect(choose.mock.calls[0]![0]).toMatchObject({ sort: 'funding', up: false });
  const by = () => document.querySelector('th[aria-sort]')!.getAttribute('data-col');
  expect(by()).toBe('funding');
  await draw({ sort: 'funding' });
  await draw({ sort: 'volume' }); // the layout takes a step back
  expect(by()).toBe('volume');
  // Missing choices keep their old defaults. Explicit unsupported rules must not run as those defaults.
  await draw({});
  expect(by()).toBe('turnover');
  await draw({ sort: 'gone' as never, span: 7 as never });
  expect(document.querySelector('th[aria-sort]')).toBeNull();
  expect(order()).toEqual([]);
  expect(document.querySelector('[role=status]')!.textContent).toContain('Unsupported scan rule');
  await act(async () => root.unmount());
});

// Catches a market being lost or repeated while sorting a full exchange with tied rankings.
test('all four hundred markets stay selectable after ranking', () => {
  const ids = Array.from({ length: 400 }, (_, i) => 'M' + i + '-PERP');
  const quotes = Object.fromEntries(
    ['BTC-PERP', ...ids].map((id, i) => [id, quote({ mark: String(1 + i / 7), openInterest: String(1000 + i) })]),
  );
  const days = Object.fromEntries(ids.map((id) => [id, bars(25, top)]));
  const markets = ids.map((id) => market(id)),
    interest = new Interest();
  interest.take(T0 - HOUR, quotes);
  interest.take(T0, quotes);
  const result = sorted(marked(rowsOf({ markets, quotes, days, now: T0, span: 1, since: interest.since(T0, 1) })), 'out', false);
  expect(result).toHaveLength(ids.length);
  expect(new Set(result.map((row) => row.id))).toEqual(new Set(ids));
});

// Catches: a saved name read as a trade, or a press on Search applying or deleting the scan instead.
test('the mouse can inspect a saved scan in Search without applying its rules', async () => {
  const popup = vi.fn(),
    take = vi.fn(),
    close = vi.fn();
  const plug = partial<Plug>({ mode: 'test', who: live({ as: 'visitor', name: null }) as never });
  const root = createRoot(document.getElementById('root')!);
  const set = settled({});
  let saved!: ReturnType<typeof useScans>;
  function Menu() {
    saved = useScans();
    return createElement(ScanMenu, { set, scan: undefined, tally: null, narrow: true, take });
  }
  await act(async () =>
    root.render(
      createElement(Engine.Provider, { value: plug }, createElement(Shell.Provider, { value: { popup } as never }, createElement(Menu))),
    ),
  );
  const one = { id: 'one', name: 'long eth 100', set };
  await act(async () => {
    saved.edit(() => [one]);
  });
  const panel = document.querySelector<HTMLElement>('.scanPop')!;
  panel.hidePopover = close;
  await act(async () => {
    panel.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open', oldState: 'closed' }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Find long eth 100 in Search"]')!.click());
  expect(close).toHaveBeenCalledTimes(1);
  expect(popup.mock.calls).toEqual([['search', 'scan long eth 100']]);
  expect(take).not.toHaveBeenCalled();
  expect(saved.scans).toEqual([one]);
  await act(async () => root.unmount());
});
