import { expect, test, vi } from 'vitest';
import type { Known } from '../../../plug.ts';
import { FIRST_DESK } from '../../../base/around-desk.ts';
import { beginsOn, charts as chartsOf, first, type Kinds, kinds as all, READY } from './desks.ts';
import { groups, ids } from './layout.ts';
import { besideWords } from './say.ts';
import { showBeside } from './asked.ts';
import { Store } from './store.ts';

// Which desk stands when somebody opens the page: "Open charts" for whoever kept nothing, for everybody else the one they left.
const names = ['strip', 'chart', 'book', 'trades', 'ticket', 'watchlist', 'account', 'positions', 'orders', 'history', 'funding'];
const kinds: Kinds = new Map(names.map((kind) => [kind, { least: { w: 100, h: 46 }, likes: { w: 400, h: 300 }, fill: 1 }]));
const account = (was: unknown) => {
  let now: Known<unknown> = { is: 'known', value: was, at: 0 };
  const ears = new Set<() => void>();
  const set = (value: unknown) => {
    now = { is: 'known', value, at: 1 };
    for (const tell of ears) tell();
  };
  return { read: () => now, watch: (tell: () => void) => (ears.add(tell), () => void ears.delete(tell)), set };
};
const opens = (kept: ReturnType<typeof account>) => new Store(kinds, kept, undefined, () => [], undefined, 'open');

test('whoever kept nothing begins on the open charts, and whoever left another desk comes back to it', () => {
  expect(opens(account(null)).read().desks.on).toBe('open');
  const kept = account(null),
    before = opens(kept);
  before.open('scalp');
  expect(opens(kept).read().desks.on).toBe('scalp');
});

test('an account that answers late brings its own desk, unless somebody already chose one here', () => {
  const late = account(null),
    store = opens(late);
  store.listen();
  late.set({ ...first(), on: 'majors' });
  expect(store.read().desks.on).toBe('majors');

  const chosen = account(null),
    other = opens(chosen);
  other.listen();
  other.open('scalp');
  chosen.set({ ...first(), on: 'majors' });
  expect(other.read().desks.on).toBe('scalp');
});

// Catches: an ultrawide that opens on the desk of the way around, or on "Open charts", for somebody who never chose one; and a desk of theirs that Pro replaces.
test.each([
  [6087, 1652, 'pro', 'pro'],
  [3432, 1378, 'pro', 'pro'],
  [1702, 918, 'open', 'first'],
  [2552, 1378, 'open', 'first'],
])('a first visit at %i × %i, by every way in', (w, h, plain, around) => {
  const on = (kept: ReturnType<typeof account>) => new Store(all, kept, undefined, () => [], undefined, beginsOn(w), { w, h }),
    laid = () => JSON.parse(JSON.stringify(FIRST_DESK)) as typeof FIRST_DESK;
  // A market's link, and whoever signs in without any desk.
  expect(on(account(null)).read().desks.on).toBe(plain);
  // Skip, and the last page of the way around. Their desk from there stays in the list.
  const kept = account(laid()),
    store = on(kept);
  expect(store.read().desks.on).toBe(around);
  expect(store.read().desks.all.map((s) => s.name)).toContain('Morning');
  // The account answers only once the desk stands.
  const late = account(null),
    waits = on(late);
  waits.listen();
  late.set(laid());
  expect(waits.read().desks.on).toBe(around);
  // They used the laptop's: on an ultrawide that is new to them nobody has chosen that desk yet.
  const other = laid(),
    first = other.all.at(-1)! as { at: Record<string, unknown> };
  first.at = { ...first.at, laptop: first.at['wide'] };
  expect(on(account(other)).read().desks.on).toBe(around);

  // Whatever they choose or arrange here, they come back to.
  for (const id of ['first', 'scalp']) {
    store.open('focus');
    store.open(id);
    expect(on(kept).read().desks.on).toBe(id);
  }
  store.open('first');
  const edited = on(kept);
  edited.close(['funding1'], 'Funding');
  const theirs = (kept.read() as { value: { by?: unknown } }).value;
  expect(on(account(theirs)).read().desks.on).toBe('first');
  // Also in a browser that is new to them, which doesn't know who wrote it.
  expect(on(account({ ...theirs, by: undefined })).read().desks.on).toBe('first');
});

