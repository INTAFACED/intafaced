import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answeredAgain, watchLink, type LinkEvent } from './feed-link';
import { createPoller, type Fetcher, type Outcome } from './poll';

const down: Outcome<number> = { ok: false, reason: 'unreachable', status: 503 };

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-22T04:00:00Z') }));
afterEach(() => vi.useRealTimers());

describe('the link to the venue', () => {
  // Catches: a desk that wakes with an hour-old price it takes for new: a computer's timers stop while it sleeps, so nothing but the clock on the wall says how long it was away.
  it('says the computer slept when the wall clock ran on without the timers, and only then', () => {
    const told: LinkEvent[] = [];
    answeredAgain();
    const stop = watchLink((event) => told.push(event));
    vi.advanceTimersByTime(60_000);
    expect(told).toEqual([]);
    vi.setSystemTime(Date.now() + 3_600_000);
    vi.advanceTimersByTime(2_500);
    vi.advanceTimersByTime(60_000);
    expect(told).toEqual(['woke']);
    stop();
  });
});

describe('a slow read across an outage', () => {
  const thirtySeconds = (answer: () => Outcome<number>) => {
    const poller = createPoller({ link: watchLink });
    const fetcher = vi.fn<Fetcher<number>>(async () => answer());
    const source = poller.source('tickers', fetcher, { intervalMs: 30_000 });
    const stop = source.subscribe(() => undefined);
    return { source, fetcher, end: () => (stop(), poller.dispose()) };
  };

  // Catches: a watchlist that stays blank for up to four minutes after the venue is back, because its last failed try had pushed the next one that far away.
  it('is tried again as soon as anything else is answered, not when its own long wait ends', async () => {
    let answer: Outcome<number> = down;
    const { source, fetcher, end } = thirtySeconds(() => answer);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(source.getSnapshot().status).toBe('error');
    const tried = fetcher.mock.calls.length;
    answer = { ok: true, data: 7 };
    answeredAgain();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(tried + 1);
    expect(source.getSnapshot()).toMatchObject({ status: 'ready', data: 7 });
    end();
  });

  // Catches: a longer ban from the venue, earned by asking again during the pause it asked for because some other read was answered.
  it('leaves a read alone that the venue asked to slow down', async () => {
    const { fetcher, end } = thirtySeconds(() => ({ ok: false, reason: 'error', status: 429 }));
    await vi.advanceTimersByTimeAsync(10_000);
    answeredAgain();
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    end();
  });

  // Catches: an old price shown as current long past its limit, because its age was judged only when the next try came back, and each failed try puts that further off.
  it('stops being current when its answer is too old, not when the next try fails', async () => {
    let answer: Outcome<number> = { ok: true, data: 5 };
    const { source, end } = thirtySeconds(() => answer);
    await vi.advanceTimersByTimeAsync(1);
    answer = down;
    await vi.advanceTimersByTimeAsync(89_000);
    expect(source.getSnapshot().status).toBe('ready');
    await vi.advanceTimersByTimeAsync(1_100);
    expect(source.getSnapshot().status).toBe('error');
    end();
  });

  // Catches: an hour-old figure shown as current after the lid opens, because the read's timer had stopped with the computer.
  it('is read at once after the computer slept, and its old answer goes when that read fails', async () => {
    let answer: Outcome<number> = { ok: true, data: 5 };
    const { source, end } = thirtySeconds(() => answer);
    await vi.advanceTimersByTimeAsync(2_500);
    vi.setSystemTime(Date.now() + 3_600_000);
    answer = down;
    await vi.advanceTimersByTimeAsync(2_500);
    expect(source.getSnapshot().status).toBe('error');
    end();
  });
});
