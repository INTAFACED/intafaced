// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import { askAgain, FIRST, recordedAt } from '../../../base/recorded';
import type { Plug, Who } from '../../../plug';
import type { ReplayPart, ReplayPosition, ReplayScenarioPublic, ReplayScenarioSummary } from '../../../plug/replay';
import { Times } from './Times';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The part of it that is read here, each field checked. */
const partial = <T,>(some: Partial<T>): T => some as T;
const START = Date.UTC(2026, 11, 24, 18, 15);
const HOUR = partial<ReplayScenarioPublic>({
  id: FIRST,
  source: 'recorded',
  startMs: START,
  endMs: START + 600_000,
  primaryMarket: 'BTC-PERP',
  markets: [],
  positions: [partial<ReplayPosition>({ symbol: 'BTC-PERP' })],
  orders: [],
  leadCandles: [{ symbol: 'BTC-PERP', candles: [] }],
});
/** It gets no minute that it could show, so the hour itself stays empty here: this file is only about when the desk turns. */
vi.mock('../../replay/replay-plug', () => ({ createReplayPlug: () => partial<Plug>({ quote: () => still({ is: 'loading' }) }) }));
vi.mock('./playing', () => ({ playing: () => ({ plug: {}, show: () => undefined }) }));

const hours = partial<ReplayPart>({
  scenarios: async () => ({ ok: true, value: [partial<ReplayScenarioSummary>({ id: FIRST, source: 'recorded' })] }),
  scenario: async () => ({ ok: true, value: HOUR }),
});
const plugOf = (as: Who['as'], mode: Plug['mode'] = 'practice'): Plug =>
  partial<Plug>({ mode, who: still({ is: 'known', value: partial<Who>({ as }), at: 0 }) });

let root: Root, host: HTMLElement;
const draw = (plug: Plug) =>
  act(async () =>
    root.render(
      <Times plug={plug} hours={hours} leave={undefined} ahead={undefined} recorded={() => <p>then</p>}>
        <p>now</p>
      </Times>,
    ),
  );
/** In small steps: what comes after an answer or a drawn page has to be heard in between. */
const passes = async (ms: number): Promise<void> => {
  for (let t = 0; t < ms; t += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] });
  // With less movement the desk changes at once, and all else is the same.
  vi.spyOn(window, 'matchMedia').mockReturnValue(partial<MediaQueryList>({ matches: true }));
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/trade/futures');
  askAgain();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// Catches: a desk that never turns, one that turns at every visit, and one that takes the page out of somebody's hand (what nobody found on the beta, 26 Dec 2026).
test('whoever comes for the first time sees the desk of now, and then it turns by itself, once', async () => {
  await draw(plugOf('visitor'));
  await passes(2_000);
  expect(recordedAt()).toBe(null);
  await passes(9_000);
  expect(recordedAt()).toBe(FIRST);
  // Back leads to where they came from: the desk they never left isn't a step of its own.
  expect(history.state).toBe(null);
  await act(async () => root.unmount());
  history.replaceState(null, '', '/trade/futures');
  root = createRoot(host);
  await draw(plugOf('visitor'));
  await passes(12_000);
  expect(recordedAt()).toBe(null);
});

test('a key, a press or a wheel says that the desk is theirs, and then nothing turns under them', async () => {
  for (const type of ['keydown', 'pointerdown', 'wheel']) {
    await draw(plugOf('visitor'));
    await passes(1_000);
    const e = new Event(type, { bubbles: true });
    Object.defineProperty(e, 'isTrusted', { value: true });
    await act(async () => void document.body.dispatchEvent(e));
    await passes(12_000);
    expect(recordedAt(), type).toBe(null);
    await act(async () => root.unmount());
    root = createRoot(host);
  }
});

test('nothing turns for somebody who is signed in, unless they ask for it', async () => {
  await draw(plugOf('person'));
  await passes(12_000);
  expect(recordedAt()).toBe(null);
  await act(async () => root.unmount());
  history.replaceState(null, '', '/trade/futures?first-minute');
  root = createRoot(host);
  await draw(plugOf('person'));
  await passes(1_000);
  // A press says that their hand is on the desk, not that they changed their mind: whoever opened the link still gets it.
  const e = new Event('pointerdown', { bubbles: true });
  Object.defineProperty(e, 'isTrusted', { value: true });
  await act(async () => void document.body.dispatchEvent(e));
  await passes(12_000);
  expect(recordedAt()).toBe(FIRST);
});

// Catches: somebody who reads their own account after the result and stays on the example, with their trades on a desk they can't see.
test('once their own account is read, the desk goes back to now with it', async () => {
  history.replaceState(null, '', `/trade/futures?recorded=${FIRST}`);
  await draw(plugOf('visitor'));
  await passes(1_000);
  expect(recordedAt()).toBe(FIRST);
  await draw(plugOf('visitor', 'watching'));
  await passes(1_500);
  expect(recordedAt()).toBe(null);
  expect(host.textContent).toContain('now');
});