// Catches: a ready desk of ours that comes later moves somebody off the desk they work on, or changes what Alt and a number open.
test('a new ready desk is offered at the end, and everybody stays on the desk they left', () => {
  const kept = account(null),
    before = opens(kept);
  before.open('scalp');
  const { desks: saved } = before.read(),
    older = { ...saved, all: saved.all.filter((s) => s.made !== 'flow') };
  const { desks } = opens(account(older)).read();
  expect(desks.on).toBe('scalp');
  expect(desks.all.map((s) => s.id)).toEqual([...older.all.map((s) => s.id), 'flow']);
  expect(READY.at(-1)).toBe('flow');
});

// Catches: a layout that is kept because somebody came from the film, and one that replaces what a person set up themselves.
test('whoever comes from the film sits at its desk, and only a hand keeps anything', () => {
  const seated = (kept: ReturnType<typeof account>) =>
    new Store(kinds, kept, undefined, () => [], undefined, 'flow', { w: 1200, h: 668 }, { box: 'history', steps: ['1m', '5m'] as const });
  const front = (store: Store) => groups(store.read().desk.tree).find((g) => g.tabs.includes('history1'))!.on;
  const kept = account(null),
    set = vi.spyOn(kept, 'set'),
    store = seated(kept);
  store.listen();
  store.measure(1180, 660);
  store.face('BTC');
  expect(store.read()).toMatchObject({ setUp: { id: 'flow', at: {} }, undo: null });
  expect(front(store)).toBe('history1');
  expect(store.read().desk.boxes['chart1']!.chosen).toEqual({ step: '1m' });
  expect(set).not.toHaveBeenCalled();
  store.show('positions1');
  expect(front(store)).toBe('positions1');

  // Another desk is ours as it comes, and the film's times wait on its own.
  const looks = seated(account(null));
  looks.open('majors');
  expect(looks.read().desk.boxes['chart2']!.chosen).toEqual({ step: '15m' });
  looks.open('flow');
  expect(looks.read().desk.boxes['chart1']!.chosen).toEqual({ step: '1m' });

  const own = seated(account({ ...first(), on: 'scalp' })),
    plain = opens(account({ ...first(), on: 'scalp' }));
  plain.measure(1200, 668);
  expect(own.read().desk).toEqual(plain.read().desk);
  expect(own.read().desks).toEqual(plain.read().desks);
});

// Catches: a person's own desk that the film's replaces for good, or that comes back under their hands while they look; and one they can't get back to.
test('after the film its desk stands before a person’s own one, which stays as they left it until they choose', () => {
  let sits = true;
  const arrives = (kept: ReturnType<typeof account>) =>
      new Store(kinds, kept, undefined, () => [], undefined, 'flow', undefined, {
        box: null,
        steps: ['1m', '5m'],
        sits: () => sits,
        gotUp: () => void (sits = false),
      }),
    own = { ...first(), on: 'scalp' },
    kept = account(own),
    set = vi.spyOn(kept, 'set'),
    store = arrives(kept);
  store.listen();
  expect(store.read()).toMatchObject({ setUp: { id: 'flow', at: {} }, undo: null });
  expect(store.read().desk.boxes['chart1']!.chosen).toEqual({ step: '1m' });
  expect(set).not.toHaveBeenCalled();

  // Another market is no other desk: it is kept, and next time they come back to their own.
  store.market('chart2', 'SOL');
  expect(kept.read()).toMatchObject({ value: { on: 'scalp' } });
  expect(opens(kept).read().desks.on).toBe('scalp');
  // They go to another page and come back.
  expect(arrives(kept).read().desks.on).toBe('flow');

  store.open('majors');
  expect(sits).toBe(false);
  expect(kept.read()).toMatchObject({ value: { on: 'majors' } });
  expect(arrives(kept).read().desks.on).toBe('majors');

  // Their desks are only said once the film's stands.
  sits = true;
  const late = account(null),
    before = arrives(late);
  before.listen();
  late.set(own);
  expect(before.read().desks.on).toBe('flow');
  before.market('chart2', 'SOL');
  expect(late.read()).toMatchObject({ value: { on: 'scalp' } });
  // Whoever changes it works on it from now on.
  before.close(['trades1'], 'Trades');
  expect(late.read()).toMatchObject({ value: { on: 'flow' } });
});

