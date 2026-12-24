// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { answered, read, type Reading } from './services';

const failed = (retryAfterSeconds?: number): Reading<{ value: number }> => ({
  data: null,
  failure: {
    ok: false,
    reason: 'error',
    status: 503,
    code: 'trade.venue.venue_down',
    message: "The real market's history is on its way.",
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
  },
  at: 0,
});

// Catches: "The exchange can't be reached right now." over a chart that only waits its turn, as every new chart on play money can.
describe('a read that failed', () => {
  it('is still loading when our service says when it comes, and an exchange that is away otherwise', () => {
    expect(answered(failed(2))).toEqual({ missing: 'loading' });
    expect(answered(failed())).toEqual({ missing: 'unread', why: "The exchange can't be reached right now." });
  });

  it('leaves the last good answer standing, and calls it late', () => {
    expect(answered({ ...failed(2), data: { value: 7 }, at: 5 })).toEqual({ value: 7, at: 5, late: true });
  });
});

// Catches: the Money room stopping with "maximum update depth" because the exchange's clock was a little ahead of this computer's: the time of
// that answer was then "now", so every look at it found another one, and the page drew itself without end.
it('stays the same answer while its time still lies ahead of this computer’s clock', async () => {
  const ahead = new Date(Date.now() + 60_000).toISOString();
  const one = read('test-ahead', () => Promise.resolve({ ok: true as const, data: { value: 7, asOf: ahead } }), 60_000);
  const stop = one.watch(() => undefined);
  await vi.waitFor(() => expect(one.read().data).toMatchObject({ value: 7 }));
  const first = one.read();
  expect(first.at).toBeLessThanOrEqual(Date.now());
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5);
  expect(one.read()).toBe(first);
  later.mockRestore();
  stop();
});
