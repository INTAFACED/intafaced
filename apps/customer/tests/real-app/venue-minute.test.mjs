import { expect, it } from 'vitest';
import { confirmWithin, deskPace, weightWaitMs } from './venue-minute.mjs';

/** What a poll of `timeoutMs` last reads: the open position, then a refusal for `seconds`, then no position. */
function lastRead(seconds, timeoutMs) {
  const detail = `info clearinghouseState not sent: the box's venue weight is spent for ${seconds} s more`;
  const waited = weightWaitMs(422, { refusal: { code: 'venue_down', detail } });
  return waited <= timeoutMs ? null : 'open';
}

// Catches: a live poll shorter than the venue's refusal, which reports a position that closed as still open; a duration is no type or lint error.
it('a live confirmation outlasts the longest refusal, so a close is read', () => {
  expect(lastRead(60, 30_000)).toBe('open');
  expect(lastRead(60, confirmWithin('hl-testnet', 30_000))).toBe(null);
  expect(confirmWithin('hl-recorded', 30_000)).toBe(30_000);
});

// Catches: a teardown desk opened in the same venue minute as the step's, whose reads are refused; only the live run shows it otherwise.
it('a live desk waits out the last one, and a replay waits for nothing', async () => {
  const waits = async (kind) => {
    const waited = [];
    const pace = deskPace(kind, { now: () => 5_000, windowPassed: async (since) => waited.push(since) });
    await pace.ready();
    pace.closed();
    await pace.ready();
    return waited;
  };
  expect(await waits('hl-testnet')).toEqual([5_000]);
  expect(await waits('hl-recorded')).toEqual([]);
});