// ---- what the small charts show
const small = (store: Store) =>
  Object.values(store.read().desk.boxes)
    .filter((b) => b.kind === 'chart' && b.link === 0)
    .map((b) => b.market);
const trades = ['ANT', 'HYPE', 'BTC', 'ETH', 'SOL'];
const charts = (kept = account(null), top = () => trades) => {
  const store = new Store(kinds, kept, undefined, top, undefined, 'open');
  store.meet(true);
  return store;
};

// Catches: the coin of the big chart a second time beside it while another open trade has no chart (seen on a borrowed account with ANT, HYPE and BTC).
test('the small charts show the other open trades, the largest first, and never the coin of the big chart', () => {
  const store = charts();
  store.face('ANT');
  expect(small(store)).toEqual(['HYPE', 'BTC']);
  // Only the chart whose coin went to the front takes another one. What somebody is looking at doesn't change its place.
  store.face('BTC');
  expect(small(store)).toEqual(['HYPE', 'ANT']);
  store.face('SOL');
  expect(small(store)).toEqual(['HYPE', 'ANT']);
});

// Catches: candles asked for ahead that belong to other coins than the ones the desk then shows, and a desk that is changed by the question.
test('a desk nobody has seen yet says which coins its small charts will show, and is not changed by it', () => {
  let top: string[] = [];
  const store = new Store(kinds, account(null), undefined, () => top, undefined, 'open'),
    before = store.read();
  expect(store.soon('ANT')).toEqual([]);
  // The prices came after it was built, and a hidden room doesn't hear of that.
  top = trades;
  const said = store.soon('ANT').map((b) => b.market);
  expect(said).toEqual(['HYPE', 'BTC']);
  expect(store.read()).toBe(before);
  store.face('ANT');
  store.meet(true);
  expect(small(store)).toEqual(said);
  // On somebody else's account nothing is asked ahead.
  store.face('ANT', true);
  expect(store.soon('ANT')).toEqual([]);
});

test('a chart somebody chose keeps its market, also after a reload, and the other one goes on by itself', () => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  store.market('chart2', 'ETH');
  expect(small(store)).toEqual(['ETH', 'HYPE']);
  store.face('HYPE');
  const again = charts(kept);
  again.face('HYPE');
  expect(small(again)).toEqual(['ETH', 'ANT']);
});

// Catches (#21134): the chart that stayed took the market of the one that was closed, so the closed market was still there and the kept one had gone.
const markets = (store: Store) =>
  Object.fromEntries(
    Object.entries(store.read().desk.boxes).flatMap(([id, b]) => (b.kind === 'chart' && b.link === 0 ? [[id, b.market]] : [])),
  );
test.each([
  ['chart2', 'chart3', 'BTC'],
  ['chart3', 'chart2', 'HYPE'],
])('closing %s leaves %s on its market, also after a reload, and undo brings both back', (shut, stays, market) => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  const before = markets(store);
  expect(before).toEqual({ chart2: 'HYPE', chart3: 'BTC' });
  store.close([shut], 'Chart');
  expect(markets(store)).toEqual({ [stays]: market });
  const again = charts(kept);
  again.face('ANT');
  expect(markets(again)).toEqual({ [stays]: market });
  store.undo();
  expect(markets(store)).toEqual(before);
  const back = charts(kept);
  back.face('ANT');
  expect(markets(back)).toEqual(before);
  store.redo();
  expect(markets(store)).toEqual({ [stays]: market });
});

// Catches: a chart that keeps its market after a close as if a hand had chosen it: twice on the desk, or in the way of a trade opened since.
test('the chart that stays still gives way to its own market in front and to a new trade', () => {
  let top = trades;
  const store = charts(account(null), () => top);
  store.face('ANT');
  store.close(['chart2'], 'Chart');
  store.face('BTC');
  expect(small(store)).toEqual(['ANT']);

  const other = charts(account(null), () => top);
  other.face('ANT');
  other.close(['chart2'], 'Chart');
  top = ['LIT', ...trades];
  other.face('SOL');
  expect(small(other)).toEqual(['LIT']);
});

