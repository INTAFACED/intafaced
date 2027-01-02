// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { keeper } from '../../../live/kept.ts';
import { kinds } from './desks.ts';
import { groups, type Node, stand } from './layout.ts';
import { Store, withTabs } from './store.ts';

// A panel in a window of its own, and a browser that ends without asking anybody. Seen in Brave on Windows: after a crash the desk came back with an
// empty gap where the watchlist had been, signed in as well. What the browser holds is all that is left, so each test opens the page anew from it.
const scope = (first: string) => {
  let now = first;
  const ears = new Set<() => void>();
  return {
    read: () => now,
    watch: (f: () => void) => (ears.add(f), () => void ears.delete(f)),
    set(next: string) {
      now = next;
      for (const tell of ears) tell();
    },
  };
};
const stops: (() => void)[] = [];
const page = (who = scope('ann'), on = 'pro') => {
  const kept = keeper(who)<unknown>('desk:boxes', null),
    store = new Store(kinds, kept, undefined, () => ['BTC', 'ETH', 'SOL', 'XRP'], undefined, on, { w: 1704, h: 890 });
  store.face('BTC');
  stops.push(store.listen());
  const room = (desk: string) => {
    const one = new Store(kinds, kept, undefined, () => ['BTC', 'ETH', 'SOL', 'XRP'], { on: desk, opener: store });
    stops.push(one.listen());
    return one;
  };
  return Object.assign(store, { room });
};
/** Power gone, now: nothing is said to the page before. */
const crash = () => page();
const tree = (s: Store): Node => s.read().desk.tree;
const has = (s: Store, id: string) => !!s.read().desk.boxes[id] && groups(tree(s)).some((g) => g.tabs.includes(id));
const onDisk = () => localStorage.getItem('intafaced.next.ann.desk:boxes');
const chosen = (s: Store, id: string) => s.read().desk.boxes[id]?.chosen as Record<string, unknown> | undefined;

beforeAll(() => withTabs());
beforeEach(() => localStorage.clear());
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  localStorage.clear();
});

test('after a crash the panel stands exactly where it stood before it went out', () => {
  const s = page(),
    before = tree(s);
  expect(s.leave('watchlist1')).toBe(true);
  expect(has(s, 'watchlist1')).toBe(false);
  expect(tree(crash())).toEqual(before);
});

// Brave writes to the disk late, so a crash can bring back any state of a minute ago.
test('from the press that sends it out until it is home again, nothing that is kept lacks the panel', () => {
  const s = page(),
    seen: (string | null)[] = [];
  const look = () => seen.push(onDisk());
  s.leave('watchlist1');
  look();
  s.show('exposure1');
  look();
  s.edit('Closed', () => null);
  s.close(['book1'], 'Order book');
  look();
  s.undo();
  look();
  s.open('scan');
  look();
  s.open('pro');
  look();
  s.home('watchlist1');
  look();
  expect(has(s, 'watchlist1')).toBe(true);
  for (const one of seen) {
    localStorage.setItem('intafaced.next.ann.desk:boxes', one!);
    const back = crash();
    back.open('pro');
    expect(has(back, 'watchlist1')).toBe(true);
  }
});

test('what is changed around it while it is out is kept with it', () => {
  const s = page();
  s.leave('watchlist1');
  s.close(['book1'], 'Order book');
  s.set1('chart1', { chosen: { ...chosen(s, 'chart1'), step: '5m' } }, 'Setting');
  const back = crash();
  expect(has(back, 'watchlist1')).toBe(true);
  expect(has(back, 'book1')).toBe(false);
  expect(chosen(back, 'chart1')?.step).toBe('5m');
  // And its own window closing says nothing else than a crash.
  s.home('watchlist1');
  expect(tree(s)).toEqual(tree(back));
});

