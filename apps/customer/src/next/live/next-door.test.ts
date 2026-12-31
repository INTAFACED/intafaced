// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { pagesNextDoor } from '../base/next-door';
import { nextDoor } from './next-door';

// Catches: a lost list of rooms left all three links unavailable until the next half-minute refresh.
it('asks again soon after one lost answer and opens only the rooms the next answer names', async () => {
  vi.useFakeTimers();
  const rooms = [{ name: 'record', page: 'https://record.test' }];
  const fetchRooms = vi.fn().mockRejectedValueOnce(new Error('no answer')).mockResolvedValue(Response.json({ rooms }));
  vi.stubGlobal('fetch', fetchRooms);
  const stop = nextDoor.watch(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(100);
    expect(nextDoor.read().is).toBe('unknown');
    expect(pagesNextDoor(nextDoor).map((one) => one.open)).toEqual([null, null, null]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(nextDoor.read()).toMatchObject({ is: 'known', value: rooms });
    expect(pagesNextDoor(nextDoor).map((one) => one.name)).toEqual(['record']);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(fetchRooms).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