test('on a borrowed account the chart that stays keeps its market too, and that market never reaches their own desk', () => {
  const kept = account(null),
    lent = charts(kept, () => ['HYPE', 'LIT', 'XRP', 'BTC']);
  lent.face('HYPE', true);
  expect(small(lent)).toEqual(['LIT', 'XRP']);
  lent.close(['chart2'], 'Chart');
  expect(small(lent)).toEqual(['XRP']);
  lent.show('orders1');
  expect(small(lent)).toEqual(['XRP']);
  expect(JSON.stringify(kept.read())).not.toMatch(/LIT|XRP/);
  lent.undo();
  expect(markets(lent)).toMatchObject({ chart3: 'XRP' });
});

test('a small chart that becomes another panel, joins a group or goes with the number of charts moves no other', () => {
  const four = () => {
    const store = charts(account(null), () => twenty);
    store.face('BTC');
    store.open('majors');
    expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
    return store;
  };
  const became = four();
  became.become('chart2', 'trades');
  expect(shown(became)).toEqual(['front', 'ZEC', 'SOL']);
  became.become('chart4', 'trades');
  expect(shown(became)).toEqual(['front', 'ZEC']);
  became.undo();
  expect(shown(became)).toEqual(['front', 'ZEC', 'SOL']);
  const joined = four();
  joined.link('chart2', 1, 'ETH');
  expect(shown(joined)).toEqual(['front', 'front', 'ZEC', 'SOL']);
  const two = four();
  two.close(['chart2', 'chart3'], 'Charts');
  expect(shown(two)).toEqual(['front', 'SOL']);
  two.undo();
  expect(shown(two)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
  const oneByOne = four();
  oneByOne.close(['chart2'], 'Chart');
  oneByOne.close(['chart3'], 'Chart');
  expect(shown(oneByOne)).toEqual(['front', 'SOL']);
  // Each finds its own market again, also where they stood in another order than the desk would give them.
  const turned = charts(account(null), () => twenty);
  turned.face('SOL');
  turned.open('majors');
  turned.face('ETH');
  expect(shown(turned)).toEqual(['front', 'SOL', 'BTC', 'ZEC']);
  turned.close(['chart2', 'chart3'], 'Charts');
  expect(shown(turned)).toEqual(['front', 'ZEC']);
  turned.undo();
  expect(shown(turned)).toEqual(['front', 'SOL', 'BTC', 'ZEC']);
  // The market in front changed places with one of them, so the last chart shows the first market.
  const fewer = charts(account(null), () => twenty);
  fewer.face('SOL');
  fewer.open('majors');
  expect(shown(fewer)).toEqual(['front', 'ETH', 'BTC', 'ZEC']);
  fewer.face('ETH');
  expect(shown(fewer)).toEqual(['front', 'SOL', 'BTC', 'ZEC']);
  fewer.count(2, fresh);
  expect(shown(fewer)).toEqual(['front', 'SOL']);
});

test('a closed chart that comes back with the number of charts leaves the others their markets, also after a reload', () => {
  const kept = account(null),
    store = charts(kept, () => twenty);
  store.face('BTC');
  store.open('trading');
  store.count(5, fresh);
  expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL', 'M0']);
  store.close(['chart2'], 'Chart');
  store.face('SOL');
  store.count(4, fresh);
  const now = markets(store);
  expect(now['chart3']).toBe('ZEC');
  const again = charts(kept, () => twenty);
  again.face('SOL');
  expect(markets(again)).toEqual(now);
});

// Catches: a saved layout with something broken in it takes the desk along.
test('a damaged list of closed markets in a saved layout is left out', () => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  store.close(['chart2'], 'Chart');
  const old = JSON.parse(JSON.stringify(kept.read())).value;
  for (const s of old.all)
    for (const d of Object.values<{ boxes: { chart3: object } }>(s.at)) Object.assign(d.boxes.chart3, { passed: [7, null, {}] });
  const again = charts(account(old));
  again.face('ANT');
  expect(small(again)).toEqual(['HYPE']);
});

