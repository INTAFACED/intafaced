// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Known, Plug } from '../../../plug.ts';
import type { MoreRoom } from '../../../plug/more.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { useHasCard } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(one: Partial<T>): T => one as T;
const CARD: MoreRoom = { name: 'card', title: 'Card', called: [], also: '', tells: 'Pay anywhere.', sign: 'card', under: 'pay' };
function hasCard(rooms: Known<readonly MoreRoom[]>): boolean {
  const root = createRoot(document.createElement('div')),
    plug = partial<Plug>({ more: partial<NonNullable<Plug['more']>>({ rooms: still(rooms) }) });
  let has = false;
  const Reads = (): null => ((has = useHasCard()), null);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>
        <Reads />
      </HouseIs.Provider>,
    ),
  );
  act(() => root.unmount());
  return has;
}

// Catches: a card in the best place of Pay that nobody can get, and a card of theirs that goes away because the list can't be read.
it('leaves the card out of Pay only where it is known that there is none for them', () => {
  expect(hasCard({ is: 'known', value: [{ ...CARD, closed: true }], at: 1 })).toBe(false);
  expect(hasCard({ is: 'known', value: [CARD], at: 1 })).toBe(true);
  expect(hasCard({ is: 'unknown', why: 'No answer.' })).toBe(true);
});
