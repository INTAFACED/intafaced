import { afterEach, expect, it, vi } from 'vitest';
import type { Refused } from '../../plug.ts';
import { askReview } from './kept.ts';

afterEach(() => vi.useRealTimers());

// Catches: a trade that can't be sent for as long as the exchange takes more than 4 seconds to answer. After one refusal the review asked again every 4 seconds
// and threw away the answer that was still on its way, so "the price isn't known right now" stood there for good (seen on the beta).
it('waits for a slow answer after a refusal, so that the review comes back', async () => {
  vi.useFakeTimers();
  const asked: ((x: Refused | { id: string }) => void)[] = [];
  let shown = 'nothing yet',
    stop = (): void => undefined;
  const ask = (): void => {
    stop();
    stop = askReview<{ id: string }>(() => new Promise((done) => asked.push(done)), 60, {
      got: (r) => void (shown = r.id),
      not: (words) => void (shown = words),
      again: ask,
    });
  };
  ask();
  await vi.advanceTimersByTimeAsync(9000);
  asked[0]!({ refused: 'next.no_price', words: 'No price' });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toBe('No price');
  await vi.advanceTimersByTimeAsync(20_000);
  expect(asked).toHaveLength(2);
  asked[1]!({ id: 'review' });
  await vi.advanceTimersByTimeAsync(0);
  expect(shown).toBe('review');
});