// Catches: opening a tab keeps the whole desk, and with it the markets we had found that day.
test('a desk that was only kept for its tabs finds its markets anew, also one that was kept before', () => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  store.show('orders1');
  const again = charts(kept, () => ['LIT', 'ANT', 'BTC']);
  again.face('ANT');
  expect(small(again)).toEqual(['LIT', 'BTC']);

  const old = JSON.parse(JSON.stringify(kept.read())).value;
  for (const s of old.all)
    for (const d of Object.values<{ boxes: object }>(s.at)) Object.assign(d.boxes, { chart2: { kind: 'chart', link: 0, market: 'ANT' } });
  const before = charts(account(old));
  before.face('ANT');
  expect(small(before)).toEqual(['HYPE', 'BTC']);
});

// Catches: somebody else's account changes the layout a person keeps for their own.
test('on a borrowed account every small chart shows its trades, and nothing picked there reaches their own desk', () => {
  const kept = account(null),
    own = charts(kept);
  own.face('ANT');
  own.market('chart2', 'ETH');
  const mine = JSON.stringify(kept.read());

  const lent = charts(kept, () => ['HYPE', 'LIT', 'SOL', 'BTC']);
  lent.face('HYPE', true);
  expect(small(lent)).toEqual(['LIT', 'SOL']);
  lent.market('chart3', 'XRP');
  expect(small(lent)).toEqual(['LIT', 'XRP']);
  expect(JSON.stringify(kept.read())).toBe(mine);
  lent.show('orders1');
  const back = charts(kept);
  back.face('ANT');
  expect(small(back)).toEqual(['ETH', 'HYPE']);
});

// ---- how many charts
const twenty = ['ETH', 'BTC', 'ZEC', 'SOL', ...Array.from({ length: 16 }, (_, i) => `M${i}`)];
const fresh = () => ({ kind: 'chart', link: 0, market: null, chosen: undefined }) as const;
const shown = (store: Store) => {
  const { desk } = store.read();
  return chartsOf(desk).map((id) => (desk.boxes[id]!.link === 1 ? 'front' : desk.boxes[id]!.market));
};

// Catches (#18916): BTC twice on "Four markets", and no chart for the only open trade.
test('four markets are four, and the open trade is one of them, whichever stands in front', () => {
  const store = charts(account(null), () => twenty);
  store.face('BTC');
  store.open('majors');
  expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
  store.face('ETH');
  expect(shown(store)).toEqual(['front', 'BTC', 'ZEC', 'SOL']);
});

test('one to sixteen charts never show a market twice, and a press on one changes no other', () => {
  const store = charts(account(null), () => twenty);
  store.face('BTC');
  store.open('trading');
  for (const n of [5, 7, 8, 10, 16, 3, 9]) {
    store.count(n, fresh);
    const all = shown(store);
    expect(all).toHaveLength(n);
    expect(new Set([...all, 'BTC']).size).toBe(n + 1);
  }
  const before = shown(store);
  store.face('SOL');
  expect(shown(store)).toEqual(before.map((m) => (m === 'SOL' ? 'BTC' : m)));
});

// Catches (#18914): the arrangement somebody built is gone after 8 charts, a reload and back.
test('a desk of your own comes back from eight charts as it was, also after a reload and after another desk', () => {
  const kept = account(null),
    store = charts(kept, () => twenty);
  store.measure(1432, 838);
  store.face('BTC');
  store.open('trading');
  store.count(2, fresh);
  store.move(['book1'], { by: groups(store.read().desk.tree).find((g) => g.tabs.includes('watchlist1'))!.g, side: 'below' });
  const built = JSON.stringify(store.read().desk);
  store.count(8, fresh);
  store.show('orders1');
  store.open('focus');
  store.count(4, fresh);
  store.open('trading');

  const again = charts(kept, () => twenty);
  again.measure(1432, 838);
  again.face('BTC');
  expect(shown(again)).toHaveLength(8);
  again.count(2, fresh);
  expect(JSON.stringify(again.read().desk)).toBe(built);
});

