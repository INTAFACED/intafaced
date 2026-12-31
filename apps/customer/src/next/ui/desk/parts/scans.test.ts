// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { keeper } from '../../../live/kept';
import type { Candle, Known, Market, Plug, Quote } from '../../../plug';
import { kinds } from '../boxes/desks';
import { ids } from '../boxes/layout';
import { Store } from '../boxes/store';
import { Engine, Shell } from '../core';
import { Scanner } from './Scanner';
import { scanCharts, scanSample } from './scan-matches';
import { closedHours, HOUR, rowsOf, type Rsis } from './scanner-rules';
import {
  BTC_LEADERS,
  matching,
  scanPlaces,
  matchOf,
  opened,
  reasonWords,
  scansOf,
  settled,
  showScan,
  sourceHours,
  STARTS,
  useScans,
  withScan,
  type Condition,
  type Scan,
  type ScannerChosen,
} from './scans';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T>(some: Partial<T>): T => some as T;
const T0 = Date.UTC(2026, 11, 29, 12, 10),
  top = Date.UTC(2026, 11, 29, 12);
/** The last full hour traded `times` its usual one. */
const bars = (times: number): Candle[] =>
  Array.from({ length: 25 }, (_, i) => ({ t: top - (24 - i) * HOUR, o: 100, h: 110, l: 90, c: 100, v: i === 23 ? 10 * times : 10 }));
const quote = (over: Partial<Quote> = {}): Quote => ({
  mark: '100',
  last: null,
  index: null,
  bid: null,
  ask: null,
  change24h: '0',
  high24h: null,
  low24h: null,
  volume24h: '50000000',
  openInterest: '1000',
  funding: { rate: '0.0000125', everyHours: 1, next: 0 },
  ...over,
});
const market = (id: string) =>
  partial<Market>({ id, base: id.split('-')[0]!, name: null, kind: 'perp', group: 'crypto', open: true, priceStep: () => '0.01' });
function live<T>(value: T) {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (all.add(f), () => void all.delete(f)),
    put: (next: T) => {
      now = { is: 'known', value: next, at: 1 };
      all.forEach((f) => f());
    },
  };
}
const scanOf = (id: string, name = id, set: ScannerChosen = {}): Scan => ({ id, name, set: settled(set) });
const breakout = STARTS[0].set;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  localStorage.clear();
  document.body.innerHTML = '<div id="root"></div>';
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Catches: a figure that isn't known counted as zero, so that a market passes "at most 0%" or is said to have failed (AGENTS.md, floor 8).
test('what isn’t known is neither a match nor a miss, and a figure is compared as it reads', () => {
  const row = (over: Partial<Quote>, times?: number) =>
    rowsOf({
      markets: [market('A-PERP')],
      quotes: { 'BTC-PERP': quote(), 'A-PERP': quote(over) },
      days: times === undefined ? {} : { 'A-PERP': bars(times) },
      now: T0,
      span: 24,
      since: () => null,
    })[0]!;
  const least: Condition = { of: 'strength', way: 'least', than: 2 },
    busy: Condition = { of: 'turnover', way: 'most', than: 3 };
  expect(matchOf(row({ change24h: '0.03' }), [least, busy])).toBe('unknown');
  expect(matchOf(row({ change24h: '0.01' }), [least, busy])).toBe('no');
  expect(matchOf(row({ change24h: '0.03' }, 2), [least, busy])).toBe('yes');
  expect(matchOf(row({ change24h: null, funding: null }), [{ of: 'funding', way: 'most', than: 0 }])).toBe('unknown');
  // it reads +2.00%
  expect(matchOf(row({ change24h: '0.019996' }), [least])).toBe('yes');
  expect(reasonWords(row({ change24h: '0.03' }), [least, busy], 24)).toContain('isn’t known');
});

