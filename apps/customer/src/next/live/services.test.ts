// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { answered, describedBy, read, type Reading } from './services';
import { LOADING, type Answer, type Store } from './store';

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

// Catches: a wallet of 14,000 dollars told as "TESTUSD has no price", and the total as that much less, because the exchange was silent or closed
// for a moment while the page opened.
it('keeps which dollars the exchange takes while it is closed, and doesn’t guess before it said so', () => {
  type Said = ReturnType<Parameters<typeof describedBy>[0]>;
  let now: Said = LOADING;
  const status: Store<Said> = { read: () => now, watch: () => () => undefined };
  const says = describedBy((get) => get(status));
  const say = (value: object): Answer<unknown> => {
    now = { value: value as Extract<Said, { value: unknown }>['value'], at: 1 };
    return says.read();
  };
  const [closed, open] = [
    { enabled: true, available: false, refusal: { detail: 'Closed for a moment.' } },
    { enabled: true, available: true, deposit: { token: '0xdollar' } },
  ];
  expect(says.read()).toEqual(LOADING);
  expect(say(closed)).toEqual({ missing: 'unread', why: 'Closed for a moment.' });
  expect(say(open)).toEqual({ value: open, at: 1 });
  expect(say(closed)).toEqual({ value: open, at: 1, late: true });
  expect(say({ enabled: false })).toEqual({ value: null, at: 1 });
});
