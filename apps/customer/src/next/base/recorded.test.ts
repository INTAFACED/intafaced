// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from 'vitest';
import type { ReplayPart, ReplayPosition, ReplayRunResult, ReplayScenarioPublic, ReplayScenarioSummary } from '../plug/replay.ts';
import {
  askAgain,
  backToNow,
  doneRecorded,
  handedOver,
  handOver,
  mayTurn,
  outcomeHere,
  outcomeWaits,
  recordedAt,
  recordedOn,
  recordedSession,
  runRecorded,
  seenRecorded,
  standOn,
  takeOver,
  turnTo,
} from './recorded.ts';

/** The part of it that is read here, each field checked. */
const partial = <T>(some: Partial<T>): T => some as T;
const HOUR = partial<ReplayScenarioPublic>({
  id: 'btc-dec24-1815',
  source: 'recorded',
  primaryMarket: 'BTC-PERP',
  positions: [partial<ReplayPosition>({ symbol: 'BTC-PERP' })],
  leadCandles: [{ symbol: 'BTC-PERP', candles: [] }],
});
/** As the real one: it runs nothing before it was asked for its list. */
const engine = () => {
  let asked = false;
  const run = vi.fn(async () =>
      asked ? { ok: true as const, value: {} as ReplayRunResult } : { ok: false as const, words: 'Not asked yet.' },
    ),
    scenario = vi.fn(async () => ({ ok: true as const, value: HOUR }));
  const part = partial<ReplayPart>({
    scenarios: async () => {
      asked = true;
      return { ok: true, value: [partial<ReplayScenarioSummary>({ id: HOUR.id, source: 'recorded' })] };
    },
    scenario,
    run,
  });
  return { part, run, scenario };
};
const loaded = async (part: ReplayPart): Promise<ReplayScenarioPublic> => {
  const session = recordedSession(part);
  const stop = session.watch(() => undefined);
  await vi.waitFor(() => expect(session.read().is).toBe('known'));
  stop();
  const now = session.read();
  if (now.is !== 'known') throw new Error('not loaded');
  return now.value;
};
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, '', '/trade/futures');
  askAgain();
});

// Catches: a switch that no longer turns it off, or one that is forgotten as soon as the address moves on.
test('it is on for everybody, and the address turns it off for this tab', () => {
  expect(recordedOn()).toBe(true);
  history.replaceState(null, '', '/trade/futures?ten-minutes=0');
  askAgain();
  expect(recordedOn()).toBe(false);
  history.replaceState(null, '', '/home');
  askAgain();
  expect(recordedOn()).toBe(false);
});

// Catches: every decision refused after a reload in the middle. The hour came from this tab's memory, and the engine hadn't been asked for its list (the beta, 26 Dec 2026).
test('after a reload the kept hour opens at once and a decision still runs', async () => {
  await loaded(engine().part);
  const { part, run, scenario } = engine();
  expect(recordedSession(part).read().is).toBe('known');
  const it = await runRecorded(part, await loaded(part), null);
  expect(it.ok).toBe(true);
  expect(scenario).not.toHaveBeenCalled();
  // Doing nothing is compared with closing: against itself there would be nothing to see.
  expect(run).toHaveBeenCalledWith({
    scenarioId: HOUR.id,
    decisionA: null,
    decisionB: { kind: 'close', symbol: 'BTC-PERP', share: '1', orderType: 'market', price: null },
  });
});

// Catches: a way back that leaves the address in the recorded hour, or one that walks out of the app.
test('the address says which time the desk stands in', () => {
  history.replaceState(null, '', '/trade/futures?ten-minutes=1&symbol=BTC-PERP');
  askAgain();
  expect(recordedAt()).toBe(null);
  takeOver(HOUR.id);
  expect(recordedAt()).toBe(HOUR.id);
  expect(new URLSearchParams(location.search).get('symbol')).toBe('BTC-PERP');
  // Opened from a link: nothing of theirs is one step behind it.
  history.replaceState(null, '', location.href);
  backToNow();
  expect(recordedAt()).toBe(null);
});

// Catches: a reload in the hour of an account, or Escape pressed twice, that goes back two steps and leaves the app (26 Dec 2026).
test('asked twice at once, it goes back one step', () => {
  history.replaceState(null, '', '/trade/futures');
  takeOver(HOUR.id);
  const back = vi.spyOn(history, 'back').mockImplementation(() => undefined);
  backToNow();
  backToNow();
  expect(back).toHaveBeenCalledTimes(1);
  back.mockRestore();
});

// Catches: a desk that turns under somebody who came for a market or a shared link, and one that turns at every visit.
test('the desk turns by itself once, and only for somebody who asked for nothing', () => {
  const at = (search: string, hash = '') => mayTurn({ search, hash });
  expect(at('')).toBe('first');
  expect(at('?try=first-minute&utm_source=x')).toBe('first');
  for (const search of ['?symbol=SOL-PERP', '?stop=1', '?recorded=btc-dec24-1815', '?something=new']) expect(at(search)).toBe(null);
  expect(at('', '#there')).toBe(null);
  turnTo(HOUR.id);
  expect(recordedAt()).toBe(HOUR.id);
  backToNow();
  expect(recordedAt()).toBe(null);
  expect(at('')).toBe(null);
  // Whoever asks for it by its own address sees it again, and the address doesn't ask a second time.
  history.replaceState(null, '', '/trade/futures?first-minute&symbol=BTC-PERP');
  expect(mayTurn(location)).toBe('asked');
  turnTo(HOUR.id);
  expect(new URLSearchParams(location.search).has('first-minute')).toBe(false);
  localStorage.clear();
  expect(at('')).toBe('first');
  doneRecorded();
  expect(at('')).toBe(null);
  localStorage.clear();
  seenRecorded();
  expect(at('')).toBe(null);
});

test('an outcome is handed over once, and its page still knows it after a reload', () => {
  handOver({ scenario: HOUR, decision: { kind: 'flip', symbol: 'BTC-PERP' }, result: {} as ReplayRunResult });
  expect(outcomeWaits()).toBe(true);
  expect(handedOver()?.scenario.id).toBe(HOUR.id);
  expect(handedOver()).toBe(null);
  const leave = standOn(HOUR.id, { kind: 'flip', symbol: 'BTC-PERP' });
  // Home writes its own steps into the history, and the page of the outcome is that same step (the beta, 26 Dec 2026).
  history.replaceState({ glass: 1 }, '');
  expect(outcomeHere()).toEqual({ id: HOUR.id, decision: { kind: 'flip', symbol: 'BTC-PERP' } });
  leave();
  expect(outcomeHere()).toBe(null);
});

test('the phone has a switch of its own: while it is off, an address that names the recorded trade opens the phone as ever', async () => {
  const read = async (address: string): Promise<{ desk: boolean; phone: boolean }> => {
    sessionStorage.clear();
    history.replaceState(null, '', address);
    vi.resetModules();
    const it = await import('./recorded.ts');
    return { desk: it.recordedOn(), phone: it.recordedOnPhone() };
  };
  expect(await read('/trade/futures?recorded=btc-dec24-1815&ten-minutes-phone=0')).toEqual({ desk: true, phone: false });
  expect(await read('/trade/futures?recorded=btc-dec24-1815&ten-minutes-phone=1')).toEqual({ desk: true, phone: true });
  expect(await read('/home?ten-minutes=0&ten-minutes-phone=1')).toEqual({ desk: false, phone: false });
});
