import { expect, test, vi } from 'vitest';
import type { Known } from '../../../plug.ts';
import { first, type Kinds, READY } from './desks.ts';
import { groups } from './layout.ts';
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
    new Store(kinds, kept, undefined, () => [], undefined, 'flow', { w: 1200, h: 668 }, 'history');
  const front = (store: Store) => groups(store.read().desk.tree).find((g) => g.tabs.includes('history1'))!.on;
  const kept = account(null),
    set = vi.spyOn(kept, 'set'),
    store = seated(kept);
  store.listen();
  store.measure(1180, 660);
  store.face('BTC');
  expect(store.read()).toMatchObject({ setUp: { id: 'flow', at: {} }, undo: null });
  expect(front(store)).toBe('history1');
  expect(set).not.toHaveBeenCalled();
  store.show('positions1');
  expect(front(store)).toBe('positions1');

  const own = seated(account({ ...first(), on: 'scalp' })),
    plain = opens(account({ ...first(), on: 'scalp' }));
  plain.measure(1200, 668);
  expect(own.read().desk).toEqual(plain.read().desk);
  expect(own.read().desks).toEqual(plain.read().desks);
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
  store.face('BTC');
  expect(small(store)).toEqual(['ANT', 'HYPE']);
  store.face('SOL');
  expect(small(store)).toEqual(['ANT', 'HYPE']);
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
