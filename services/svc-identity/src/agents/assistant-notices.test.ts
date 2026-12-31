import { afterEach, expect, it, vi } from 'vitest';
import { followStops } from './assistant-notices.js';

afterEach(() => {
  vi.useRealTimers();
});
it('can boot without trade and closes even when trade comes online during shutdown', async () => {
  vi.useFakeTimers();
  const unsubscribe = vi.fn(async () => {});
  const waiting = vi.fn();
  const second = Promise.withResolvers<{ unsubscribe: typeof unsubscribe }>();
  const connect = vi.fn(() => second.promise).mockRejectedValueOnce(new Error('stream not found'));
  const sub = followStops(connect, waiting);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(waiting).toHaveBeenCalledTimes(1);
  expect(connect).toHaveBeenCalledTimes(2);
  const done = sub.unsubscribe();
  second.resolve({ unsubscribe });
  await done;
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
it('stops retrying when identity closes before trade arrives', async () => {
  vi.useFakeTimers();
  const connect = vi.fn(async () => {
    throw new Error('stream not found');
  });
  const sub = followStops(connect, () => {});
  await vi.advanceTimersByTimeAsync(1);
  await sub.unsubscribe();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(connect).toHaveBeenCalledTimes(1);
});
