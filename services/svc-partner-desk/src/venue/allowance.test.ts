import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GroupRoom } from './allowance.js';

beforeEach(() => void vi.useFakeTimers({ toFake: ['performance'] }));
afterEach(() => void vi.useRealTimers());

const orders = (room: GroupRoom, group: string, others = true): number => {
  let went = 0;
  while (room.take(group, 10, others).ok) went += 1;
  return went;
};

it('a busy group never takes the whole minute, two share it, and after a minute the one that is left has more again', () => {
  const room = new GroupRoom(400, 64);
  expect(orders(room, 'busy')).toBe(30);
  // The other one comes late in that minute and its first orders go at once.
  expect(room.take('quiet', 10, true).ok).toBe(true);
  expect(orders(room, 'quiet')).toBe(19);
  expect(room.take('busy', 10, true)).toEqual({ ok: false, retryInMs: 60_000 });
  vi.advanceTimersByTime(60_000);
  expect(orders(room, 'busy')).toBe(30);
  // The only group there is has all of it.
  expect(orders(new GroupRoom(400, 64), 'only', false)).toBe(40);
});

it('a step counts with what it did cost, and every group gets one step however many ask', () => {
  const room = new GroupRoom(400, 64);
  const taken = room.take('a', 300, true);
  expect(room.take('a', 10, true).ok).toBe(false);
  if (taken.ok) taken.cost(20);
  expect(room.take('a', 10, true).ok).toBe(true);
  for (let n = 0; n < 100; n += 1) expect(room.take(`group ${n}`, 64, true).ok).toBe(true);
});
