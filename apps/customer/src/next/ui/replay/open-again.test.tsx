// @vitest-environment happy-dom
/** Guards that a replay which broke and is opened again is still the replay of the trade somebody asked for, on the computer and on the phone. */
import { act, useEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { NOT_YET, still } from '../../base/known.ts';
import { askedReplay, askReplay, endReplay } from '../../base/replay-of.ts';
import type { Plug } from '../../plug.ts';
import type { ReplayTrade } from '../../plug/replay.ts';
import Glass from '../glass/index.tsx';
import Phone from '../phone/index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desk = vi.hoisted(() => ({ missing: true }));
// The room itself is guarded beside its own files. Here it says what it was given, and breaks as it does when the desk's file didn't come.
vi.mock('./index', () => ({
  ReplayRoom: ({ trade, back, toTrades }: { trade: ReplayTrade | null; back(): void; toTrades(): void }) => {
    const [broken, breaks] = useState(false);
    // Only after it stood: the real one has searched by then.
    useEffect(() => void (desk.missing && breaks(true)), []);
    if (broken) throw new Error('TEST: the desk of the replay did not load.');
    return (
      <button type="button" data-back="" onClick={trade ? toTrades : back}>
        {trade ? `Your ${trade.market} trade` : 'Your costliest ten minutes'}
      </button>
    );
  },
}));
vi.mock('../glass/activity.tsx', () => ({ ActivityRoom: () => <p>Activity stands</p> }));
vi.mock('../phone/room-activity.tsx', () => ({ ActivityRoom: () => <p>Activity stands</p> }));
vi.mock('../glass/home.tsx', () => ({ GlassHome: () => null }));
vi.mock('../phone/home.tsx', () => ({ PhoneHome: () => null }));
const pool = vi.hoisted(() => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('../phone/pin.tsx', () => ({ Pin: () => null }));
vi.mock('../glass/pool.tsx', () => pool);
vi.mock('../glass/palette.tsx', () => ({
  Palette: () => null,
  useCommand: () => ({
    c: { close() {}, watch: () => () => {}, read: () => ({ open: false, text: '', items: [], pick: 0 }) },
    lead: () => {},
  }),
}));
vi.mock('../glass/door.tsx', () => ({ Door: () => null }));
vi.mock('../glass/me.tsx', () => ({ Me: () => null }));
vi.mock('../columns/times.tsx', () => ({
  Times: class {
    line = { reach() {}, now() {} };
    open() {}
    close() {}
  },
}));

const TRADE: ReplayTrade = { market: 'ETH-PERP', openedAt: 1_000, closedAt: 400_000 },
  plug = {
    mode: 'test',
    who: still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 }),
    quotes: NOT_YET,
    holdings: NOT_YET,
    markets: NOT_YET,
    positions: NOT_YET,
    account: NOT_YET,
    orders: NOT_YET,
    holds: NOT_YET,
  } as Partial<Plug> as Plug;
let root: Root, box: HTMLElement;
const said = (): string => box.textContent ?? '',
  goes = (ms: number): Promise<void> =>
    act(async () => {
      await vi.dynamicImportSettled();
      await vi.advanceTimersByTimeAsync(ms);
      await vi.dynamicImportSettled();
    }),
  press = (one: HTMLElement | undefined | null): Promise<void> => act(async () => one!.click());

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('reportError', vi.fn());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  desk.missing = true;
  box = document.body.appendChild(document.createElement('div'));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  endReplay();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Catches: after a failed load "Open it again" showed the costliest ten minutes, another trade than the one asked for, with Home as the way back (#19903).
test.each([
  ['the computer', Glass],
  ['the phone', Phone],
])('on %s, a replay that broke opens again on the trade that was asked for, and leaving it ends that', async (_where, Product) => {
  history.replaceState(null, '', '/replay');
  askReplay(TRADE);
  await act(async () => root.render(<Product plug={plug} at={{ room: 'replay' }} scope={0} />));
  await goes(100);
  expect(said()).toContain('This page stopped');
  // It starts again by itself once, and breaks again.
  await goes(1_000);
  expect(said()).toContain('This page stopped');
  desk.missing = false;
  await press([...box.querySelectorAll('button')].find((b) => b.textContent === 'Open it again'));
  await goes(0);
  expect(said()).toContain('Your ETH-PERP trade');
  // The way back is the one of that trade, and with it the trade is over.
  await press(box.querySelector<HTMLElement>('[data-back]'));
  await goes(1_000);
  expect(said()).toContain('Activity stands');
  expect(askedReplay()).toBeNull();
});