// Catches: a change of two hours answered as one of 24, or a gap in the notes that counts as "it didn't move".
test('a change of open interest answers a scan only where the whole time was noted', () => {
  const rose: Condition = { of: 'interest', way: 'least', than: 5 },
    row = (hours: number | null, span: 4 | 24 = 24) =>
      rowsOf({
        markets: [market('A-PERP')],
        quotes: { 'A-PERP': quote() },
        days: {},
        now: T0,
        span,
        since: () => (hours === null ? null : { at: T0 - hours * HOUR, held: 0.05, price: 0.01 }),
      })[0]!;
  expect(settled({ when: [rose] }).unsupported).toBeUndefined();
  expect(matchOf(row(24), [rose])).toBe('yes');
  expect(matchOf(row(24), [{ ...rose, than: 6 }])).toBe('no');
  expect(matchOf(row(4, 4), [rose])).toBe('yes');
  for (const short of [row(2), row(null)]) for (const than of [5, 6]) expect(matchOf(short, [{ ...rose, than }])).toBe('unknown');
  expect(reasonWords(row(24), [rose], 24)).toMatch(/^Matches: OI 24h \+5\.00% \(since .+\), asked at least 5%$/);
  expect(reasonWords(row(2), [rose], 24)).toBe('Can’t be checked: its open interest wasn’t noted for that long yet');
});

// Catches: a scan lost because another tab saved one too, one that the next person on this browser sees, and "saved" where nothing was kept.
test('scans stand under their person, and two tabs lose none', async () => {
  let user = 'ann';
  const changed = new Set<() => void>(),
    who = { read: () => user, watch: (f: () => void) => (changed.add(f), () => void changed.delete(f)) };
  type Use = ReturnType<typeof useScans>;
  const tab = async () => {
    const got: { use: Use } = { use: null! },
      plug = partial<Plug>({ mode: 'test', who: live({ as: 'person', name: user }) as never, kept: keeper(who) as never }),
      At = () => ((got.use = useScans()), null),
      root = createRoot(document.createElement('div'));
    await act(async () => root.render(createElement(Engine.Provider, { value: plug }, createElement(At))));
    return { got, root };
  };
  const [a, b] = [await tab(), await tab()];
  const save = (one: typeof a, scan: Scan) => {
    let kept = false;
    act(() => void (kept = one.got.use.edit((all) => withScan(all, scan))));
    return kept;
  };
  expect(save(a, scanOf('1', 'Morning Breakouts', breakout))).toBe(true);
  expect(save(b, scanOf('2', 'Funding'))).toBe(true);
  expect(b.got.use.scans.map((one) => one.name)).toEqual(['Morning Breakouts', 'Funding']);
  act(() => a.got.use.refresh());
  expect(a.got.use.scans).toHaveLength(2);
  expect(a.got.use.scans[0]!.set).toEqual(settled(breakout));
  // Another version stored a rule we can't run. Saving a different scan and undoing removal must preserve the original.
  const key = 'intafaced.next.ann.desk:scans',
    future = { id: 'y', name: ' My  scan ', set: { span: 7, when: [{ of: 'moon', way: 'least', than: 1 }] } },
    unreadable = { id: 'x' };
  localStorage.setItem(key, JSON.stringify([future, unreadable]));
  act(() => a.got.use.refresh());
  const blocked = a.got.use.scans[0]!;
  expect(blocked.name).toBe('My scan');
  expect(blocked.set.unsupported).toContain('moon');
  expect(save(b, scanOf('3'))).toBe(true);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual([future, scanOf('3'), unreadable]);
  act(() => void a.got.use.edit((all) => all.filter((x) => x.id !== blocked.id)));
  expect(save(a, blocked)).toBe(true);
  expect(JSON.parse(localStorage.getItem(key)!)).toContainEqual(future);
  // removed in the other tab, also the last one
  act(() => void a.got.use.edit(() => []));
  act(() => b.got.use.refresh());
  expect(b.got.use.scans).toEqual([]);
  expect(save(a, scanOf('5'))).toBe(true);
  user = 'bob';
  act(() => changed.forEach((f) => f()));
  expect(a.got.use.scans).toEqual([]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (key.includes('bob') ? JSON.stringify([scanOf('0')]) : null),
    setItem: () => {
      throw new Error('full');
    },
  });
  expect(save(a, scanOf('3'))).toBe(false);
  expect(save(a, scanOf('4'))).toBe(false);
  expect(a.got.use.scans.map((one) => one.id)).toEqual(['0', '3', '4']);
  act(() => a.got.use.refresh());
  expect(a.got.use.scans).toHaveLength(3);
  await act(async () => [a, b].forEach((one) => one.root.unmount()));
});

