import { expect, it, vi } from 'vitest';
import { everyStop, type StopsToo } from './every-stop';

const stop = (name: string, run: StopsToo['run'], says: StopsToo['says'] = () => [`${name} stops.`]): StopsToo => ({
  says,
  run,
  unsure: `${name} isn’t surely stopped.`,
});

// Catches: a second way to spend that hangs or fails, and takes the stop of the first one with it, or is never mentioned.
it('stops each of them, and says which one nobody is sure of', async () => {
  const cards = vi.fn(async () => 'Shared cards are ended.'),
    all = everyStop(
      [
        stop('Hangs', () => new Promise(() => undefined)),
        stop('Fails', async () => Promise.reject(new Error('no'))),
        stop('Nothing', async () => null),
        stop('Cards', cards),
      ],
      20,
    );
  expect(await all.run()).toBe('Hangs isn’t surely stopped. Fails isn’t surely stopped. Shared cards are ended.');
  expect(cards).toHaveBeenCalledOnce();
});
it('starts all of them at once', async () => {
  const began: string[] = [];
  let go = (): void => undefined;
  const first = new Promise<void>((resolve) => void (go = resolve)),
    done = everyStop([
      stop('A', async () => (began.push('A'), await first, null)),
      stop('B', async () => (began.push('B'), go(), null)),
    ]).run();
  expect(await done).toBeNull();
  expect(began).toEqual(['A', 'B']);
});
it('can still be pressed when one of them can’t say what it does', () => {
  const broken = stop(
    'Broken',
    async () => null,
    () => {
      throw new Error('no');
    },
  );
  expect(everyStop([broken, stop('Cards', async () => null)]).says()).toEqual(['Broken isn’t surely stopped.', 'Cards stops.']);
});
