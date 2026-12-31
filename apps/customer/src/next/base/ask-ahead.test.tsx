// @vitest-environment happy-dom
import { Activity, act, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Plug } from '../plug.ts';
import { askDesk, askNow, useAskAhead, useAskAtHand } from './ask-ahead.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A read that begins to ask with its first listener. */
function asked(): { feed: Live<number>; hears(): number; times(): number; answer(): void } {
  let now: Known<number> = { is: 'loading' },
    times = 0;
  const all = new Set<() => void>();
  return {
    feed: {
      read: () => now,
      watch: (f) => {
        times++;
        all.add(f);
        return () => void all.delete(f);
      },
    },
    hears: () => all.size,
    times: () => times,
    answer: () => {
      now = { is: 'known', value: 1, at: 0 };
      for (const f of all) f();
    },
  };
}
const Chart = ({ feed }: { feed: Live<number> }): JSX.Element => {
  useAskAhead(feed);
  return <i />;
};
const Desk = ({ plug, wants }: { plug: Plug; wants(): Live<number>[] }): JSX.Element => {
  useAskAtHand(plug, wants);
  return <i />;
};
const root = createRoot(document.createElement('div'));
beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await act(async () => root.render(null));
  vi.useRealTimers();
});

// Catches: a chart that begins to ask only once its room is opened, and one that goes on asking for a room nobody looks at.
it('asks once for the chart of a hidden room, and listens no longer than until the answer', async () => {
  const one = asked();
  await act(async () =>
    root.render(
      <Activity mode="hidden">
        <Chart feed={one.feed} />
      </Activity>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect([one.hears(), one.times()]).toEqual([1, 1]);
  one.answer();
  expect(one.hears()).toBe(0);
  await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
  expect(one.times()).toBe(1);
});
it('leaves a chart alone that somebody sees, and gives up on one that never answers', async () => {
  const seen = asked(),
    silent = asked();
  await act(async () =>
    root.render(
      <>
        <Chart feed={seen.feed} />
        <Activity mode="hidden">
          <Chart feed={silent.feed} />
        </Activity>
      </>,
    ),
  );
  await act(async () => void (await vi.advanceTimersByTimeAsync(500)));
  expect([seen.times(), silent.hears()]).toEqual([0, 1]);
  await act(async () => void (await vi.advanceTimersByTimeAsync(6_000)));
  expect(silent.hears()).toBe(0);
});
// Catches: a press that waits for its page to be drawn before the chart asks, and a second question for what is here already.
it('asks at the press, once, and not for what is known', () => {
  const one = asked();
  askNow(one.feed);
  expect([one.hears(), one.times()]).toEqual([1, 1]);
  one.answer();
  expect(one.hears()).toBe(0);
  askNow(one.feed);
  askNow(undefined);
  expect(one.times()).toBe(1);
});
// Catches: the small charts of the desk that asked for their candles only once it stood, and stood last (27 Dec 2026), a Home that asks for them although
// nobody goes to the desk, and a desk of somebody who signed out.
it('asks for what the hidden desk will show when a hand is on the way there, once, and not before', async () => {
  const [plug, other] = [{} as Plug, {} as Plug],
    one = asked(),
    // the prices that say which coins they are came after the desk was built
    shows: Live<number>[] = [];
  await act(async () =>
    root.render(
      <Activity mode="hidden">
        <Desk plug={plug} wants={() => shows} />
      </Activity>,
    ),
  );
  shows.push(one.feed);
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  askDesk(other);
  expect(one.times()).toBe(0);
  askDesk(plug);
  expect([one.hears(), one.times()]).toEqual([1, 1]);
  one.answer();
  askDesk(plug);
  expect([one.hears(), one.times()]).toEqual([0, 1]);
});
