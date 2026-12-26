import { expect, test } from 'vitest';
import type { Known } from '../../../plug.ts';
import { first, type Kinds, READY } from './desks.ts';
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
