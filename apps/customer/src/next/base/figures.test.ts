import { expect, test, vi } from 'vitest';
import type { Known, Live, Plug } from '../plug';
import { figuresRead } from './figures';

const partial = <T>(some: Partial<T>): T => some as T;
const told = () => {
  let now: Known<unknown> = { is: 'loading' };
  const all = new Set<() => void>();
  return {
    live: { read: () => now, watch: (f) => (all.add(f), () => void all.delete(f)) } as Live<unknown>,
    all,
    say(): void {
      now = { is: 'known', value: null, at: 0 };
      for (const f of [...all]) f();
    },
  };
};

test('a Home that is built behind the desk waits for the account of whoever is signed in, and a visitor’s doesn’t', async () => {
  const [quotes, account] = [told(), told()],
    plug = partial<Plug>({ quotes: quotes.live as Plug['quotes'], account: account.live as Plug['account'] }),
    [mine, visitor] = [vi.fn(), vi.fn()],
    over = new AbortController();
  void figuresRead(plug, 60_000, over.signal, true).then(mine);
  void figuresRead(plug, 60_000, over.signal, false).then(visitor);
  quotes.say();
  await Promise.resolve();
  expect([mine, visitor].map((f) => f.mock.calls.length)).toEqual([0, 1]);
  account.say();
  await Promise.resolve();
  expect(mine).toHaveBeenCalledOnce();
  // Nobody goes on asking.
  expect(quotes.all.size + account.all.size).toBe(0);
});
