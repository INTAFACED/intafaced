// @vitest-environment happy-dom
/** Leaving an account that somebody signed in only looks at. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Known, Plug } from '../../plug.ts';
import type { CopyNow, CopyPart, Found } from '../../plug/copy.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { pageNow } from '../../base/first-look.ts';
import { useFirst, type First } from './entry.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const NONE: CopyNow = { at: 'none' };

// Catches: "Leave" that ends on Home or on the starting screen, when they were in Markets or on the desk of another market.
it.each([
  ['/trade', 'open', { k: 'markets' }],
  ['/coin/BTC', 'open', { k: 'coin', id: 'BTC' }],
  ['/uc/account', 'open', { k: 'account' }],
  ['/trade/futures?symbol=ETH-PERP', 'leave', { room: 'desk', market: 'ETH-PERP' }],
  ['/home', null, null],
] as const)('leads back to %s, and Home is their own again', async (back, way, to) => {
  const looks = { at: 'read', found: partial<Found>({ address: null, at: 1, trades: [] }), asks: null, refused: null, made: null } as const;
  const now = cell<CopyNow>(known<CopyNow>({ ...looks, visiting: true, looks: { back } }));
  const clear = vi.fn<CopyPart['clear']>(async () => (now.set(known(NONE)), NONE));
  const rows = <T,>(value: T) => ({ read: () => still, watch: () => () => undefined, value }) as never;
  const still = known([]);
  const plug = partial<Plug>({
    mode: 'practice',
    who: cell(known({ as: 'person', name: 'A', blocked: null } as never)),
    copy: partial<CopyPart>({ now, clear }),
    markets: rows([]),
    positions: rows([]),
    orders: rows([]),
    holdings: rows([]),
    fills: rows([]),
    account: cell<never>({ is: 'loading' }),
  });
  const house = partial<House>({ plug, open: vi.fn(), leave: vi.fn() });
  let first!: First;
  const Home = () => ((first = useFirst()), null);
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={house}>
        <Home />
      </HouseIs.Provider>,
    ),
  );
  expect(first.active).toBe(true);
  await act(async () => first.leave());
  expect(clear).toHaveBeenCalledOnce();
  expect(first).toMatchObject({ active: false, visible: false });
  if (way === 'open') expect(house.open).toHaveBeenCalledExactlyOnceWith('home', 0, '', to);
  else expect(house.open).not.toHaveBeenCalled();
  if (way === 'leave') expect(house.leave).toHaveBeenCalledExactlyOnceWith(to);
  else expect(house.leave).not.toHaveBeenCalled();
  act(() => root.unmount());
});

// Catches: the account somebody pasted before they signed in, closed on the page but still what every other room reads, so their own copy never comes
// back; or a close that clears it before they were asked (#19770).
it('closing what they pasted before they signed in is a no only once they are asked', async () => {
  const seen = {
    at: 'read',
    found: partial<Found>({ address: '0x1', at: 1, trades: [] }),
    refused: null,
    made: null,
    visiting: true,
  } as const;
  const now = cell<CopyNow>(known<CopyNow>({ ...seen, asks: null }));
  const clear = vi.fn<CopyPart['clear']>(async () => (now.set(known(NONE)), NONE));
  const rows = cell<never>({ is: 'loading' });
  const plug = partial<Plug>({
    mode: 'practice',
    who: cell(known({ as: 'person', name: 'A', blocked: null } as never)),
    copy: partial<CopyPart>({ now, clear }),
    markets: rows,
    positions: rows,
    orders: rows,
    holdings: rows,
    fills: rows,
    account: rows,
  });
  let first!: First;
  const Home = () => ((first = useFirst()), null);
  const root = createRoot(document.createElement('div'));
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Home />
      </HouseIs.Provider>,
    ),
  );
  expect(first.active).toBe(true);
  await act(async () => first.leave());
  expect(first.active).toBe(false);
  expect(clear).not.toHaveBeenCalled();
  await act(async () => now.set(known<CopyNow>({ ...seen, asks: 'Which one?' })));
  expect(clear).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

// Catches: "Leave" that opens the account menu again, because that is where they had pressed for the account.
it.each([
  ['/uc/account', '/home'],
  ['/uc/safe', '/home'],
  ['/trade/futures?symbol=ETH-PERP', '/trade/futures?symbol=ETH-PERP'],
])('from %s the way back is %s', (now, back) => {
  history.replaceState(null, '', now);
  expect(pageNow()).toBe(back);
});
