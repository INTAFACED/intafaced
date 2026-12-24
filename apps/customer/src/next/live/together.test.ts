import { describe, expect, it, vi } from 'vitest';
import { together } from './together';

const setUp = (known: readonly string[], most = 40) => {
  const ask = vi.fn(
    async (names: readonly string[], _signal: AbortSignal): Promise<ReadonlyMap<string, string> | null> =>
      new Map(names.filter((n) => known.includes(n)).map((n) => [n, `${n}!`])),
  );
  const alone = vi.fn(async (name: string, _signal: AbortSignal) => `${name} alone`);
  return { ask, alone, read: together(ask, alone, most) };
};
const on = () => new AbortController().signal;

describe('reads that go out as one question', () => {
  // Catches: one market's prices given to another, or a market that the one answer leaves out shown as if it had none.
  it('gives everybody their own part, and asks alone for what the answer leaves out', async () => {
    const { ask, alone, read } = setUp(['BTC', 'ETH']);
    expect(await Promise.all(['ETH', 'NEW', 'BTC', 'ETH'].map((name) => read(name, on())))).toEqual(['ETH!', 'NEW alone', 'BTC!', 'ETH!']);
    expect(ask.mock.calls.map(([names]) => names)).toEqual([['ETH', 'NEW', 'BTC']]);
    expect(alone.mock.calls.map(([name]) => name)).toEqual(['NEW']);
    expect(await read('BTC', on())).toBe('BTC!');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  // Catches: every figure of the past missing for a whole version, because the service doesn't know the one question yet.
  it('asks alone for all of them when there is no answer', async () => {
    const { ask, read } = setUp(['A', 'B']);
    ask.mockResolvedValueOnce(null);
    expect(await Promise.all(['A', 'B'].map((name) => read(name, on())))).toEqual(['A alone', 'B alone']);
  });

  it('never names more in one question than it may', async () => {
    const { ask, read } = setUp(['A', 'B', 'C'], 2);
    expect(await Promise.all(['A', 'B', 'C'].map((name) => read(name, on())))).toEqual(['A!', 'B!', 'C!']);
    expect(ask.mock.calls.map(([names]) => names)).toEqual([['A', 'B'], ['C']]);
  });

  // Catches: one page that is left taking the prices away from the one that is still open.
  it('is only given up once nobody waits for it', async () => {
    const { ask, read } = setUp(['A', 'B']);
    const [left, stays] = [new AbortController(), new AbortController()];
    ask.mockImplementation((names, signal) =>
      signal.aborted ? Promise.reject(new Error('given up')) : Promise.resolve(new Map(names.map((n) => [n, `${n}!`]))),
    );
    const both = [read('A', left.signal), read('B', stays.signal)];
    left.abort();
    expect(await both[1]).toBe('B!');

    const [one, two] = [new AbortController(), new AbortController()];
    let signal: AbortSignal | undefined;
    ask.mockImplementation((_names, given) => {
      signal = given;
      return new Promise(() => undefined);
    });
    void read('A', one.signal);
    void read('B', two.signal);
    await vi.waitFor(() => expect(signal).toBeDefined());
    one.abort();
    expect(signal?.aborted).toBe(false);
    two.abort();
    expect(signal?.aborted).toBe(true);
  });
});