test('only another tab opened on the desk leaves its place as it was', () => {
  const s = page(),
    many = groups(tree(s)).find((g) => g.tabs.length > 1 && !g.tabs.includes('watchlist1'))!,
    other = many.tabs.find((t) => t !== many.on)!;
  s.show(other);
  const before = tree(s);
  s.show(many.on);
  s.leave('watchlist1');
  s.show(other);
  expect(tree(crash())).toEqual(before);
  s.home('watchlist1');
  expect(tree(s)).toEqual(before);
});

// Catches: an edge pulled elsewhere while it is out, and the watchlist comes home in another place and another size.
test('a panel comes back between its old neighbours and as large as it was, whatever moved meanwhile', () => {
  const s = page(),
    at = (x: Store, id: string) => {
      const { desk, area } = x.read();
      return stand(desk.tree, { x: 0, y: 0, ...area }, x.know).groups.get(groups(desk.tree).find((g) => g.tabs.includes(id))!.g)!;
    },
    was = at(s, 'watchlist1');
  s.leave('watchlist1');
  s.stretch('book1', 'w', 40);
  s.close(['exposure1'], 'Exposure');
  const back = crash();
  expect(at(back, 'watchlist1')).toEqual(was);
  expect(at(back, 'account1').x).toBe(was.x);
  s.home('watchlist1');
  expect(at(s, 'watchlist1')).toEqual(was);
});

// Catches: the window is low and another panel is closed meanwhile. Nothing fits, and as its window closes the order panel is on no desk any more.
test('a panel no room is left for comes back behind a tab and is never dropped', () => {
  const s = page();
  s.leave('ticket1');
  s.measure(1100, 150);
  s.close(['exposure1'], 'Exposure');
  expect(has(crash(), 'ticket1')).toBe(true);
  s.home('ticket1');
  expect(has(s, 'ticket1')).toBe(true);
});

test('what is changed inside its own window survives the crash too', () => {
  const s = page();
  s.link('chart2', 0, 'ETH');
  s.leave('chart2');
  s.set1('@chart2', { chosen: { ...(s.read().away['chart2']!.chosen as object), step: '1m' } }, 'Setting');
  s.market('@chart2', 'XRP');
  const back = crash();
  expect(chosen(back, 'chart2')?.step).toBe('1m');
  expect(back.read().desk.boxes['chart2']?.market).toBe('XRP');
});

// Catches: Undo wrote the stale chart over its edits (#20943). A crash while it was still away already worked.
test.each(['close', 'undo'])('%s returns one chart to its place with the choices made in its window', (how) => {
  const s = page();
  s.link('chart2', 0, 'ETH');
  const before = tree(s);
  expect(s.leave('chart2')).toBe(true);
  s.set1('@chart2', { chosen: { ...(s.read().away['chart2']!.chosen as object), step: '1m' } }, 'Setting');
  s.market('@chart2', 'XRP');
  const check = (desk: Store) => {
    expect(tree(desk)).toEqual(before);
    expect(desk.read().desk.boxes['chart2']).toMatchObject({ market: 'XRP', chosen: { step: '1m' } });
  };
  check(crash());
  if (how === 'undo') {
    expect(s.read().undo).toBe('Own window');
    s.undo();
    check(s);
    check(crash());
  }
  s.home('chart2');
  expect(s.read().away['chart2']).toBeUndefined();
  check(s);
  check(crash());
});