test('an unsupported rule cannot broaden a saved scan or open its charts', () => {
  const day = { of: 'day', way: 'least', than: 5 };
  const open = vi.fn(),
    charts = vi.fn();
  for (const set of [
    null,
    { span: 7 },
    { sort: 'new' },
    { floor: -1 },
    { which: 'other' },
    { up: 1 },
    { newFilter: 1 },
    { when: null },
    { when: [day, day] },
    { when: [day, { of: 'moon' }] },
    { when: [{ ...day, way: 'or' }] },
    { when: [{ ...day, than: Infinity }] },
    { when: [{ ...day, except: true }] },
  ]) {
    const stored = scansOf([null, { id: 'missing-name' }, { id: 'x', name: 'Future', set, charts: [{ step: '1h' }] }]);
    expect(stored).toHaveLength(1);
    const scan = stored[0]!;
    expect(scan.set.unsupported).toContain('Unsupported');
    expect(matching([{} as never], scan.set)).toEqual([]);
    expect(showScan({} as never, scan)).toBeNull();
    const places = scanPlaces(() => stored, open, vi.fn(), charts);
    expect(places).toHaveLength(1);
    expect(places[0]!.off).toBe(scan.set.unsupported);
    places[0]!.go();
  }
  expect(open).not.toHaveBeenCalled();
  expect(charts).not.toHaveBeenCalled();
  expect(scansOf([{ id: 'x', name: 'Legacy', set: { floor: 0, sort: 'day' } }])).toEqual([
    scanOf('x', 'Legacy', { floor: 0, sort: 'day' }),
  ]);
});

// Catches: a market that stops matching goes from under the hand, and the press opens the one that slid into its place.
test('a scan shows what matches now and why, and no row moves under the hand', async () => {
  const all = (a: string) => ({
    'BTC-PERP': quote({ volume24h: '90000000' }),
    'A-PERP': quote({ change24h: a, volume24h: '80000000' }),
    'B-PERP': quote({ change24h: '0.05', volume24h: '70000000' }),
  });
  const quotes = live<Record<string, Quote>>(all('0.04')),
    plug = partial<Plug>({
      mode: 'test',
      markets: live(['BTC-PERP', 'A-PERP', 'B-PERP'].map(market)) as never,
      quotes: quotes as never,
      lately: live({}) as never,
      positions: live([]) as never,
      watchlist: live([]) as never,
      who: live({ as: 'visitor', name: null }) as never,
    }),
    show = vi.fn(),
    chosen: ScannerChosen = opened(scanOf('1', 'Ahead', { span: 24, sort: 'volume', when: [{ of: 'strength', way: 'least', than: 2 }] })),
    root = createRoot(document.getElementById('root')!);
  await act(async () =>
    root.render(
      createElement(
        Engine.Provider,
        { value: plug },
        createElement(
          Shell.Provider,
          { value: {} as never },
          createElement(Scanner, { id: 's', market: 'BTC-PERP', show, w: 980, h: 240, chosen, choose: () => {} }),
        ),
      ),
    ),
  );
  const order = () => [...document.querySelectorAll('tbody tr')].map((r) => (r as HTMLElement).dataset['market']),
    press = (id: string) => document.querySelector<HTMLElement>(`[data-market="${id}"] button`)!;
  expect(order()).toEqual(['A-PERP', 'B-PERP']);
  expect(press('A-PERP').title).toContain('Matches: vs BTC 24h +4.00%, asked at least 2%');
  expect(document.querySelector('.whyLine')!.textContent).toMatch(/^BTCdoesn’t match/);
  const box = document.querySelector('.scroll')!;
  await act(async () => void box.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })));
  const next = async (a: string) =>
    act(async () => {
      quotes.put(all(a));
      vi.advanceTimersByTime(3000);
    });
  await next('0.01');
  expect(order()).toEqual(['A-PERP', 'B-PERP']);
  expect(press('A-PERP').title).toContain('Doesn’t match');
  await act(async () => void box.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })));
  expect(order()).toEqual(['B-PERP']);
  expect(show).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