test('a box that was moved while eight charts stand is not thrown away', () => {
  const store = charts(account(null), () => twenty);
  store.measure(2400, 1300);
  store.face('BTC');
  store.open('trading');
  store.count(8, fresh);
  const lists = groups(store.read().desk.tree).find((g) => g.tabs.includes('positions1'))!;
  expect(store.move(['positions1'], { by: lists.g, side: 'left' })).toBe(true);
  store.count(2, fresh);
  expect(groups(store.read().desk.tree).find((g) => g.tabs.includes('positions1'))!.tabs).toEqual(['positions1']);
  expect(ids(store.read().desk.tree)).toContain('orders1');
});

// Catches: the version before this one, opened after it, showed the coin of the big chart in all three charts.
test('what is saved shows different markets in a version that does not look for them itself', () => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  store.show('orders1');
  const saved = JSON.parse(JSON.stringify(kept.read())).value.all.find((s: { id: string }) => s.id === 'open').at.laptop.boxes;
  expect([saved.chart2.market, saved.chart3.market]).toEqual(['HYPE', 'BTC']);
});

test('a desk of your own from an older version never shows the coin of the big chart twice', () => {
  const kept = account(null),
    store = charts(kept);
  store.face('ANT');
  store.show('orders1');
  const old = JSON.parse(JSON.stringify(kept.read())).value;
  const was = old.all.find((s: { id: string }) => s.id === 'open');
  const boxes = {
    ...was.at.laptop.boxes,
    chart2: { kind: 'chart', link: 0, market: 'ANT' },
    chart3: { kind: 'chart', link: 0, market: 'ETH' },
  };
  old.all.push({ id: 'own-1', name: 'Mine', made: null, at: { laptop: { ...was.at.laptop, boxes } } });
  old.on = 'own-1';
  const again = charts(account(old));
  again.face('ANT');
  expect(small(again)).toEqual(['HYPE', 'ETH']);
  again.face('SOL');
  expect(small(again)).toEqual(['ANT', 'ETH']);
});

// Catches: six charts on the laptop and one as soon as the window becomes wide or half a screen.
test('the number of charts goes with the window to every width, and the ready desk comes back from there too', () => {
  const store = charts(account(null), () => twenty);
  store.measure(1432, 838);
  store.face('BTC');
  store.open('trading');
  store.count(6, fresh);
  for (const [w, h] of [
    [5112, 1378],
    [847, 918],
    [2552, 1378],
  ] as const) {
    store.measure(w, h);
    const all = shown(store);
    expect(new Set([...all, 'BTC']).size, `${w}`).toBe(7);
    expect(all).toHaveLength(6);
  }
  store.count(1, fresh);
  const boxes = groups(store.read().desk.tree).map((g) => g.tabs.join());
  const plain = charts(account(null), () => twenty);
  plain.measure(2552, 1378);
  plain.face('BTC');
  plain.open('trading');
  expect(boxes).toEqual(groups(plain.read().desk.tree).map((g) => g.tabs.join()));
  store.measure(1432, 838);
  expect(shown(store)).toHaveLength(6);

  // Tried at half a screen and taken back is no change there: the next number from elsewhere arrives.
  const tried = charts(account(null), () => twenty);
  tried.face('BTC');
  tried.open('trading');
  tried.measure(847, 918);
  tried.count(8, fresh);
  tried.count(1, fresh);
  expect(tried.read().setUp.at).toEqual({});
  tried.measure(1432, 838);
  tried.count(5, fresh);
  tried.measure(847, 918);
  expect(shown(tried)).toHaveLength(5);

  // Sizes somebody gave the panels are theirs: a number tried after that brings them back.
  const pulled = charts(account(null), () => twenty);
  pulled.face('BTC');
  pulled.open('trading');
  pulled.measure(1432, 838);
  pulled.edit('Size', (d) => {
    if (!('sizes' in d.tree)) return null;
    const [one = 0, two = 0, ...rest] = d.tree.sizes;
    return { ...d, tree: { ...d.tree, sizes: [one - 40, two + 40, ...rest] } };
  });
  const mine = JSON.stringify(pulled.read().desk.tree);
  pulled.count(2, fresh);
  expect(JSON.stringify(pulled.read().desk.tree)).not.toBe(mine);
  pulled.count(1, fresh);
  expect(JSON.stringify(pulled.read().desk.tree)).toBe(mine);

  // Whoever closes every chart of a changed number still has a desk at every other width.
  const none = charts(account(null), () => twenty);
  none.measure(1432, 838);
  none.face('BTC');
  none.open('trading');
  none.count(2, fresh);
  const chart = (id: string): boolean => none.read().desk.boxes[id]?.kind === 'chart';
  none.close(Object.keys(none.read().desk.boxes).filter(chart), 'Charts');
  expect(Object.keys(none.read().desk.boxes).filter(chart)).toEqual([]);
  none.measure(2552, 1378);
  expect(groups(none.read().desk.tree).map((g) => g.tabs.join())).toEqual(groups(plain.read().desk.tree).map((g) => g.tabs.join()));
});

