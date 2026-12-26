import { REPLAY_LOOKUP, REPLAY_RUN, REPLAY_SCENARIOS } from '@intafaced/contracts/trade-replay-procedures';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReplayAddressResult, ReplayScenarioPublic } from '../plug/replay';
import { createReplay } from './replay';

const A = `0x${'a'.repeat(40)}`,
  B = `0x${'b'.repeat(40)}`;
const partial = <T>(some: Partial<T>): T => some as T;
const found = (startMs: number): ReplayAddressResult => ({
  ok: true,
  scenario: partial<ReplayScenarioPublic>({ id: `hour-${startMs}`, startMs, endMs: startMs + 600_000, positions: [] }),
});

/** The exchange's side: one search for each visitor, which ends when the test says so. */
function exchange(run: () => Promise<unknown> = async () => ({ ok: false, message: 'Not today.' })) {
  const starts: string[] = [];
  let now: { id: string; state: string; ahead: number; phase: string; outcome: ReplayAddressResult | null } | null = null;
  const call = async (record: unknown, input: { address?: string; cancel?: boolean }) => {
    if (record === REPLAY_SCENARIOS) return { ok: true, data: { scenarios: [] } };
    if (record === REPLAY_RUN) return run();
    if (record !== REPLAY_LOOKUP) throw new Error('nobody asks for that here');
    if (input.address) {
      starts.push(input.address);
      now = { id: `look-${starts.length}`, state: 'reading', ahead: 0, phase: 'Checking 1-minute prices', outcome: null };
    }
    return { ok: true, data: { lookup: now } };
  };
  return {
    starts,
    part: createReplay(() => ({ call }) as never),
    ends: (outcome: ReplayAddressResult) => (now = { ...now!, state: outcome.ok ? 'done' : 'failed', phase: '', outcome }),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Catches: somebody pastes an address, looks at the account, asks for its ten minutes and only then the search begins (up to 59 seconds, 26 Dec 2026).
it('looks for the ten minutes of an account while somebody reads it, and whoever asks takes over that search', async () => {
  const { starts, part, ends } = exchange();
  const began = part.ahead!({ address: A });
  await vi.advanceTimersByTimeAsync(600);
  expect(began.read()).toEqual({ is: 'loading' });
  expect(part.ahead!({ address: A.toUpperCase().replace('0X', '0x') })).toBe(began);

  const phases: string[] = [],
    asked = part.fromAddress({ address: A }, { onProgress: (phase) => void phases.push(phase) });
  ends(found(1_000));
  await vi.advanceTimersByTimeAsync(600);
  expect(await asked).toEqual({ ok: true, value: found(1_000) });
  expect(phases).toContain('Checking 1-minute prices');
  expect(began.read()).toMatchObject({ is: 'known', value: 1_000 });
  expect(await part.fromAddress({ address: A })).toEqual({ ok: true, value: found(1_000) });
  expect(starts).toEqual([A]);

  // the exchange forgets it after a quarter of an hour
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  void part.fromAddress({ address: A });
  await vi.advanceTimersByTimeAsync(1);
  expect(starts).toEqual([A, A]);
});

it('says that an account has no such minutes, and never takes a search that got no answer, or another account’s, for one', async () => {
  const { starts, part, ends } = exchange();
  const none = part.ahead!({ address: A });
  await vi.advanceTimersByTimeAsync(1);
  ends({ ok: false, failure: 'too_old', words: 'Older than the prices.' });
  await vi.advanceTimersByTimeAsync(600);
  expect(none.read()).toMatchObject({ is: 'known', value: null });

  const unknown = part.ahead!({ address: B });
  await vi.advanceTimersByTimeAsync(1);
  ends({ ok: false, failure: 'no_answer', words: 'No answer.' });
  await vi.advanceTimersByTimeAsync(600);
  expect(unknown.read()).toMatchObject({ is: 'unknown' });
  void part.fromAddress({ address: B });
  await vi.advanceTimersByTimeAsync(1);
  expect(starts).toEqual([A, B, B]);
});

it('somebody who leaves the room while it searches doesn’t end the search that Home began', async () => {
  const { starts, part, ends } = exchange();
  const began = part.ahead!({ address: A });
  await vi.advanceTimersByTimeAsync(1);
  const leaves = new AbortController(),
    asked = part.fromAddress({ address: A }, { signal: leaves.signal });
  leaves.abort();
  expect(await asked).toMatchObject({ ok: false });
  ends(found(2_000));
  await vi.advanceTimersByTimeAsync(600);
  expect(began.read()).toMatchObject({ is: 'known', value: 2_000 });
  expect(starts).toEqual([A]);
});

// Catches: an offer without its price ("ten costly minutes"), which three of three strangers passed by (27 Dec 2026), and a run that never answers keeping
// the ten minutes away from whoever wants them.
it('says with them what holding on came to, and offers them without it when nobody could work it out', async () => {
  const baseline = {
      refused: null,
      startEquity: '720634.617157',
      endEquity: '716759.511556084498114223',
      frames: [{ atMs: 603_000, equity: '716759.511556084498114223', cash: '716759.511556084498114223', events: [] }],
    },
    one = exchange(async () => ({
      ok: true,
      data: { baseline, changed: { refused: null }, differenceCents: '3712.44', traderChangeBeforeFunding: '-3867.860283' },
    })),
    began = one.part.ahead!({ address: A });
  await vi.advanceTimersByTimeAsync(1);
  one.ends(found(3_000));
  await vi.advanceTimersByTimeAsync(600);
  expect(began.read()).toMatchObject({ is: 'known', value: 3_000 });
  expect(began.held!.read()).toMatchObject({
    is: 'known',
    value: {
      from: baseline.startEquity,
      to: baseline.endEquity,
      traded: '-3867.860283',
      closing: '3712.44',
      startMs: 3_000,
      endMs: 603_000,
      way: [{ atMs: 603_000, equity: baseline.endEquity }],
    },
  });

  const silent = exchange(() => new Promise(() => undefined)),
    alone = silent.part.ahead!({ address: B }),
    asked = silent.part.fromAddress({ address: B });
  await vi.advanceTimersByTimeAsync(1);
  silent.ends(found(4_000));
  await vi.advanceTimersByTimeAsync(600);
  expect(await asked).toEqual({ ok: true, value: found(4_000) });
  await vi.advanceTimersByTimeAsync(3_000);
  expect(alone.read()).toMatchObject({ is: 'known', value: 4_000 });
  expect(alone.held!.read()).toMatchObject({ is: 'unknown' });
});
