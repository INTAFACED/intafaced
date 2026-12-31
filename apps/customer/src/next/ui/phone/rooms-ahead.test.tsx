// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import Phone from './index.tsx';

vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
const probe = vi.hoisted(() => (name: string) => () => <div data-probe={name} />);
vi.mock('./room-markets.tsx', () => ({ MarketsRoom: probe('markets') }));
vi.mock('./room-money.tsx', () => ({ MoneyRoom: probe('money') }));
vi.mock('./room-activity.tsx', () => ({ ActivityRoom: probe('activity') }));
vi.mock('./home.tsx', () => ({ PhoneHome: probe('home') }));
vi.mock('./sheet.tsx', () => ({ SheetIs: () => null }));
vi.mock('./pool.tsx', () => ({ Pool: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./pin.tsx', () => ({ Pin: () => null }));
vi.mock('./dock.tsx', () => ({
  Dock: ({ visit }: { visit: (room: 'markets') => void }) => <button onClick={() => visit('markets')}>Markets</button>,
}));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {} };
    open() {}
    close() {}
  },
}));

const partial = <T,>(some: Partial<T>): T => some as T;
let box: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  history.replaceState(null, '', '/home');
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const rested = async (ms: number) => {
  // A room's files come outside of the clock, so each step of it gets a turn.
  for (let at = 0; at < ms; at += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};
const rooms = (shown = false) =>
  [...box.querySelectorAll<HTMLElement>('[data-probe]')]
    .filter((el) => !shown || el.style.display !== 'none')
    .map((el) => el.dataset['probe'])
    .sort();
const open = (as: 'person' | 'visitor') =>
  act(async () => {
    const who = still({ is: 'known', value: { as, name: null, blocked: null }, at: 0 } as const);
    root.render(<Phone plug={partial<Plug>({ mode: 'test', who, markets: NOT_YET, holdings: NOT_YET, account: NOT_YET })} />);
  });

// Catches: on the phone the first press on a room waited for that room's files and then for all of it to be drawn, one to two seconds.
it('builds the rooms hidden behind a Home that rests, and the press shows the one that stands there', async () => {
  await open('person');
  await rested(1_000);
  expect(rooms()).toEqual(['home']);
  await rested(4_000);
  expect(rooms()).toEqual(['activity', 'home', 'markets', 'money']);
  expect(rooms(true)).toEqual(['home']);
  const markets = box.querySelector('[data-probe="markets"]');
  await act(async () => box.querySelector('button')!.click());
  expect(rooms(true)).toEqual(['markets']);
  expect(box.querySelector('[data-probe="markets"]')).toBe(markets);
});

// Catches: a room of somebody's own built for whoever finds the door before it.
it('builds only Markets for a visitor', async () => {
  await open('visitor');
  await rested(5_000);
  expect(rooms()).toEqual(['home', 'markets']);
});
