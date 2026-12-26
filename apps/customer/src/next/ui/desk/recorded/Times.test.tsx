// @vitest-environment happy-dom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import { askAgain, FIRST, recordedAt } from '../../../base/recorded';
import type { Plug, Who } from '../../../plug';
import type { ReplayPart, ReplayPosition, ReplayScenarioPublic, ReplayScenarioSummary } from '../../../plug/replay';
import { bringAccount, bringsAccount } from './now';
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
const draw = (plug: Plug, desk: ReactNode = <p>now</p>, from: ReplayPart = hours) =>
  act(async () =>
    root.render(
      <Times plug={plug} hours={from} leave={undefined} ahead={undefined} recorded={() => <p>then</p>}>
        {desk}
      </Times>,
    ),
  );
/** As the real desk does: what it opens on is settled once, when it is built. */
function Opens() {
  const [theirs] = useState(bringsAccount);
  return <p>{theirs ? 'opens on their trade' : 'opens where it stood'}</p>;
}
/** In small steps: what comes after an answer or a drawn page has to be heard in between. */
const passes = async (ms: number): Promise<void> => {
  for (let t = 0; t < ms; t += 100) await act(async () => void (await vi.advanceTimersByTimeAsync(100)));
};
const does = async (type: string): Promise<void> => {
  const e = new Event(type, { bubbles: true });
  Object.defineProperties(e, { isTrusted: { value: true }, timeStamp: { value: performance.now() } });
  await act(async () => void document.body.dispatchEvent(e));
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
  for (const [type, after] of [
    ['keydown', 1_000],
    ['pointerdown', 1_000],
    ['wheel', 2_200],
  ] as const) {
    await draw(plugOf('visitor'));
    await passes(after);
    await does(type);
    await passes(12_000);
    expect(recordedAt(), type).toBe(null);
    await act(async () => root.unmount());
    root = createRoot(host);
  }
});

// Catches: somebody scrolls through the page before this one, the wheel goes on for a second when the desk already stands, and the desk never turns
// (27 Dec 2026).
test('a wheel that only comes to rest on the desk isn’t theirs yet, and one that is turned again is', async () => {
  const coast = async (): Promise<void> => {
    await draw(plugOf('visitor'));
    for (const rest of [200, 400, 500, 600, 600]) {
      await passes(rest);
      await does('wheel');
    }
  };
  await coast();
  await passes(9_000);
  expect(recordedAt()).toBe(FIRST);
  await act(async () => root.unmount());
  history.replaceState(null, '', '/trade/futures');
  sessionStorage.clear();
  localStorage.clear();
  askAgain();
  root = createRoot(host);
  await coast();
  await passes(900);
  await does('wheel');
  await passes(12_000);
  expect(recordedAt()).toBe(null);
});

// Catches: the desk takes seven seconds to come, somebody goes on scrolling because nothing moves, and then it never turns (27 Dec 2026).
test('a wheel that never rested while the desk was still coming isn’t theirs either', async () => {
  let comes = (): void => undefined;
  const slow = partial<ReplayPart>({
    ...hours,
    scenario: () => new Promise((done) => (comes = () => done({ ok: true, value: HOUR }))),
  });
  await draw(plugOf('visitor'), undefined, slow);
  for (let n = 0; n < 15; n++) {
    if (n === 12) comes();
    await passes(500);
    await does('wheel');
  }
  expect(recordedAt()).toBe(null);
  await passes(9_000);
  expect(recordedAt()).toBe(FIRST);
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

// Catches: an account that is read here and opens on a market where it holds nothing (seen on the beta, 26 Dec 2026).
test('the desk of the account they read opens on their own trade, and a later one where they are', async () => {
  history.replaceState(null, '', `/trade/futures?recorded=${FIRST}`);
  await draw(plugOf('visitor'), <Opens key="own" />);
  await passes(1_000);
  bringAccount(true);
  await draw(plugOf('visitor', 'watching'), <Opens key="read" />);
  await passes(1_500);
  expect(recordedAt()).toBe(null);
  expect(host.textContent).toContain('opens on their trade');
  await draw(plugOf('visitor', 'watching'), <Opens key="another" />);
  expect(host.textContent).toContain('opens where it stood');
});
