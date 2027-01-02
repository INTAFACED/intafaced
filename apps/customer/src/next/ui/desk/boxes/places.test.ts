import { expect, test } from 'vitest';
import { kinds } from './desks.ts';
import { groupOf, stand } from './layout.ts';
import { makesRoom, numbersAt, places } from './places.ts';
import { Store } from './store.ts';

const screens = [
  ['laptop', 2242, 1222, 'open', 6],
  ['laptop', 1702, 918, 'trading', 6],
  ['widest', 6087, 1652, 'pro', 9],
] as const;
// Catches: a panel that lands elsewhere than its outline said, and a look at the places that already changes the desk.
test.each(screens)(
  'on the %s (%i × %i, %s) every outlined place is the one a panel takes, and looking changes nothing',
  (_, w, h, on, most) => {
    const fresh = (): Store => new Store(kinds, null, undefined, () => [], undefined, on, { w, h });
    for (const kind of kinds.keys()) {
      const store = fresh(),
        { desk } = store.read(),
        all = places(desk, kind, store.rect, kinds, [], most);
      expect([kind, all.length > 0, all.length <= most]).toEqual([kind, true, true]);
      expect(store.read().desk).toBe(desk);
      expect(store.read().undo).toBeNull();
      for (const [i, p] of all.entries()) {
        const there = fresh(),
          was = JSON.stringify(there.read().desk),
          id = there.add(kind, {}, p.spot)!,
          now = stand(there.read().desk.tree, there.rect, there.know);
        expect([kind, i, now.groups.get(groupOf(there.read().desk.tree, id)!.g)]).toEqual([kind, i, p.rect]);
        for (const { id: other, rect } of makesRoom(desk, p, kind, store.rect, kinds, []))
          expect(now.groups.get(groupOf(there.read().desk.tree, other)!.g)).toEqual(rect);
        there.undo();
        expect(JSON.stringify(there.read().desk)).toBe(was);
      }
      // Without a choice it goes to the first of them, as Search and the keys put it.
      const alone = fresh();
      alone.add(kind);
      expect(JSON.stringify(alone.read().desk.tree)).toBe(JSON.stringify(all[0]!.tree));
    }
  },
);

// Catches: a number that is offered and lies behind the picker, or on another one, whichever place is shown.
test.each([
  ['small laptop', 1432, 838, 'execution', 6],
  ['small laptop', 1432, 838, 'open', 6],
  ['widest', 5112, 1380, 'execution', 9],
  ...screens,
] as const)('on the %s (%i × %i, %s) every number can be seen beside the open picker', (_, w, h, on, most) => {
  const { desk } = new Store(kinds, null, undefined, () => [], undefined, on, { w, h }).read();
  for (const kind of kinds.keys()) {
    const all = places(desk, kind, { x: 0, y: 0, w, h }, kinds, [], most);
    for (const width of [700, 1010])
      for (const x of [4, w / 2 - width / 2, w - width - 4]) {
        const cover = { x, y: -4, w: width, h: 190 };
        for (const at of all.keys()) {
          const numbers = numbersAt(all, at, cover, { w, h });
          const hidden = numbers.filter(
            (p, i) =>
              (p.x + 11 > cover.x && p.x - 11 < cover.x + cover.w && p.y + 11 > cover.y && p.y - 11 < cover.y + cover.h) ||
              p.x < 11 ||
              p.y < 11 ||
              p.x > w - 11 ||
              p.y > h - 11 ||
              numbers.some((o, j) => j !== i && Math.abs(o.x - p.x) < 22 && Math.abs(o.y - p.y) < 22),
          );
          expect([kind, x, at, hidden]).toEqual([kind, x, at, []]);
        }
      }
  }
});
