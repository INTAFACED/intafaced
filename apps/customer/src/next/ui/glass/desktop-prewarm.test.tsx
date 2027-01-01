// @vitest-environment happy-dom
/** The rooms beside the one that stands are built ahead, hidden and one after the other, and leave in the same commit as the account they belong to. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import { manual } from '../../base/manual.ts';
import type { Plug } from '../../plug.ts';
import Glass from './index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const imported = vi.hoisted(() => ({ markets: 0, money: 0, activity: 0, account: 0 }));

vi.mock('./markets.tsx', () => {
  imported.markets += 1;
  return { MarketsRoom: () => <div data-room-probe="markets" /> };
});
vi.mock('./money.tsx', () => {
  imported.money += 1;
  return { MoneyRoom: () => <div data-room-probe="money" /> };
});
vi.mock('./activity.tsx', () => {
  imported.activity += 1;
  return { ActivityRoom: () => <div data-room-probe="activity" /> };
});
vi.mock('../you/room.tsx', () => {
  imported.account += 1;
  return { AccountRoom: () => <div data-room-probe="account" /> };
});
vi.mock('./home.tsx', () => ({ GlassHome: () => <div data-room-probe="home" /> }));
vi.mock('./pool.tsx', () => ({
  Pool: ({ children }: { children: React.ReactNode }) => <div className="pool-stub">{children}</div>,
  Pane: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./palette.tsx', () => ({
  Palette: () => null,
  useCommand: () => ({
    c: { close() {}, watch: () => () => {}, read: () => ({ open: false, text: '', items: [], pick: 0 }) },
    lead: () => {},
  }),
}));
vi.mock('./door.tsx', () => ({ Door: () => null }));
vi.mock('./me.tsx', () => ({ Me: () => null }));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {}, now() {} };
    open() {}
    close() {}
  },
}));

const partial = <T,>(some: Partial<T>): T => some as T;

const makePlug = (as: 'person' | 'visitor'): Plug =>
  partial<Plug>({
    mode: 'test',
    who: still({ is: 'known', value: { as, name: as === 'person' ? 'Ada' : null, blocked: null }, at: 0 }),
    quotes: NOT_YET,
    holdings: NOT_YET,
    markets: NOT_YET,
    positions: NOT_YET,
    account: NOT_YET,
    orders: NOT_YET,
    holds: NOT_YET,
    person: as === 'person' ? ({} as Plug['person']) : undefined,
  });

const roomsInDom = (host: HTMLElement): string[] =>
  [...host.querySelectorAll<HTMLElement>('[data-room-probe]')].map((el) => el.dataset['roomProbe']!).sort();

describe('Desktop sibling room pre-mount', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    history.replaceState(null, '', '/home');
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  const rested = async (ms: number): Promise<void> => {
    // A room's files come outside of the clock, so each step of it gets a turn.
    for (let at = 0; at < ms; at += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  };
  // Catches: the first press on Markets, Money or Activity waited one to three seconds for the files of that room and for all of it to be drawn.
  it('builds the rooms hidden behind a Home that rests, and drops them synchronously on scope bump', async () => {
    const plug = makePlug('person');
    await act(async () => root.render(<Glass plug={plug} at={{ room: 'home' }} scope={0} />));
    await rested(1_000);
    // What Home itself has to read and draw goes first.
    expect(roomsInDom(host)).toEqual(['home']);
    expect(imported).toEqual({ markets: 0, money: 0, activity: 0, account: 0 });
    await rested(4_000);
    expect(roomsInDom(host)).toEqual(['account', 'activity', 'home', 'markets', 'money']);
    const shown = (): string[] =>
      [...host.querySelectorAll<HTMLElement>('[data-room-probe]')]
        .filter((el) => el.style.display !== 'none')
        .map((el) => el.dataset['roomProbe']!);
    expect(shown()).toEqual(['home']);

    // The press shows the one that stands there already.
    const markets = host.querySelector('[data-room-probe="markets"]');
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Markets'))!.click());
    // The plate under the word goes first, and the room comes right after the picture that shows it.
    await rested(100);
    expect(shown()).toEqual(['markets']);
    expect(host.querySelector('[data-room-probe="markets"]')).toBe(markets);

    // Scope bump (sign-out / account switch) synchronously drops all hidden pre-mounted rooms, keeping only the active room.
    await act(async () => root.render(<Glass plug={plug} at={{ room: 'markets' }} scope={1} />));
    expect(roomsInDom(host)).toEqual(['markets']);
  });

  // Catches: work for a room nobody waits for, in the middle of what somebody does.
  it('builds nothing while the hand moves', async () => {
    await act(async () => root.render(<Glass plug={makePlug('person')} at={{ room: 'home' }} scope={0} />));
    await rested(1_300);
    for (let at = 0; at < 2_000; at += 100) {
      window.dispatchEvent(new Event('pointermove'));
      await rested(100);
    }
    expect(roomsInDom(host)).toEqual(['home']);
  });

  // Catches: rooms of somebody's own built for whoever finds the door before them, and more than Home itself over a line that somebody pays by the piece.
  it.each([
    ['a visitor', {}, ['home', 'markets']],
    ['a line that saves data', { saveData: true }, ['home']],
    ['a thin line', { effectiveType: '3g' }, ['home']],
  ] as const)('for %s it builds only what can be opened and paid for', async (_who, connection, rooms) => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { connection }));
    await act(async () => root.render(<Glass plug={makePlug('visitor')} at={{ room: 'home' }} scope={0} />));
    await rested(5_000);
    vi.unstubAllGlobals();
    expect(roomsInDom(host)).toEqual(rooms);
  });

  // Catches: pre-mounting Activity/Markets/Money in hidden DOM while on Account/recovery pages (#18765).
  it('never pre-mounts sibling rooms when opening Account directly', async () => {
    const plug = makePlug('person');
    history.replaceState(null, '', '/uc/account');
    await act(async () => root.render(<Glass plug={plug} at={{ room: 'account' }} scope={0} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(roomsInDom(host)).toEqual(['account']);
  });

  // Catches: every place at the exchange taken, and "See who may act for you" in an order on Home that changes the address bar and nothing else.
  it('is led to who may act for them by a button of the order', async () => {
    await act(async () => root.render(<Glass plug={makePlug('person')} at={{ room: 'home' }} scope={0} />));
    await act(async () => manual.way()!({ room: 'account', part: 'keys' }));
    expect(JSON.stringify(history.state)).toContain('"act":{"do":"keys"}');
  });
});
