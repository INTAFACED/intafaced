// @vitest-environment happy-dom
/** Whoever comes from the film on a phone: when Bitcoin's page goes back to the recorded trade by itself, and when it leaves them alone. TEST figures. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DeskSeat, type Seat } from '../../../base/desk-entry';
import { letSee } from '../../../base/first-picture';
import { still } from '../../../base/known';
import { askAgain, doneRecorded, FIRST } from '../../../base/recorded';
import type { Candle, Plug, Who } from '../../../plug';
import type { Asset } from '../../../plug/markets';
import type { ReplayPart, ReplayPosition, ReplayScenarioPublic, ReplayScenarioSummary } from '../../../plug/replay';
import { HouseIs, type House } from '../../columns/kit';
import { Comes } from './comes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./way', () => ({ TenRoom: { near: () => undefined, prefetch: async () => undefined } }));

const partial = <T,>(some: Partial<T>): T => some as T,
  START = Date.UTC(2026, 11, 24, 18, 15),
  HOUR = partial<ReplayScenarioPublic>({
    id: FIRST,
    source: 'recorded',
    startMs: START,
    endMs: START + 600_000,
    primaryMarket: 'BTC-PERP',
    positions: [partial<ReplayPosition>({ symbol: 'BTC-PERP', side: 'long', size: '2.5' })],
    leadCandles: [{ symbol: 'BTC-PERP', candles: [] }],
  }),
  replay = partial<ReplayPart>({
    scenarios: async () => ({ ok: true, value: [partial<ReplayScenarioSummary>({ id: FIRST, source: 'recorded' })] }),
    scenario: async () => ({ ok: true, value: HOUR }),
  }),
  drawn = {
    ...still({ is: 'known' as const, value: [partial<Candle>({ t: 1 }), partial<Candle>({ t: 2 })], at: 0 }),
    older: async () => false,
  },
  BTC = partial<Asset>({ id: 'BTC', symbol: 'BTC', main: 'BTC-PERP' });
const plugOf = (as: Who['as']): Plug =>
  partial<Plug>({ who: still({ is: 'known', value: partial<Who>({ as }), at: 0 }), replay, candles: () => drawn });

let root: Root, host: HTMLElement;
const leave = vi.fn(),
  fromFilm = (arrives = true): Seat => partial<Seat>({ arrives }),
  line = () => host.querySelector<HTMLElement>('.tn-line'),
  passes = async (ms: number): Promise<void> => {
    for (let t = 0; t < ms; t += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
  },
  touches = async (): Promise<void> => {
    const e = new Event('pointerdown', { bubbles: true });
    Object.defineProperty(e, 'isTrusted', { value: true });
    await act(async () => void document.body.dispatchEvent(e));
  },
  opens = async (seat: Seat | null, as: Who['as'] = 'visitor', a = BTC): Promise<void> => {
    await act(async () =>
      root.render(
        <DeskSeat.Provider value={seat}>
          <HouseIs.Provider value={partial<House>({ plug: plugOf(as), leave })}>
            <div className="sh">
              <div className="c-chart" />
              <Comes key={`${as}${a.id}`} a={a} hidden={false} />
            </div>
          </HouseIs.Provider>
        </DeskSeat.Provider>,
      ),
    );
    await passes(200);
  };
beforeEach(() => {
  vi.useFakeTimers();
  letSee();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/coin/BTC');
  askAgain();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  leave.mockReset();
  vi.useRealTimers();
});

// Catches: a page that changes under the finger of somebody who reads or presses there, or a second time, or for somebody who is signed in.
test('from the film the page turns once by itself, and never under a finger or for whoever has an account', async () => {
  const seat = fromFilm();
  await opens(seat);
  await passes(2_000);
  expect(leave).not.toHaveBeenCalled();
  await passes(1_000);
  expect(leave.mock.calls).toEqual([[{ room: 'desk', part: FIRST }]]);
  // They come back to Bitcoin's page: it stands still, and the trade is one press away.
  await act(async () => root.render(null));
  await opens(seat);
  await passes(4_000);
  expect(leave).toHaveBeenCalledTimes(1);
  expect(line()?.hidden).toBe(false);

  leave.mockReset();
  localStorage.clear();
  await act(async () => root.render(null));
  await opens(fromFilm());
  expect(line()?.hidden).toBe(true);
  await touches();
  expect(line()?.hidden).toBe(false);
  await passes(6_000);
  expect(leave).not.toHaveBeenCalled();
  await act(async () => line()!.querySelector('button')!.click());
  expect(leave.mock.calls).toEqual([[{ room: 'desk', part: FIRST }]]);

  leave.mockReset();
  localStorage.clear();
  await opens(fromFilm(), 'person');
  await passes(6_000);
  expect(line()).toBeNull();
  expect(leave).not.toHaveBeenCalled();
});

test('it says nothing on another coin, after a reload it only waits, and nobody who came another way or has seen the end meets it', async () => {
  await opens(fromFilm(), 'visitor', { ...BTC, id: 'ETH', symbol: 'ETH' });
  expect(line()).toBeNull();
  await act(async () => root.render(null));
  await opens(null);
  expect(line()).toBeNull();
  await act(async () => root.render(null));
  await opens(fromFilm(false));
  await passes(4_000);
  expect(line()?.textContent).toContain('2.5 BTC');
  expect(leave).not.toHaveBeenCalled();
  doneRecorded();
  await act(async () => root.render(null));
  await opens(fromFilm(false));
  expect(line()).toBeNull();
});
