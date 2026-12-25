// @vitest-environment happy-dom
/** Desktop sibling pre-mount must never run on idle Home or under the Door, and must clear synchronously on scope bump. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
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

  // Catches: pre-mounting sibling desktop rooms on idle Home (which would violate zero incremental idle-Home traffic/scripts).
  it('mounts zero sibling rooms on idle Home, pre-mounts siblings once another room opens, and drops them synchronously on scope bump', async () => {
    const plug = makePlug('person');
    await act(async () => root.render(<Glass plug={plug} at={{ room: 'home' }} scope={0} />));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
    });
    expect(roomsInDom(host)).toEqual(['home']);
    expect(imported).toEqual({ markets: 0, money: 0, activity: 0, account: 0 });

    // Click Markets tab -> leaves Home -> after 80 ms sibling Money/Activity/Account pre-mount in hidden <Activity>.
    const marketsTab = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Markets'))!;
    await act(async () => marketsTab.click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(roomsInDom(host)).toEqual(['account', 'activity', 'home', 'markets', 'money']);

    // Scope bump (sign-out / account switch) synchronously drops all hidden pre-mounted rooms, keeping only the active room.
    await act(async () => root.render(<Glass plug={plug} at={{ room: 'markets' }} scope={1} />));
    expect(roomsInDom(host)).toEqual(['markets']);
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
});
