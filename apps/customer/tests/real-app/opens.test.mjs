import { describe, expect, it } from 'vitest';
import { opens, PICTURE } from './opens.mjs';

const silence = () => Object.assign(new Error('page.goto: Timeout 5000ms exceeded.'), { name: 'TimeoutError' });

/** A tab whose first pages go as `ways` say: an answer's status, or an error. */
function tab(...ways) {
  const asked = [];
  return {
    asked,
    goto: async (url) => {
      const way = ways[asked.push(url) - 1];
      if (way instanceof Error) throw way;
      return { ok: () => way === 200, status: () => way };
    },
  };
}

describe('opens', () => {
  it('a tab that opens is asked once, for a picture and nothing of the app', async () => {
    const [t, said] = [tab(200), []];
    await expect(opens(t, (s) => said.push(s))).resolves.toBe(t);
    expect(t.asked).toEqual([PICTURE]);
    expect(said).toEqual([]);
  });

  it('a tab that stays silent is asked for the picture again, and each time is told', async () => {
    const [t, said] = [tab(silence(), silence(), 200), []];
    await expect(opens(t, (s) => said.push(s))).resolves.toBe(t);
    expect(t.asked).toEqual([PICTURE, PICTURE, PICTURE]);
    expect(said).toHaveLength(2);
  });

  it('a tab that never opens fails, and so does one that is answered wrongly, at once', async () => {
    const never = tab(silence(), silence(), silence(), silence(), 200);
    await expect(opens(never)).rejects.toThrow('Timeout 5000ms exceeded');
    expect(never.asked).toHaveLength(4);
    const refused = tab(new Error('page.goto: Could not connect to server'), 200);
    await expect(opens(refused)).rejects.toThrow('Could not connect');
    expect(refused.asked).toHaveLength(1);
    await expect(opens(tab(404, 200))).rejects.toThrow('404');
  });
});
