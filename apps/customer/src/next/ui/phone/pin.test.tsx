// @vitest-environment happy-dom
/** The small total at the top of the phone never stands for all of it while a place couldn't be read. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Change, Holding, Known, Live, Plug, Who } from '../../plug.ts';
import type { Gap } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Pin } from './pin.tsx';

vi.mock('./dock.tsx', () => ({ ROOMS: [['home', 'Home']] }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T): Live<T> => still({ is: 'known', value, at: 1 } satisfies Known<T>);
let box: HTMLDivElement, root: Root;
beforeEach(() => {
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

function pinned(gaps: readonly Gap[]): string {
  const day = known(
    partial<Change>({
      from: '14000',
      to: '14108.23',
      deposits: '0',
      withdrawals: '0',
      trading: '108.23',
      coins: '0',
      funding: '0',
      fees: '0',
    }),
  );
  const plug = partial<Plug>({
    who: known(partial<Who>({ as: 'person' })),
    account: known(partial<Account>({ everything: '14108.23', inTrading: '14108.23' })),
    holdings: known<readonly Holding[]>([]),
    change: () => day,
    money: partial<NonNullable<Plug['money']>>({ gaps: known(gaps) }),
  });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Pin room="home" up={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  return box.querySelector('.pin')!.textContent!;
}

// Catches: "$14,108" pinned as all they have while the page under it says that three places couldn't be read (#19553).
test('a total with a place left out of it is not pinned as all of it, nor what it made', () => {
  expect(pinned([partial<Gap>({ id: 'wallet-Base', words: 'Your wallet on Base couldn’t be read' })])).toBe('–');
});

test('with every place read the total stands there, also beside a gap that leaves no place out', () => {
  const all = pinned([]);
  expect(all).toMatch(/^\$14,108.*%$/);
  expect(pinned([partial<Gap>({ id: 'vaults', words: 'Whether you have money in a vault couldn’t be read' })])).toBe(all);
});
