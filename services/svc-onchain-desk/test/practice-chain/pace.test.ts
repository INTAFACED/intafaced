import { expect, it } from 'vitest';
import { EVERY_MS, FINAL_AFTER, Pace } from './pace.js';

const MINUTE = 60_000;
/** The network by itself from `from` on: how many blocks it makes in that time. */
const blocksIn = (pace: Pace, { from, ms }: { from: number; ms: number }): number =>
  Array.from({ length: ms / EVERY_MS }, (_, i) => pace.isDue({ happened: false, now: from + i * EVERY_MS })).filter(Boolean).length;

// Catches: somebody stops an order and leaves, and an hour later it still says "Stopped, not final yet", because the network slept meanwhile.
it('makes what somebody did last final within a quarter of an hour, also when they leave right after it', () => {
  const pace = new Pace();
  const hour = 60 * MINUTE;
  blocksIn(pace, { from: 0, ms: hour });
  expect(blocksIn(pace, { from: hour, ms: 2 * MINUTE })).toBe(10);
  expect(pace.isDue({ happened: true, now: hour + 2 * MINUTE })).toBe(true);
  expect(blocksIn(pace, { from: hour + 2 * MINUTE + EVERY_MS, ms: 15 * MINUTE })).toBeGreaterThan(FINAL_AFTER);
});

// Catches: the same after a restart of the beta, which nobody does anything on afterwards.
it('makes what was done right before a restart final within a quarter of an hour', () => {
  expect(blocksIn(new Pace(), { from: 0, ms: 15 * MINUTE })).toBeGreaterThan(FINAL_AFTER);
});
