// @vitest-environment happy-dom
/** Somebody opens Activity before its code is here, on a line that holds it back or drops it. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLate } from './activity-comes';
import * as code from './activity-late';
import { has, live, type Answer } from '../store';

type Late = typeof code;
/** The file on its way. `arrive` and `fail` end the newest request, `asked` counts them. */
function line() {
  const tries: { arrive(): void; fail(): void }[] = [];
  const late = createLate(
    () =>
      new Promise<Late>((resolve, reject) =>
        tries.push({ arrive: () => resolve(code), fail: () => reject(new TypeError('Failed to fetch')) }),
      ),
  );
  const work = vi.fn<(late: Late) => Answer<string>>(() => ({ value: 'the days', at: 1 }));
  const days = () =>
    live(
      () => 'ann',
      (get) => late.needs(get, work),
    );
  return { late, work, days, asked: () => tries.length, newest: () => tries.at(-1)! };
}
const settle = () => vi.advanceTimersByTimeAsync(0);
const DROPPED = { is: 'unknown', why: 'A part of the app didn’t load. Open this again, or reload the page.' };

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

// Catches: a room that says nothing while the file is held back, asks for it twice after a double press, or stays there without it once it is here.
it('says at once that it is loading, asks once however often it is pressed, and goes on by itself', async () => {
  const { late, work, days, asked, newest } = line();
  const [room, search] = [days(), days()];
  const [heard, other] = [vi.fn(), vi.fn()];
  room.watch(heard);
  room.watch(heard);
  search.watch(other);
  void late.ask();
  expect([room.read(), search.read()]).toEqual([{ is: 'loading' }, { is: 'loading' }]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect([asked(), room.read().is, heard.mock.calls.length]).toEqual([1, 'loading', 0]);
  newest().arrive();
  await settle();
  expect([room.read(), search.read()]).toMatchObject([{ value: 'the days' }, { value: 'the days' }]);
  expect([asked(), heard.mock.calls.length, other.mock.calls.length, work.mock.calls.length]).toEqual([1, 2, 1, 2]);
});

// Catches: a page that was left meanwhile being told, or the file asked for again by whoever comes back.
it('tells nobody who has left, and has it for whoever comes back', async () => {
  const { days, asked, newest } = line();
  const [room, heard] = [days(), vi.fn()];
  room.watch(heard)();
  newest().arrive();
  await settle();
  expect(heard).not.toHaveBeenCalled();
  room.watch(heard);
  expect([room.read(), asked()]).toMatchObject([{ value: 'the days' }, 1]);
});

// Catches: a file that never came told as loading for good, a failure that nothing ends, and one that asks for ever by itself.
it('says in plain words that it didn’t load, and the next look asks again', async () => {
  const { days, asked, newest } = line();
  const room = days();
  const leave = room.watch(() => undefined);
  newest().fail();
  await settle();
  expect(room.read()).toEqual(DROPPED);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(asked()).toBe(1);

  leave();
  room.watch(() => undefined);
  await settle();
  expect([asked(), room.read()]).toEqual([2, { is: 'loading' }]);
  newest().arrive();
  await settle();
  expect(room.read()).toMatchObject({ value: 'the days' });
});

// Catches: a room that is drawn anew because it failed, and with that asks again at once, hundreds of times a second while somebody is offline.
it('asks no more than once a second while each try fails', async () => {
  const { days, asked, newest } = line();
  days().watch(() => undefined);
  for (let k = 0; k < 50; k += 1) {
    if (asked() > 0) newest().fail();
    await vi.advanceTimersByTimeAsync(20);
    days().watch(() => undefined);
  }
  expect(asked()).toBeLessThanOrEqual(2);
});

// Catches: the file coming along with the first screen after all, or only once somebody waits for it.
it('comes by itself once the page rests, and not before', async () => {
  const { late, asked, newest } = line();
  late.atRest();
  late.atRest();
  await vi.advanceTimersByTimeAsync(300);
  expect(asked()).toBe(0);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(asked()).toBe(1);
  // it is dropped before anybody looked: the first one who does sees it loading, not a failure of long ago
  newest().fail();
  await vi.advanceTimersByTimeAsync(5_000);
  const asks = late.ask();
  expect(asked()).toBe(2);
  newest().arrive();
  expect(has({ value: await asks, at: 0 })).toBe(true);
  expect(await late.ask()).toBe(code);
});
