// @vitest-environment happy-dom
/** What a looked-at account did before, on the phone. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Plug, Position } from '../../plug.ts';
import type { Before, CopyPart, Found } from '../../plug/copy.ts';
import type { ReplayHeld, ReplayPart, ReplayPosition } from '../../plug/replay.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { FirstHome } from '../first/book.tsx';
import type { First } from '../first/entry.ts';
import { ItsPast, toItsPast } from './its-past.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T,
  known = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 }),
  held = (symbol: string, side: 'long' | 'short', size: string) => ({
    of: partial<ReplayPosition>({ symbol, side, size }),
    made: null,
  });
let box: HTMLElement, root: Root;
beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly seen: (all: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.seen([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
  box = document.body.appendChild(document.createElement('div'));
  box.className = 'ph';
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});
function draw(before: Before): string {
  const now = partial<Plug>({
      quotes: known({}),
      markets: known([]),
      who: still({ is: 'loading' }),
      whatIf: () => ({ change: '0', equity: null, openProfit: '0', free: null, positions: [] }),
      positions: known([
        partial<Position>({
          market: 'BTC-PERP',
          side: 'long',
          size: '0.5',
          mark: '50000',
          value: '25000',
          profit: '0',
          stop: null,
          liquidation: null,
          guardsRead: 'known',
        }),
        partial<Position>({
          market: 'ETH-PERP',
          side: 'short',
          size: '2',
          mark: '1500',
          value: '3000',
          profit: '0',
          stop: null,
          liquidation: null,
          guardsRead: 'known',
        }),
      ]),
      holdings: known([]),
      orders: known([]),
      account: known(partial<Account>({ everything: '10000' })),
    }),
    copy = partial<CopyPart>({
      view: () => now,
      desk: () => partial<Plug>({ borrowed: partial<NonNullable<Plug['borrowed']>>({ before: known(before) }) }),
    }),
    ten = partial<ReplayHeld>({
      startMs: Date.UTC(2026, 11, 26, 3, 48),
      each: [held('BTC-PERP', 'long', '1.5'), held('ETH-PERP', 'long', '5'), held('SOL-PERP', 'long', '7')],
    }),
    replay = partial<ReplayPart>({ ahead: () => Object.assign(known(ten.startMs), { held: known(ten) }) }),
    // One that the app lent: nobody is told whose it is.
    found = partial<Found>({
      address: null,
      book: 'a',
      at: 1,
      dollars: '0',
      history: null,
      others: [],
      trades: [],
      orders: [],
      coins: [],
      left: [],
      turned: [],
    }),
    first = partial<First>({
      active: true,
      visitor: true,
      copied: false,
      waits: false,
      now: { at: 'read', found, asks: null, refused: null, made: null, visiting: true },
      copy,
    });
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ ...now, copy, replay }) })}>
        <FirstHome first={first}>
          <ItsPast />
        </FirstHome>
      </HouseIs.Provider>,
    ),
  );
  return (box.textContent ?? '').replace(/\s+/g, ' ');
}
const DAY = 86_400_000,
  FROM = Date.UTC(2026, 11, 20);

// Catches: a trader who looked at somebody's account and pressed Activity for its trades met the sign-in and left, 27 Dec 2026.
it('says what the account closed with its exact sum, and only the day of an account that the app lent', () => {
  expect(toItsPast()).toBe(false);
  const said = draw({
    from: FROM,
    fills: null,
    closed: ['-10.10', '20.20', '-30.30', '1', '2', '3.05'].map((result, i) => ({
      id: `${i}`,
      market: 'BTC-PERP',
      side: 'long',
      result,
      at: FROM + (6 - i) * DAY,
    })),
  });
  expect(said).toContain('Closed trades−$14.15');
  expect(said).toMatch(/6 since .*20.*, after fees and before funding\./);
  expect(box.querySelectorAll('.ln-row')).toHaveLength(5);
  expect(said).not.toMatch(/\d\d:\d\d/);
  act(() => box.querySelector<HTMLElement>('.its-all')!.click());
  expect(box.querySelectorAll('.ln-row')).toHaveLength(6);
  expect(toItsPast()).toBe(true);
});

it('says what became of its trades where it closed none', () => {
  const said = draw({ from: FROM, fills: null, closed: [] });
  expect(said).toContain('No trade closed since');
  // What turned around first, then what is gone, then what only became smaller.
  expect([...box.querySelectorAll('.ln-row')].map((row) => row.querySelector('.lb')?.textContent)).toEqual([
    '2 short nowTurned around',
    'None now',
    '0.5 now−66.67%',
  ]);
});
