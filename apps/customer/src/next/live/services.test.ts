// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { answered, type Reading } from './services';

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