// Catches (#21062): the chart that stayed took the market of the one that went out, and the two had traded places once its window closed.
const pair = (s: Store) => ['chart2', 'chart3'].map((id) => s.read().desk.boxes[id]?.market);
test.each([
  ['chart2', 'close', false],
  ['chart3', 'close', false],
  ['chart2', 'undo', false],
  ['chart3', 'undo', false],
  ['chart2', 'close', true],
  ['chart3', 'close', true],
  ['chart2', 'undo', true],
  ['chart3', 'undo', true],
] as const)('%s goes out and comes home by %s, and both small charts show what they showed (borrowed account: %s)', (id, how, lent) => {
  const s = page(scope('ann'), 'open');
  if (lent) s.face('BTC', true);
  const before = pair(s),
    stays = id === 'chart2' ? 1 : 0;
  expect(before).toEqual(['ETH', 'SOL']);
  s.leave(id);
  expect(pair(s)[stays]).toBe(before[stays]);
  expect(s.read().away[id]?.market).toBe(before[1 - stays]);
  if (!lent) {
    const back = crash();
    back.open('open');
    expect(pair(back)).toEqual(before);
  }
  if (how === 'undo') s.undo();
  s.home(id);
  expect(s.read().away[id]).toBeUndefined();
  expect(pair(s)).toEqual(before);
});

// Catches (#21134): the chart in its own window came home to the market of the one that was closed meanwhile.
test('a small chart that is out while the other one is closed comes home with its market, also after a crash', () => {
  const s = page(scope('ann'), 'open');
  s.leave('chart3');
  s.close(['chart2'], 'Chart');
  const back = crash();
  back.open('open');
  expect(pair(back)).toEqual([undefined, 'SOL']);
  s.home('chart3');
  expect(pair(s)).toEqual([undefined, 'SOL']);
});

test('another market in front while a small chart is out changes only the chart that showed it', () => {
  const s = page(scope('ann'), 'open');
  s.leave('chart2');
  s.face('SOL');
  expect(pair(s)).toEqual([undefined, 'BTC']);
  s.home('chart2');
  expect(pair(s)).toEqual(['ETH', 'BTC']);
});

// Catches: Redo of a neighbouring edit replayed the gap left by a window that Undo already closed.
test('redo of a layout edit while the chart was away keeps the returned chart', () => {
  const s = page();
  s.link('chart2', 0, 'ETH');
  s.leave('chart2');
  s.market('@chart2', 'XRP');
  s.close(['book1'], 'Order book');
  s.undo();
  expect(has(s, 'book1')).toBe(true);
  expect(has(s, 'chart2')).toBe(false);
  s.undo();
  s.home('chart2');
  expect(s.read().redo).toBe('Order book closed');
  s.redo();
  for (const back of [s, crash()]) {
    expect(has(back, 'book1')).toBe(false);
    expect(back.read().desk.boxes['chart2']?.market).toBe('XRP');
  }
});

test('a panel somebody closed for good stays closed, whatever is out beside it', () => {
  const s = page();
  s.close(['exposure1'], 'Exposure');
  s.leave('watchlist1');
  expect(has(crash(), 'exposure1')).toBe(false);
  s.home('watchlist1');
  s.close(['watchlist1'], 'Watchlist');
  expect(has(crash(), 'watchlist1')).toBe(false);
});

test('two panels out come back together, and the first one home leaves the other out', () => {
  const s = page(),
    before = tree(s);
  s.leave('watchlist1');
  s.leave('book1');
  expect(tree(crash())).toEqual(before);
  s.home('watchlist1');
  expect([has(s, 'watchlist1'), has(s, 'book1')]).toEqual([true, false]);
  expect(tree(crash())).toEqual(before);
  s.home('book1');
  expect(tree(s)).toEqual(before);
});

test('another tab sees the desk whole, and what each does is kept', () => {
  const a = page();
  a.leave('watchlist1');
  const b = page();
  expect(has(b, 'watchlist1')).toBe(true);
  b.close(['exposure1'], 'Exposure');
  a.set1('chart1', { chosen: { ...chosen(a, 'chart1'), step: '15m' } }, 'Setting');
  expect(has(a, 'watchlist1')).toBe(false);
  const back = crash();
  expect(has(back, 'watchlist1')).toBe(true);
  expect(has(back, 'exposure1')).toBe(false);
  expect(chosen(back, 'chart1')?.step).toBe('15m');
});

