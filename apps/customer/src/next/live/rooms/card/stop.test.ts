import { expect, it, vi } from 'vitest';
import { sharedCardsStop } from './stop.ts';

const card = (state: string, sharedWith: string | null) => ({ state, sharedWith });
function stop({ cards = [card('ready', 'rio')], ended = 1, runs = ['people-pay'], fails = false } = {}) {
  const scopedRest = vi.fn(async (_: string, path: string) =>
    fails ? { ok: false } : { ok: true, data: path.endsWith('end-shared') ? { ended } : { cards } },
  );
  const entry = sharedCardsStop({
    api: () => ({ scopedRest }) as never,
    userId: { read: () => 'me' },
    runs: { read: () => ({ is: 'known', value: runs.map((name) => ({ name })), at: 0 }) },
  });
  return { entry, scopedRest };
}

// Catches: a shared card that goes on paying after "Stop everything", and a press that says so although nobody answered.
it('ends every shared card in the one press, and never says it did when no answer came', async () => {
  const { entry, scopedRest } = stop();
  expect(entry.says()).toHaveLength(1);
  expect(await entry.run()).toContain('pay nothing more here');
  expect(scopedRest).toHaveBeenLastCalledWith('people-pay', '/v1/cards/end-shared', expect.anything(), { method: 'POST' });
  await expect(stop({ fails: true }).entry.run()).rejects.toThrow();
});
it('says nothing to whoever shares none', async () => {
  const { entry } = stop({ cards: [card('ready', null), card('ended', 'rio')], ended: 0 });
  entry.says();
  await vi.waitFor(() => expect(entry.says()).toEqual([]));
  expect(await entry.run()).toBeNull();
  const away = stop({ runs: ['bank'] });
  expect(await away.entry.run()).toBeNull();
  expect(away.scopedRest).not.toHaveBeenCalled();
});
