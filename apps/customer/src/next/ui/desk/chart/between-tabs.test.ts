// @vitest-environment happy-dom
import { act, createElement as h, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { keeper } from '../../../live/kept.ts';
import type { Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { Engine, Shell } from '../core.tsx';
import { HandsContext, type Hands } from '../parts.ts';
import { Chart } from './Chart.tsx';
import { Stage } from './stage.ts';

// Two tabs of one browser: each page has its own keeper and its own charts, and only localStorage is the same.
const partial = <T>(fields: Partial<T>): T => fields as T;
const at = Date.UTC(2026, 11, 20);
const live = <T>(value: T): Live<T> => {
  const known: Known<T> = { is: 'known', value, at };
  return { read: () => known, watch: () => () => {} };
};
const market = (base: string) => partial<Market>({ id: base + '-PERP', base, priceStep: () => '0.01', sizeStep: '0.001' });
const [BTC, ETH] = [market('BTC'), market('ETH')];
const person = (first: string | null) => {
  let now = first;
  const ears = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (ears.add(f), () => void ears.delete(f)),
    set: (next: string | null) => {
      now = next;
      for (const tell of ears) tell();
    },
  };
};
/** What the browser holds. `stale`: what a tab reads that hasn't heard of the last save yet. `full`: it takes nothing more. */
const browser = { all: new Map<string, string>(), stale: undefined as Map<string, string> | undefined, full: false, saves: 0 };
const storage = {
  getItem: (key: string) => (browser.stale ?? browser.all).get(key) ?? null,
  setItem(key: string, value: string) {
    if (browser.full) throw new Error('TEST full');
    browser.saves++;
    browser.all.set(key, value);
  },
};
const KEY = (who = 'ann', id = 'BTC-PERP') => `intafaced.next.${who}.desk:drawings:${id}`;
const inBrowser = (who = 'ann', id?: string) => JSON.parse(browser.all.get(KEY(who, id)) ?? '[]') as { id: string; at: { p: number }[] }[];
const prices = (all: readonly { at: readonly { p: number }[] }[]) => all.map((d) => d.at[0]!.p);
/** The browser tells every page that something was written, until nobody writes any more. */
function hear() {
  for (let before = -1, i = 0; before !== browser.saves; i++) {
    expect(i).toBeLessThan(9);
    before = browser.saves;
    act(() => void window.dispatchEvent(new Event('storage')));
  }
}
/** Longer than a save of another tab can be on its way. */
const later = () => void vi.setSystemTime(Date.now() + 60_000);

let ready: { mock: { contexts: unknown[] } };
const pages: (() => void)[] = [];
/** One tab with a chart of each market. */
function tab(who = person('ann'), markets = [BTC]) {
  const plug = partial<Plug>({
    who: live({ as: 'visitor' as const, name: null, blocked: null }),
    kept: keeper(who),
    markets: live(markets),
    candles: () => Object.assign(live([{ t: at, o: 100, h: 105, l: 98, c: 102, v: 10 }]), { older: async () => false }),
    quote: () => live(partial<Quote>({ mark: '102' })),
    book: () => live({ bids: [], asks: [], spread: '0', mid: '102' }),
    positions: live([]),
    orders: live([]),
    fills: live([]),
  });
  const shell = partial<ContextType<typeof Shell>>({ market: BTC.id, settings: { volume: false, rail: false, levels: true } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host),
    before = new Set(ready.mock.contexts);
  const charts = markets.map((m) => h(Chart, { m, key: m.id }));
  act(() =>
    root.render(
      h(Engine, { value: plug }, h(Shell, { value: shell }, h(HandsContext, { value: partial<Hands>({ held: live(null) }) }, ...charts))),
    ),
  );
  pages.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  const stages = [...new Set(ready.mock.contexts)].filter((s) => !before.has(s)) as Stage[],
    main = stages[0]!;
  return {
    who,
    stages,
    level: (price: string, on = main) => {
      act(() => on.level(price));
      return on.drawings.at(-1)!.id;
    },
    drop: (id: string) => act(() => void main.drop(id)),
    alter: (id: string, what: Parameters<Stage['alter']>[1]) => act(() => main.alter(id, what)),
    copy: (id: string) => act(() => main.copy(id)),
    clear: () => act(() => main.dropAll()),
    undo: () => act(() => main.undo()),
    redo: () => act(() => void main.key({ key: 'z', ctrlKey: true, metaKey: false, shiftKey: true })),
    shows: (on = main) => prices(on.drawings),
    one: (id: string) => main.drawings.find((d) => d.id === id),
  };
}
/** What anybody finds who opens the page now. */
const reload = (who = 'ann') => tab(person(who)).shows();
/** While `work` runs, the page reads what the browser held at `held`: it hasn't heard of the other tab's save yet. */
function late(held: Map<string, string>, work: () => void) {
  browser.stale = held;
  work();
  browser.stale = undefined;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: at, toFake: ['Date'] });
  Object.assign(browser, { all: new Map(), stale: undefined, full: false, saves: 0 });
  vi.stubGlobal('localStorage', storage);
  const any = () => {};
  vi.stubGlobal(
    'Path2D',
    class {
      rect = any;
      moveTo = any;
      lineTo = any;
      closePath = any;
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const paper = {
      canvas: this,
      measureText: (s: string) => ({ width: s.length * 7 }),
      createLinearGradient: () => ({ addColorStop: any }),
    };
    return new Proxy(paper, { get: (o, k) => (k in o ? o[k as keyof typeof o] : any), set: () => true }) as never;
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
  ready = vi.spyOn(Stage.prototype, 'showReady');
});
afterEach(() => {
  for (const leave of pages.splice(0)) leave();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches: a level drawn in one tab replaces the one that the other tab drew, and nobody sees it before a reload.
test('what each of two tabs draws stays, in both directions', () => {
  const [a, b] = [tab(), tab()];
  a.level('100');
  b.level('200');
  a.level('300');
  expect(prices(inBrowser())).toEqual([100, 200, 300]);
  expect(reload()).toEqual([100, 200, 300]);
});

test('a drawing stands in the other tab at once, and a removed one goes there', () => {
  const [a, b] = [tab(), tab()];
  const one = a.level('100');
  hear();
  expect(b.shows()).toEqual([100]);
  later();
  b.drop(one);
  hear();
  expect(a.shows()).toEqual([]);
  expect(inBrowser()).toEqual([]);
});

test('to draw in one tab never brings back what the other removed', () => {
  const first = tab();
  const [one] = [first.level('100'), first.level('150')];
  const [a, b] = [tab(), tab()];
  a.drop(one);
  b.level('200');
  expect(reload()).toEqual([150, 200]);
  // Nor to change what is gone.
  const two = b.level('250');
  hear();
  later();
  a.drop(two);
  b.alter(two, { ink: 'red' });
  expect(reload()).toEqual([150, 200]);
});

test('two changes to one drawing both stay', () => {
  const one = tab().level('100');
  const [a, b] = [tab(), tab()];
  a.alter(one, { ink: 'red' });
  b.alter(one, { words: 'Support' });
  expect(inBrowser()).toMatchObject([{ ink: 'red', words: 'Support' }]);
});

test('Undo and redo take back the steps of this tab alone', () => {
  const [a, b] = [tab(), tab()];
  const one = a.level('100');
  b.level('200');
  b.alter(one, { words: 'Support' });
  a.level('300');
  a.undo();
  expect(reload()).toEqual([100, 200]);
  a.undo();
  expect(reload()).toEqual([200]);
  a.redo();
  expect(reload()).toEqual([100, 200]);
  // As the other tab left it, not as it was first drawn.
  expect(a.one(one)).toMatchObject({ words: 'Support' });
  a.redo();
  expect(reload()).toEqual([100, 200, 300]);
  b.undo();
  expect(b.one(one)!.words).toBeUndefined();
  b.undo();
  expect(reload()).toEqual([100, 300]);
  b.undo();
  expect(reload()).toEqual([100, 300]);
});

test('Undo doesn’t bring back what the other tab removed, and goes on to the step before', () => {
  const [a, b] = [tab(), tab()];
  a.level('100');
  const two = a.level('200');
  a.alter(two, { ink: 'red' });
  hear();
  later();
  b.drop(two);
  a.undo();
  expect(reload()).toEqual([]);
  a.redo();
  expect(reload()).toEqual([100]);
  b.undo();
  expect(reload().sort()).toEqual([100, 200]);
});

test('Remove all takes what stood there, and Undo puts back every one in its place', () => {
  const [a, b] = [tab(), tab()];
  for (const p of ['100', '200', '300']) a.level(p);
  hear();
  b.level('400');
  // Not yet seen in the first tab, so not what its hand meant.
  a.clear();
  expect(reload()).toEqual([400]);
  a.undo();
  expect(reload()).toEqual([100, 200, 300, 400]);
});

test('one drawing copied in both tabs makes two', () => {
  const one = tab().level('100');
  const [a, b] = [tab(), tab()];
  a.copy(one);
  b.copy(one);
  const ids = inBrowser().map((d) => d.id);
  expect(ids).toHaveLength(3);
  expect(new Set(ids).size).toBe(3);
});

// Catches: the browser tells a tab of the other's save only after it has saved its own, as on a machine that is overloaded.
test('a save that hadn’t heard of the other takes nothing away', () => {
  const [a, b] = [tab(), tab()];
  const one = a.level('100');
  late(new Map(), () => b.level('200'));
  expect(prices(inBrowser())).toEqual([200]);
  hear();
  expect(reload().sort()).toEqual([100, 200]);
  expect(a.shows()).toEqual(b.shows());
  // What was removed or changed the moment before stays so.
  let held = new Map(browser.all);
  a.drop(one);
  late(held, () => b.level('300'));
  expect(prices(inBrowser())).toContain(100);
  hear();
  expect(reload().sort()).toEqual([200, 300]);
  for (const t of [a, b]) expect(t.shows().sort()).toEqual([200, 300]);
  held = new Map(browser.all);
  const two = b.level('400');
  late(held, () => a.level('500'));
  a.undo();
  hear();
  expect(reload().sort()).toEqual([200, 300, 400]);
  expect(a.one(two)).toBeDefined();
});

test('what was drawn a moment ago in one tab can be removed in the other, and the tabs come to rest', () => {
  const [a, b] = [tab(), tab()];
  const one = a.level('100');
  hear();
  b.drop(one);
  hear();
  expect(inBrowser()).toEqual([]);
  expect([a.shows(), b.shows()]).toEqual([[], []]);
  // Both change it in the same moment: the last hand has it, in both tabs.
  const two = a.level('200');
  hear();
  const held = new Map(browser.all);
  a.alter(two, { ink: 'red' });
  late(held, () => b.alter(two, { ink: 'sky' }));
  hear();
  expect(a.one(two)).toEqual(b.one(two));
  expect(inBrowser()).toMatchObject([{ id: two }]);
});

test('what the browser refused to keep stays on the page, and is kept with the next save', () => {
  const [a, b] = [tab(), tab()];
  browser.full = true;
  a.level('100');
  browser.full = false;
  expect(inBrowser()).toEqual([]);
  later();
  b.level('200');
  hear();
  expect(a.shows().sort()).toEqual([100, 200]);
  expect(reload().sort()).toEqual([100, 200]);
});

test('no drawing and no step reaches another person or another market', () => {
  const who = person('ann'),
    [a, b] = [tab(who, [BTC, ETH]), tab(who, [BTC, ETH])];
  a.level('100');
  a.level('50', a.stages[1]);
  hear();
  expect(b.shows()).toEqual([100]);
  expect(b.shows(b.stages[1])).toEqual([50]);
  const hers = browser.all.get(KEY());
  act(() => who.set(null));
  act(() => who.set('ben'));
  hear();
  expect([a.shows(), b.shows(), a.shows(a.stages[1])]).toEqual([[], [], []]);
  a.undo();
  a.redo();
  expect(browser.all.has(KEY('ben'))).toBe(false);
  b.level('200');
  hear();
  expect(prices(inBrowser('ben'))).toEqual([200]);
  expect(browser.all.get(KEY())).toBe(hers);
  act(() => who.set('ann'));
  expect(a.shows()).toEqual([100]);
  a.undo();
  expect(browser.all.get(KEY())).toBe(hers);
});
