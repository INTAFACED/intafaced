import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { frozenNow } from './frozen-now';

let shown: boolean | null, answer: boolean | null, user: string;
const again = vi.fn();
const hears = new Set<() => void>();
const say = (is: boolean | null) => {
  shown = is;
  for (const hear of hears) hear();
};
const make = () =>
  frozenNow({
    userId: () => user,
    said: () => shown,
    watch: (hear) => {
      hears.add(hear);
      return () => void hears.delete(hear);
    },
    ask: async () => answer,
    again,
  });
beforeEach(() => {
  vi.useFakeTimers();
  [shown, answer, user] = [null, null, 'TEST one'];
  again.mockClear();
  hears.clear();
});
afterEach(() => void vi.useRealTimers());

// Catches: an account opened again on another device that this page calls frozen from the second press on, for as long as its older answer is kept.
it('an answer of now that says something else has the signs read again, and counts until they have', async () => {
  shown = true;
  answer = false;
  const is = make();
  expect(await is('anew')).toBe(false);
  expect(again).toHaveBeenCalledTimes(1);
  expect([await is(false), await is(true)]).toEqual([false, false]);
  say(false);
  expect(await is(false)).toBe(false);
  // Frozen once more after that: what the signs say counts again.
  say(true);
  expect(await is(false)).toBe(true);
});

it('it counts for that person only, and no longer than such a read takes', async () => {
  shown = true;
  answer = false;
  const is = make();
  await is('anew');
  user = 'TEST two';
  expect(await is(false)).toBe(true);
  user = 'TEST one';
  await is('anew');
  vi.advanceTimersByTime(3_000);
  expect(await is(false)).toBe(true);
});

it('the same answer, or none, has nothing read again', async () => {
  shown = true;
  const is = make();
  for (const said of [true, null]) {
    answer = said;
    expect(await is('anew')).toBe(said);
  }
  expect(again).not.toHaveBeenCalled();
});

it('waits for the first word of the signs, and not for ever', async () => {
  const is = make();
  expect(await is(false)).toBeNull();
  const soon = is(true);
  say(true);
  expect(await soon).toBe(true);
  say(null);
  const never = is(true);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(await never).toBeNull();
  expect(hears.size).toBe(0);
});
