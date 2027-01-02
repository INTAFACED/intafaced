import { expect, test } from 'vitest';
import { kinds } from './desks.ts';
import { groupOf, stand } from './layout.ts';
import { makesRoom, places } from './places.ts';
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