// Catches: a scan opened from the search that moves the order's market, or takes the scanner a person linked elsewhere out of its group.
test('opening a scan changes one scanner and nothing else, and undo brings it back', () => {
  const store = new Store(kinds, null, undefined, () => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'], undefined, 'pro', {
      w: 5120,
      h: 1300,
    }),
    scanners = () => ids(store.read().desk.tree).filter((id) => store.read().desk.boxes[id]!.kind === 'scanner'),
    one = scanOf('1', 'Morning Breakouts', breakout);
  const [first] = scanners();
  store.link(first!, 2, 'ETH-PERP');
  const others = () => Object.fromEntries(Object.entries(store.read().desk.boxes).filter(([id]) => id !== first)),
    before = others(),
    links = store.read().desks.links;
  expect(showScan(store, one)).toBe(first);
  expect(store.read().desk.boxes[first!]).toMatchObject({ link: 2, chosen: opened(one) });
  expect(others()).toEqual(before);
  expect(store.read().desks.links).toEqual(links);
  store.undo();
  expect(store.read().desk.boxes[first!]!.chosen).toBeUndefined();
  store.close(scanners(), 'Scanner');
  const made = showScan(store, one)!;
  expect(scanners()).toEqual([made]);
  expect(showScan(store, one)).toBe(made);
});

// A live candle, a missing hour or an equal reading must never trigger a strict rule.
test('closed-hour conditions share source times and never bridge missing history', () => {
  const line = bars(2)
    .slice(-16)
    .map((b, i) => ({ ...b, c: i === 0 ? 100 : i === 1 ? 104 : 98 }));
  line[15] = { ...line[15]!, c: 10000, v: 1 };
  expect(closedHours(line, T0)).toMatchObject({ end: top, rsi: 40, volumeChange: 10, move4h: 1 });
  expect(closedHours(line.slice(0, -1), T0)).toBeNull();
  expect(closedHours(line, T0 + HOUR)).toBeNull();
  expect(closedHours(line.slice(1), T0)?.rsi).toBeNull();
  expect(
    closedHours(
      line.filter((_, i) => i !== 13),
      T0,
    ),
  ).toMatchObject({ rsi: null, volumeChange: null, move4h: null });
  expect(
    closedHours(
      line.filter((_, i) => i !== 7),
      T0,
    ),
  ).toMatchObject({ rsi: null, volumeChange: 10, move4h: 1 });
  const row = rowsOf({
    markets: [market('A-PERP')],
    quotes: { 'A-PERP': quote() },
    days: { 'A-PERP': line, 'BTC-PERP': line },
    now: T0,
    span: 4,
    since: () => null,
  })[0]!;
  const rsi: Condition = { of: 'rsi', way: 'below', than: 40 };
  expect(matchOf(row, [rsi])).toBe('no');
  expect(matchOf({ ...row, rsi: 39.999 }, [rsi])).toBe('yes');
  expect(reasonWords({ ...row, rsi: 39.999 }, [rsi], 4)).toContain('<40');
  expect(matchOf({ ...row, rsi: 39, btc4h: 0 }, BTC_LEADERS.when)).toBe('no');
  expect(matchOf({ ...row, rsi: 39, btc4h: 0.1, volumeChange: 0 }, BTC_LEADERS.when)).toBe('no');
  expect(reasonWords({ ...row, rsi: 39, btc4h: 0.1 }, BTC_LEADERS.when, 4)).toMatch(/closes .*–.*vs .*–/);
});

