// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { deskAt, kinds, read, READY, TOLD, WORKSPACES } from '../ui/desk/boxes/desks.ts';
import { groups } from '../ui/desk/boxes/layout.ts';
import { FIRST_DESK, layDesk } from './around-desk.ts';

const KEY = 'intafaced.next.visitor.desk:boxes';
afterEach(() => localStorage.clear());

// Catches: a desk at the end of the way around that the desk itself throws away or folds, or one that begins with "No account open".
it.each([
  [1280, 720, 0.84, 2],
  [1440, 900, 0.76, 2],
  [1710, 980, 0.76, 2],
  [5120, 1440, 0.84, 4],
])('stands whole at %i × %i drawn at %d, with %i charts in sight', (w, h, size, charts) => {
  layDesk();
  const { desks, hurt } = read(JSON.parse(localStorage.getItem(KEY)!), kinds),
    mine = desks.all.find((one) => one.id === desks.on)!,
    desk = deskAt(mine, w / size - 8, h / size - 62, kinds),
    front = groups(desk.tree).map((g) => desk.boxes[g.on]!.kind);
  expect(hurt).toBeNull();
  expect(mine.name).toBe('Morning');
  expect(front.filter((kind) => kind === 'chart')).toHaveLength(charts);
  for (const kind of ['strip', 'book', 'ticket', 'positions']) expect(front).toContain(kind);
  expect(front).not.toContain('account');
  // The ready ones are all there beside it.
  expect(desks.all.map((one) => one.name)).toEqual([
    ...READY.map((one) => TOLD[one].name),
    'Morning',
    ...WORKSPACES.map((one) => TOLD[one].name),
  ]);
});

it('never takes the place of a desk that is kept already', () => {
  localStorage.setItem(KEY, '{"theirs":true}');
  layDesk();
  expect(localStorage.getItem(KEY)).toBe('{"theirs":true}');
  expect(FIRST_DESK.all).toHaveLength(9);
});
