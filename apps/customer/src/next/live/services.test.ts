// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answered, describedBy, read, TIME_ALONE_MS, type Reading } from './services';
import { derive, LOADING, type Answer, type Store } from './store';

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

describe('an answer that says the same figures with a newer time', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const SECOND = 1_000;
  const FRAME = 17;
  const LATEST = 50;
  /** What an exchange says each second: its figure, or no answer. */
  const said = (key: string) => {
    const now = { value: 7, down: false };
    const load = () =>
      Promise.resolve(
        now.down
          ? { ok: false as const, reason: 'error' as const, status: 503, code: 'x', message: 'No answer.' }
          : { ok: true as const, data: { value: now.value, asOf: new Date().toISOString() } },
      );
    return { now, one: read(key, load, SECOND) };
  };

  // Catches: an open page that works out every figure again several times a second although none of them changed.
  it('wakes the page seldom, for all of them at once', async () => {
    vi.useFakeTimers();
    const [a, b] = [said('test-time-a'), said('test-time-b')];
    let worked = 0;
    const both = derive((get) => {
      worked += 1;
      return [get(a.one).at, get(b.one).at];
    });
    const stop = both.watch(() => undefined);
    await vi.advanceTimersByTimeAsync(TIME_ALONE_MS);
    worked = 0;
    await vi.advanceTimersByTimeAsync(3 * TIME_ALONE_MS);
    expect(worked).toBeGreaterThanOrEqual(2);
    expect(worked).toBeLessThanOrEqual(3);
    stop();
  });

  // Catches: a good order refused because the time of a price was held back, and a new price or a silent exchange told late.
  it('still gives the exact time to whoever asks, and a new figure or a failure with the next frame', async () => {
    vi.useFakeTimers();
    const { now, one } = said('test-time-c');
    const heard: [number | undefined, boolean][] = [];
    const stop = one.watch(() => {
      const { data, failure } = one.read();
      heard.push([(data as { value: number } | null)?.value, failure !== null]);
    });
    await vi.advanceTimersByTimeAsync(4.5 * SECOND);
    expect(heard).toHaveLength(1);
    expect(Date.now() - one.read().at).toBeLessThanOrEqual(SECOND);

    now.value = 8;
    await vi.advanceTimersByTimeAsync(0.5 * SECOND);
    expect(one.read().data).toMatchObject({ value: 8 });
    await vi.advanceTimersByTimeAsync(FRAME);
    expect(heard.slice(1)).toEqual([[8, false]]);

    now.down = true;
    await vi.advanceTimersByTimeAsync(SECOND);
    expect(heard.slice(2)).toEqual([[8, true]]);
    stop();
  });

  // Catches: an account whose five answers come together and make the page do every sum five times, and a window nobody sees that never hears them.
  it.each(['with frames', 'without any frame'])('wakes the page once for answers that come together, %s', async (how) => {
    vi.useFakeTimers();
    if (how === 'without any frame') vi.stubGlobal('requestAnimationFrame', () => 0);
    const many = [1, 2, 3, 4, 5].map((at) => said(`test-together-${how}-${at}`));
    let worked = 0;
    const sum = derive((get) => {
      worked += 1;
      return many.reduce((all, { one }) => all + ((get(one).data as { value: number } | null)?.value ?? 0), 0);
    });
    const heard = vi.fn(() => sum.read());
    const stop = sum.watch(heard);
    await vi.advanceTimersByTimeAsync(0.5 * SECOND);
    heard.mockClear();
    worked = 0;
    for (const { now } of many) now.value = 10;
    await vi.advanceTimersByTimeAsync(0.5 * SECOND + LATEST);
    expect(heard.mock.results.map(({ value }) => value as number)).toEqual([50]);
    expect(worked).toBe(1);
    stop();
  });

  it('tells nobody who has left', async () => {
    vi.useFakeTimers();
    const heard = vi.fn();
    const stop = said('test-time-d').one.watch(heard);
    await vi.advanceTimersByTimeAsync(3 * SECOND);
    heard.mockClear();
    stop();
    await vi.advanceTimersByTimeAsync(2 * TIME_ALONE_MS);
    expect(heard).not.toHaveBeenCalled();
  });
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