// ---- "show me nvidia and gold"
// Catches: another box, the main chart or the layout that changes along with the charts that were named, and a way back that keeps the new markets.
test('named markets take the first charts beside the main one, nothing else changes, and one undo brings all of it back', () => {
  const kept = account(null),
    store = charts(kept, () => twenty);
  store.face('BTC');
  store.open('majors');
  const before = store.read().desk;
  expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
  expect(store.beside()).toEqual(['chart2', 'chart3', 'chart4']);
  // SOL already stands on the last one: it stays there.
  showBeside(store, ['SOL', 'GOLD'], 'TEST');
  expect(shown(store)).toEqual(['front', 'SOL', 'GOLD', 'SOL']);
  const after = store.read().desk;
  expect(after.tree).toEqual(before.tree);
  for (const id of ids(before.tree))
    if (id !== 'chart2' && id !== 'chart3') expect(after.boxes[id]!.market, id).toBe(before.boxes[id]!.market);
  expect(store.read().said).toMatchObject({ words: 'TEST', back: true });
  const again = charts(kept, () => twenty);
  again.face('BTC');
  expect(shown(again)).toEqual(['front', 'SOL', 'GOLD', 'SOL']);

  store.undo();
  expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
  store.redo();
  expect(shown(store)).toEqual(['front', 'SOL', 'GOLD', 'SOL']);
  // What a hand picked since is newer than the step.
  store.market('chart3', 'M9');
  store.undo();
  expect(shown(store)).toEqual(['front', 'ETH', 'M9', 'SOL']);
});
// Catches a scan preview that names two independent charts but displaces a third automatically filled chart.
test('a scan leaves the same market on an unrequested chart through reruns, undo and return', () => {
  const kept = account(null),
    store = charts(kept, () => twenty);
  store.face('BTC');
  store.open('majors');
  const before = store.read().desk,
    saved = kept.read();
  const run = () =>
    store.research('Leaders', [
      { panel: 'chart2', id: 'SOL', chart: { step: '5m' } },
      { panel: 'chart3', id: 'GOLD', chart: { step: '4h' } },
    ]);
  const check = (expected: string[]) => {
    expect(shown(store)).toEqual(['front', ...expected, 'SOL']);
    const { desk } = store.read();
    expect(desk.boxes['chart1']).toEqual(before.boxes['chart1']);
    expect(desk.boxes['chart4']!.chosen).toEqual(before.boxes['chart4']!.chosen);
    expect(desk.tree).toEqual(before.tree);
    expect(kept.read()).toEqual(saved);
  };
  expect(before.boxes['chart4']!.hand).toBeUndefined();
  run();
  check(['SOL', 'GOLD']);
  store.research('Fewer', [{ panel: 'chart2', id: 'ZEC', chart: { step: '1h' } }]);
  check(['ZEC', 'ZEC']);
  expect(store.read().desk.boxes['chart3']!.chosen).toEqual(before.boxes['chart3']!.chosen);
  store.undo();
  check(['SOL', 'GOLD']);
  store.undo();
  expect(store.read().desk).toEqual(before);
  store.redo();
  check(['SOL', 'GOLD']);
  store.open('majors');
  expect(store.read().desk).toEqual(before);
  expect(store.read().desks.all.some((s) => s.research)).toBe(false);
});
test('a chart nobody named keeps its market, though the desk itself would find it another one', () => {
  const store = charts(account(null), () => twenty);
  store.face('BTC');
  store.open('majors');
  showBeside(store, ['GOLD'], 'TEST');
  expect(shown(store)).toEqual(['front', 'GOLD', 'ZEC', 'SOL']);
  store.undo();
  expect(shown(store)).toEqual(['front', 'ETH', 'ZEC', 'SOL']);
});
test('on a borrowed account the named markets and the way back stay out of the person’s own desk', () => {
  const kept = account(null),
    own = charts(kept, () => twenty);
  own.face('BTC');
  own.open('majors');
  const mine = JSON.stringify(kept.read()),
    lent = charts(kept, () => twenty);
  lent.face('BTC', true);
  const was = shown(lent);
  showBeside(lent, ['XRP', 'GOLD'], 'TEST');
  expect(shown(lent)).toEqual(['front', 'XRP', 'GOLD', was[3]]);
  lent.undo();
  expect(shown(lent)).toEqual(was);
  expect(JSON.stringify(kept.read())).toBe(mine);
});
test('with fewer charts than named markets the line says what it does and who is left out', () => {
  expect(besideWords(['NVDA', 'GOLD'], 3)).toEqual({ title: 'NVDA and GOLD beside the main chart', note: '' });
  expect(besideWords(['BTC', 'ETH', 'SOL'], 1)).toEqual({
    title: 'BTC beside the main chart',
    note: 'Only 1 chart stands there, so ETH and SOL are left out',
  });
  expect(besideWords(['BTC', 'ETH', 'SOL'], 2)).toEqual({
    title: 'BTC and ETH beside the main chart',
    note: 'Only 2 charts stand there, so SOL is left out',
  });
  expect(besideWords(['BTC', 'ETH'], 0).off).toBe('No chart stands beside the main one. Add one first.');
});

