import { beforeEach, expect, test, vi } from 'vitest';
import type { Draft, Known, Plug, Reviewed, Told } from '../plug.ts';
import { beginReview, takeReview } from './warm-review.ts';

const partial = <T>(some: Partial<T>): T => some as T;
const long: Draft = {
  do: 'open',
  market: 'ETH-PERP',
  side: 'long',
  size: { in: 'quote', amount: '100' },
  kind: 'market',
  stop: 'none',
  target: 'none',
};
let told: Known<readonly Told[]>;
let asked: { draft: Draft; is: Reviewed }[];
let plug: Plug;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  told = { is: 'known', value: [], at: 0 };
  asked = [];
  plug = partial<Plug>({
    mode: 'practice',
    told: { read: () => told, watch: () => () => {} },
    review: (draft: Draft) => {
      const is = partial<Reviewed>({ id: String(asked.length), draft });
      asked.push({ draft, is });
      return Promise.resolve(is);
    },
  });
  return () => vi.useRealTimers();
});

test('the click takes the review that the finger began, once, and it was asked once', async () => {
  beginReview(plug, long);
  vi.advanceTimersByTime(120);
  // built anew with the click, as a page does
  await expect(takeReview(plug, JSON.parse(JSON.stringify(long)) as Draft)).resolves.toBe(asked[0]!.is);
  expect(takeReview(plug, long)).toBeNull();
  expect(asked).toHaveLength(1);
});
test.each<[string, Partial<Draft>]>([
  ['another amount', { size: { in: 'quote', amount: '101' } }],
  ['the other side', { side: 'short' }],
  ['another market', { market: 'BTC-PERP' }],
])('%s is another order and never gets that review', (_, other) => {
  beginReview(plug, long);
  expect(takeReview(plug, { ...long, ...other } as Draft)).toBeNull();
});
test('a hand that stayed for longer than a second gets a review of now', () => {
  beginReview(plug, long);
  vi.advanceTimersByTime(1_001);
  expect(takeReview(plug, long)).toBeNull();
});
test('a hand that rested on the button has begun it: the press asks no second time, unless that was a while ago', () => {
  beginReview(plug, long);
  vi.advanceTimersByTime(500);
  beginReview(plug, long);
  expect(asked).toHaveLength(1);
  vi.advanceTimersByTime(300);
  beginReview(plug, long);
  expect(asked).toHaveLength(2);
  expect(takeReview(plug, long)).not.toBeNull();
});
test('a hand that left before the click leaves nothing behind', () => {
  beginReview(plug, long)!();
  expect(takeReview(plug, long)).toBeNull();
});
test('what became of a lost order is told only by a review that somebody sees', () => {
  told = { is: 'known', value: [{ market: 'ETH-PERP', at: 0, words: 'It did arrive.', reached: true }], at: 0 };
  expect(beginReview(plug, long)).toBeNull();
  expect(asked).toEqual([]);
  // another market has nothing to tell, and closing all of a trade never tells it
  beginReview(plug, { ...long, market: 'BTC-PERP' } as Draft);
  beginReview(plug, { do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
  expect(asked).toHaveLength(2);
});
test('nothing is asked while somebody only looks at another account', () => {
  expect(beginReview({ ...plug, mode: 'watching' }, long)).toBeNull();
  expect(asked).toEqual([]);
});