// Catches: a scan finding a market by a day's RSI while its chart shows the week's, and last hour's number taken for this one's.
test('the RSI our service worked out goes before one from a single day, and only for the hour that closed last', () => {
  const day = bars(2);
  const rsiWith = (rsis?: Rsis) =>
    rowsOf({
      markets: [market('A-PERP')],
      quotes: { 'A-PERP': quote() },
      days: { 'A-PERP': day },
      rsis,
      now: T0,
      span: 4,
      since: () => null,
    })[0]!;
  const told = (closedAt: number) => rsiWith({ 'A-PERP': { closedAt: new Date(closedAt).toISOString(), rsi: 28.5 } });
  expect(rsiWith().rsi).toBe(closedHours(day, T0)!.rsi);
  expect(rsiWith().rsi).not.toBeNull();
  expect(told(top).rsi).toBe(28.5);
  expect(sourceHours(told(top), 'rsi')).toMatch(/^a week of closes to /);
  expect(told(top - HOUR).rsi).toBeNull();
  expect(rsiWith({}).rsi).toBeNull();
});

test('reopening a scan ranks every match but only previews and opens the first three independent charts', () => {
  const ids = ['BTC-PERP', 'A-PERP', 'B-PERP', 'C-PERP', 'D-PERP', 'GAP-PERP', 'FLAT-PERP'];
  const line = (loss: number) => bars(2).map((bar, i) => ({ ...bar, c: 200 - i * loss }));
  const days = Object.fromEntries(ids.map((id, i) => [id, line(6 - i)]));
  days['GAP-PERP'] = line(1).filter((_, i) => i !== 21);
  days['FLAT-PERP'] = bars(1);
  const candles = vi.fn(),
    quotes = Object.fromEntries(ids.map((id) => [id, quote()]));
  const lately = live(days);
  const plug = partial<Plug>({
    mode: 'test',
    markets: live(ids.map((id) => market(id))) as never,
    quotes: live(quotes) as never,
    lately: lately as never,
    quote: () => live(quote()),
    candles,
  });
  const panels = ['chart4', 'chart5', 'chart6', 'chart7'];
  const saved = scansOf(
    JSON.parse(JSON.stringify([{ id: 'top', name: 'Leaders', set: BTC_LEADERS, charts: panels.map(() => ({ step: '1h', studies: [] })) }])),
  )[0]!;
  expect(saved.set).toEqual(BTC_LEADERS);
  const matched = ['D-PERP', 'C-PERP', 'B-PERP', 'A-PERP'];
  expect(scanSample(plug, saved)).toEqual({
    matched: matched.map((id) => expect.objectContaining({ id })),
    missed: ['BTC-PERP', 'FLAT-PERP'],
    unknown: 1,
  });
  // One stale leader is unknown. The current markets below it can still be charted.
  const partialFeed = {
    ...plug,
    quote: (id: string) =>
      id === 'D-PERP' ? { ...live(quote()), read: () => ({ is: 'old' as const, value: quote(), at: 0 }) } : plug.quote(id),
  };
  expect(scanSample(partialFeed, saved, 3)).toEqual({
    matched: matched.slice(1).map((id) => expect.objectContaining({ id })),
    missed: [],
    unknown: 2,
  });
  const store = new Store(kinds, null, undefined, () => ids, undefined, 'pro', { w: 5120, h: 1300 });
  expect(store.beside().slice(0, 4)).toEqual(panels);
  const research = vi.spyOn(store, 'research').mockImplementation(() => {}),
    tell = vi.spyOn(store, 'tell');
  const place = scanCharts(plug, store, saved, 'Leaders');
  expect(place.now?.()).toContain('First 3 independent charts');
  expect(place.now?.()).toMatch(/Chart 4 → D .*Chart 5 → C .*Chart 6 → B /);
  expect(place.now?.()).toContain('1 unknown');
  place.go();
  expect(research).toHaveBeenCalledExactlyOnceWith(
    'Leaders',
    matched.slice(0, 3).map((id, i) => expect.objectContaining({ id, panel: panels[i] })),
  );
  lately.put({ ...days, 'D-PERP': bars(1) });
  place.go();
  expect(research).toHaveBeenCalledTimes(1);
  expect(tell).toHaveBeenCalledWith(expect.stringContaining('changed'));
  expect(candles).not.toHaveBeenCalled();
  vi.setSystemTime(T0 + HOUR);
  expect(scanSample(plug, saved)).toEqual({ matched: [], missed: [], unknown: ids.length });
});
