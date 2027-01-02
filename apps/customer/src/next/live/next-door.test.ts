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

// Catches: a room that is down and one that was never here told apart by nobody, and a lost list taken for "nothing is down".
it('says which rooms belong here and don’t answer, and nothing while the list can’t be read', async () => {
  vi.useFakeTimers();
  const answers = vi.fn().mockRejectedValueOnce(new Error('no answer'));
  answers.mockImplementation(async () => Response.json({ rooms: [{ name: 'lab' }], away: ['savings', 7] }));
  vi.stubGlobal('fetch', answers);
  // A page of its own: the one before has read the list already.
  vi.resetModules();
  const { awayNextDoor, nextDoor } = await import('./next-door');
  const stop = nextDoor.watch(() => undefined);
  try {
    await vi.advanceTimersByTimeAsync(100);
    expect(awayNextDoor.read()).toBeNull();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(awayNextDoor.read()).toEqual(['savings']);
    // Catches: a gap for a room that was never here, or none for one that was, because one look at the list got lost.
    answers.mockRejectedValue(new Error('no answer'));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(awayNextDoor.read()).toEqual(['lab', 'savings']);
  } finally {
    stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