// Catches: two windows both calling their first BTC ticket ticket1. A panel id alone aliases their drafts and routes one price to both.
test('a second desk owns different tickets even when both have ticket1', () => {
  const kept = account(null),
    main = opens(kept),
    second = () => new Store(kinds, kept, undefined, () => [], { on: 'execution', opener: main }),
    a = second(),
    b = second(),
    key = a.panelKey('ticket1');
  expect(new Set([main.seat(key), a.seat(key), b.seat(key)]).size).toBe(3);
  const seat = a.seat(key);
  expect(a.leave('ticket1')).toBe(true);
  expect(a.seat(a.panelKey('@ticket1'))).toBe(seat);
  a.home('ticket1');
  expect(a.seat(a.panelKey('ticket1'))).toBe(seat);
});

// Catches: a BTC ticket on a second desk taking over an ETH group because the first desk is absent from the local layout.
test('joining a live group in another window keeps its market and stops counting it when closed', () => {
  const kept = account(null),
    main = new Store(kinds, kept, undefined, () => [], undefined, 'pro', { w: 5000, h: 1300 }),
    stop = main.listen();
  main.link('chart2', 2, 'ETH-PERP');
  const room = new Store(kinds, kept, undefined, () => [], { on: 'execution', opener: main }),
    close = room.listen();
  expect(room.joined(2, 'chart2')).toBe(true);
  room.link('ticket1', 2, 'BTC-PERP');
  expect(main.read().desks.links[2]).toBe('ETH-PERP');
  room.market('ticket1', 'SOL-PERP');
  expect(main.read().desks.links[2]).toBe('SOL-PERP');
  main.link('chart2', 1, 'SOL-PERP');
  expect(main.joined(2, null, true)).toBe(true);
  close();
  expect(main.joined(2, null, true)).toBe(false);
  stop();
});

// Catches: closing a detached order after changing desks silently replaces the new size. Each layout has a valid ticket1.
test('two overlapping tickets stay distinct on return, in either direction', () => {
  const store = opens(account(null)),
    first = store.read().setUp.id,
    key = (id = 'ticket1') => store.seat(store.panelKey(id)),
    original = key();
  expect(store.leave('ticket1')).toBe(true);
  store.open('execution');
  const second = key();
  expect(second).not.toBe(original);
  expect(key('@ticket1')).toBe(original);
  store.home('ticket1');
  expect(key()).toBe(second);
  expect(store.leave('ticket1')).toBe(true);
  store.open(first);
  expect(key()).toBe(original);
  expect(key('@ticket1')).toBe(second);
  store.home('ticket1');
  expect(key()).toBe(original);
  store.open('execution');
  expect(key()).toBe(second);
});