test('a panel closed for good in another tab does not come back because it is out here', () => {
  const [a, b] = [page(), page()];
  a.leave('watchlist1');
  b.close(['watchlist1'], 'Watchlist');
  a.set1('chart1', { chosen: { ...chosen(a, 'chart1'), step: '15m' } }, 'Setting');
  a.open('scan');
  a.open('pro');
  a.home('watchlist1');
  expect(has(crash(), 'watchlist1')).toBe(false);
});

test('a layout saved in another tab stays, and the panel stays out here', () => {
  const [a, b] = [page(), page()];
  a.leave('watchlist1');
  b.close(['exposure1'], 'Exposure');
  a.open('scan');
  b.count(1, () => ({ kind: 'chart', link: 0, market: null, chosen: undefined }));
  a.open('execution');
  a.open('pro');
  expect(has(a, 'watchlist1')).toBe(false);
  a.home('watchlist1');
  expect(has(a, 'watchlist1')).toBe(true);
  expect(has(crash(), 'exposure1')).toBe(false);
});

test('a second window of this page shows the panel in its place and never throws it away', () => {
  const s = page();
  s.leave('watchlist1');
  const room = s.room('pro');
  expect(has(room, 'watchlist1')).toBe(true);
  room.close(['exposure1'], 'Exposure');
  expect(has(s, 'watchlist1')).toBe(false);
  const back = crash();
  expect([has(back, 'watchlist1'), has(back, 'exposure1')]).toEqual([true, false]);
});

test('undo right after it went out brings it back, and redo takes nothing from what is kept', () => {
  const s = page(),
    before = tree(s);
  s.leave('watchlist1');
  s.undo();
  expect(has(s, 'watchlist1')).toBe(true);
  s.home('watchlist1');
  expect(tree(crash())).toEqual(before);
});

// Catches: Bob signs in while Ann's panel is out, and her chart is written into his desk.
test('somebody else who signs in never gets the panel of the person before', () => {
  const who = scope('ann'),
    s = page(who);
  s.link('chart2', 0, 'ETH');
  s.leave('chart2');
  s.market('@chart2', 'XRP');
  who.set('bob');
  s.open('scan');
  s.open('pro');
  s.home('chart2');
  s.close(['exposure1'], 'Exposure');
  expect(localStorage.getItem('intafaced.next.bob.desk:boxes')).not.toContain('XRP"');
  expect(crash().read().desk.boxes['chart2']?.market).toBe('XRP');
});

test.each(['close', 'undo'])('a market picked on a borrowed account stays off the own desk after %s', (how) => {
  const s = page();
  s.link('chart2', 0, 'ETH');
  s.face('BTC', true);
  s.leave('chart2');
  s.market('@chart2', 'DOGE');
  expect(onDisk()).not.toContain('DOGE');
  if (how === 'undo') s.undo();
  s.home('chart2');
  expect(s.read().desk.boxes['chart2']!.market).toBe('DOGE');
  expect(onDisk()).not.toContain('DOGE');
  s.face('BTC', false);
  expect(s.read().desk.boxes['chart2']!.market).toBe('ETH');
});

// The part that knows its place comes after the desk stands. A desk without the panel is never written, not even until then.
test('a panel that goes out in the first moment is kept in its place as well', async () => {
  vi.resetModules();
  const early = await import('./store.ts'),
    s = new early.Store(kinds, keeper(scope('ann'))<unknown>('desk:boxes', null), undefined, () => ['BTC'], undefined, 'pro', {
      w: 1704,
      h: 890,
    });
  s.face('BTC');
  stops.push(s.listen());
  const before = s.read().desk.tree;
  s.leave('watchlist1');
  expect(onDisk()).toBeNull();
  await early.withTabs();
  await vi.waitFor(() => expect(onDisk()).not.toBeNull());
  expect(tree(crash())).toEqual(before);
  expect(s.read().desk.boxes['watchlist1']).toBeUndefined();
});
