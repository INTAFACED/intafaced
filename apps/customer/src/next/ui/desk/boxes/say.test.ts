import { expect, it, test } from 'vitest';
import type { Known as Read } from '../../../plug.ts';
import { charts, type Desk, kinds, knows } from './desks.ts';
import { type Kind, KINDS } from './kinds.ts';
import { fits, groups, ids, stand } from './layout.ts';
import { built, say } from './say.ts';
import { putSaid } from './asked.ts';
import { Store } from './store.ts';

const markets = ['BTC', 'ETH', 'SOL', 'LINK', 'FLOW'].map((base) => ({ base, id: `${base}-PERP` }));
const read = (line: string) => say(line, markets, ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'], 'ETH-PERP');
const PANELS = Object.entries(KINDS).filter(([kind]) => kind !== 'chart') as [Kind, (typeof KINDS)[Kind]][];
/** What the desk that everybody begins with doesn't have. */
const ADDED: Kind[] = ['exposure', 'scanner', 'depth', 'flow', 'blocks', 'profile', 'pulse', 'turnover', 'relative'];
const SIZES = [
  [640, 500],
  [1000, 700],
  [1432, 838],
  [1702, 918],
  [2242, 1227],
  [5112, 1378],
] as const;
const kindsOf = (d: Desk): string[] => ids(d.tree).map((id) => d.boxes[id]!.kind);
const added = (d: Desk): string[] =>
  kindsOf(d)
    .filter((k) => ADDED.includes(k as Kind))
    .sort();
/** Every box stands in one place, no place is empty, and nothing is smaller than it works at. */
function sound(d: Desk, w: number, h: number): void {
  expect(ids(d.tree).sort()).toEqual(Object.keys(d.boxes).sort());
  expect(new Set(groups(d.tree).map((g) => g.g)).size).toBe(groups(d.tree).length);
  expect(fits(d.tree, w, h, knows(d.boxes, kinds)), `fits ${w} × ${h}`).toBe(true);
}

// Catches: a panel by the name that stands in its own menu taken for a search, "depth" as the order book, and a line that promises a panel the desk lacks.
it.each(PANELS)('builds the desk that "btc 1m 15m 4h with" its own name asks for: %s', (kind, { name }) => {
  for (const line of [`btc 1m 15m 4h with ${name}`, `BTC 1m, 15m, 4h WITH ${name.toUpperCase()}`]) {
    const said = read(line)!;
    expect(said, line).toMatchObject({ title: 'BTC 1m 15m 4h', main: 'BTC-PERP' });
    expect(said.note.split(' · ')).toEqual(['3 charts', ...new Set([name.toLowerCase(), 'order', 'positions'])]);
    for (const [w, h] of SIZES) {
      const d = built(said, w, h, kinds);
      sound(d, w, h);
      const steps = charts(d).map((id) => (d.boxes[id]!.chosen as { step: string }).step);
      // As tabs of one place, on a very small window, they may stand in another order.
      expect(w < 1000 ? steps.sort() : steps).toEqual(w < 1000 ? ['15m', '1m', '4h'] : ['1m', '15m', '4h']);
      expect(kindsOf(d)).toContain(kind);
      // Only this one came along, and it shows the market that was named.
      expect(added(d)).toEqual(ADDED.includes(kind) ? [kind] : []);
      expect(Object.values(d.boxes).find((b) => b.kind === kind)).toMatchObject({ link: 1, market: null });
      if (ADDED.includes(kind) && w >= 1000) expect(groups(d.tree).some((g) => d.boxes[g.on]!.kind === kind)).toBe(true);
    }
  }
});

it('keeps every panel of a long line, in sight where there is room, and readable charts beside them', () => {
  const said = read(`btc 1m 15m 4h with ${ADDED.map((k) => KINDS[k].name).join(', ')}`)!;
  for (const [w, h] of SIZES) {
    const d = built(said, w, h, kinds),
      at = stand(d.tree, { x: 0, y: 0, w, h }, knows(d.boxes, kinds)).groups;
    sound(d, w, h);
    expect(added(d)).toEqual([...ADDED].sort());
    if (w < 1700) continue;
    for (const g of groups(d.tree)) if (ADDED.includes(d.boxes[g.on]!.kind as Kind)) expect(g.tabs).toHaveLength(1);
    for (const g of groups(d.tree)) if (d.boxes[g.on]!.kind === 'chart') expect(at.get(g.g)!.h).toBeGreaterThanOrEqual(190);
  }
  // Without a chart too, and before the desk was measured.
  for (const [w, h] of [...SIZES, [0, 0]] as const) {
    const d = built(read('just depth, scanner and the market bar')!, w, h, kinds);
    expect(kindsOf(d).sort()).toEqual(['depth', 'scanner', 'strip']);
    if (w) sound(d, w, h);
  }
});

// Catches: three panels that leave the positions their head alone, so that an open trade is out of sight; and "with history" with History closed.
it('keeps rows of the positions in sight, and opens the history where the open orders stood', () => {
  for (const [w, h] of [...SIZES.slice(1), [1710, 900], [2000, 1050]] as const) {
    for (const line of [
      'btc 1m 15m 4h with scanner, depth and trade flow',
      'btc 1m with scanner and exposure',
      'btc eth 5m with large trades',
    ]) {
      const d = built(read(line)!, w, h, kinds),
        at = stand(d.tree, { x: 0, y: 0, w, h }, knows(d.boxes, kinds)).groups,
        list = groups(d.tree).find((g) => g.on === 'positions1')!;
      sound(d, w, h);
      expect(at.get(list.g)!.h, `${line} at ${w}`).toBeGreaterThanOrEqual(150);
    }
    if (w < 1850) continue;
    const shown = groups(built(read('btc 1m with history')!, w, h, kinds).tree).map((g) => g.on.replace(/\d+$/, ''));
    expect(shown).toEqual(expect.arrayContaining(['positions', 'history']));
  }
});

test('the desk that was said keeps its panels when the window goes to another width, and one undo brings the old one back', () => {
  let now: Read<unknown> = { is: 'known', value: null, at: 0 };
  const kept = { read: () => now, watch: () => () => undefined, set: (value: unknown) => void (now = { is: 'known', value, at: 1 }) },
    store = new Store(kinds, kept, undefined, () => [], undefined, 'trading');
  store.measure(1702, 918);
  const before = store.read().desk,
    said = read('btc 1m 15m 4h with scanner, depth and trade flow')!;
  putSaid(store, said.title, built(said, 1702, 918, kinds));
  for (const [w, h] of [...SIZES, [1702, 918]] as const) {
    store.measure(w, h);
    sound(store.read().desk, w, h);
    expect(added(store.read().desk)).toEqual(['depth', 'flow', 'scanner']);
  }
  const again = new Store(kinds, kept, undefined, () => [], undefined, 'trading');
  again.measure(1702, 918);
  expect(added(again.read().desk)).toEqual(['depth', 'flow', 'scanner']);
  store.undo();
  expect(store.read().desk).toEqual(before);
});

// Catches: LINK or FLOW lost to a panel's name, and a panel built where a coin was meant.
it('still takes LINK and FLOW for the coins they are', () => {
  for (const [line, ids, panels] of [
    ['link 5m', ['LINK'], []],
    ['flow 1m 15m', ['FLOW', 'FLOW'], []],
    ['btc link flow 5m', ['BTC', 'LINK', 'FLOW'], []],
    ['btc 1m with flow', ['BTC', 'FLOW'], []],
    ['flow 5m with trade flow', ['FLOW'], ['flow']],
    ['link 1m with large trades and trades', ['LINK'], ['blocks', 'trades']],
    ['link book', ['LINK'], ['book']],
  ] as const) {
    const said = read(line)!;
    expect([line, said.charts.map((c) => c.market)]).toEqual([line, ids.map((b) => `${b}-PERP`)]);
    expect([line, said.kinds]).toEqual([line, [...panels, 'ticket', 'positions']]);
  }
  // A wish to join panels is no desk of LINK, and "order flow" is no ticket beside FLOW.
  for (const line of ['link scanner', 'link depth and exposure', 'btc 1m with order flow', 'link panels'])
    expect([line, read(line)]).toEqual([line, null]);
});

it('reads a name of several words as one, and leaves what it does not know to the search', () => {
  for (const [line, step, panels] of [
    ['btc hourly volume by price', '1h', ['profile']],
    ['btc 5m with hourly volume', '5m', ['turnover']],
    ['btc 1m with big trades', '1m', ['blocks']],
    ['btc 1m with volume profile, depth chart', '1m', ['profile', 'depth']],
    ['btc 1m with ladder', '1m', ['book']],
  ] as const)
    expect([line, read(line)]).toMatchObject([line, { charts: [{ market: 'BTC-PERP', step }], kinds: [...panels, 'ticket', 'positions'] }]);
  for (const line of [
    'depth',
    'depth chart',
    'trade flow scanner',
    'performance',
    'just the market bar',
    'btc 1m with volume',
    'btc 1m with heat map',
    'buy btc with depth',
    'close btc',
    'send 50 to link',
  ])
    expect([line, read(line)]).toEqual([line, null]);
});

// Catches: "without history" with History still behind a tab, and a panel after "without … with" left out in silence.
it('leaves out exactly what stands behind "without"', () => {
  for (const [w, h] of SIZES) {
    const kindsIn = (line: string): string[] => {
      const d = built(read(line)!, w, h, kinds);
      sound(d, w, h);
      return kindsOf(d);
    };
    for (const [kind, { name }] of PANELS) expect([name, kindsIn(`btc 1m 15m without ${name}`).includes(kind)]).toEqual([name, false]);
    const some = kindsIn('btc 1m without book and market bar with depth and scanner');
    expect(some).toEqual(expect.arrayContaining(['chart', 'ticket', 'positions', 'depth', 'scanner']));
    expect(some).not.toContain('book');
    expect(some).not.toContain('strip');
  }
  // What can't be left out like that is never turned into its opposite.
  for (const line of ['btc 1m without', 'btc 5m without link', 'just the book without chart'])
    expect([line, read(line)]).toEqual([line, null]);
});
