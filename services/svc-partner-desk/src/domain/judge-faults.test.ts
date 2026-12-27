import { describe, expect, it } from 'vitest';
import { examine } from '../../test/support/histories.js';
import type { Question } from './judge.js';

// Beside `judge.test.ts` and not in it, so that two machines can share the work.
describe('the judge', () => {
  // If these histories were too kind to notice a fault that was really there, 0 wrong ones above would say little.
  it.each<[string, (q: Question) => Question]>([
    ['an old total is believed at once', (q) => ({ ...q, confirmMs: 0 })],
    [
      'a trade that is not listed yet counts as later than the reading',
      (q) => ({ ...q, trades: q.trades.map((t) => ({ ...t, sentNo: Number.POSITIVE_INFINITY })) }),
    ],
    [
      'the time of a reading is what a server that is behind says',
      (q) => ({
        ...q,
        readings: q.readings.map((r) => ({ ...r, at: r.started + 900, endedNo: null })),
        trades: q.trades.map((t) => ({ ...t, sentNo: null })),
      }),
    ],
    ['a day is final although trades from before its reading are not known yet', (q) => ({ ...q, knownUpTo: Number.POSITIVE_INFINITY })],
    ['orders that are never listed are nobody’s business', (q) => ({ ...q, neverListed: [] })],
    ['a period is closed at midnight', (q) => ({ ...q, closesAt: q.to, trades: q.trades.filter((t) => t.seenNo! < q.to) })],
  ])(
    'the same histories notice a judge for whom %s',
    (_name, twist) => {
      const { wrong } = examine(1, 800, twist);
      expect(wrong.length).toBeGreaterThan(0);
    },
    600_000,
  );
});
