// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import { Doors } from './doors.tsx';
import { HouseIs } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};

// Catches: a room that nobody finds who doesn't know its name, and a door to one that doesn't run.
it('leads to the rooms that run, and to no other', () => {
  const leave = vi.fn(),
    at = document.createElement('div'),
    root = createRoot(at),
    show = (rooms: readonly string[]): (string | null)[] => {
      const plug = partial<Plug>({
        who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
        nextDoor: live(rooms.map((name) => ({ name }))) as NonNullable<Plug['nextDoor']>,
        lab: partial<NonNullable<Plug['lab']>>({}),
        follow: partial<NonNullable<Plug['follow']>>({}),
      });
      const house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave });
      act(() =>
        root.render(
          <HouseIs.Provider value={house}>
            <Doors open={() => undefined} />
          </HouseIs.Provider>,
        ),
      );
      return [...at.querySelectorAll('button')].map((one) => one.textContent);
    };
  expect(show(['lab'])).toEqual(['Test an idea']);
  expect(show([])).toEqual([]);
  expect(show(['lab', 'follow'])).toEqual(['Test an idea', 'Follow a trader']);
  act(() => at.querySelectorAll('button')[1]!.click());
  expect(leave.mock.calls).toEqual([[{ room: 'follow' }]]);
  act(() => root.unmount());
});
