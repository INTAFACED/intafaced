import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lentTurn, TURN } from './lent-turn';

type Heard = (e: { key: string; newValue: string }) => void;
let heard: Set<Heard>, said: string[];
/** What another page of this address writes. */
const word = (newValue: string): void => [...heard].forEach((tell) => tell({ key: TURN, newValue }));
beforeEach(() => {
  heard = new Set();
  said = [];
  vi.stubGlobal('addEventListener', (_: string, f: Heard) => heard.add(f));
  vi.stubGlobal('removeEventListener', (_: string, f: Heard) => heard.delete(f));
  vi.stubGlobal('localStorage', { setItem: (_: string, v: string) => said.push(v) });
});
afterEach(() => vi.unstubAllGlobals());

/** Chrome's own turn, which a page out of sight gets only once it is seen. */
function held() {
  let see = (): void => undefined;
  const seen = new Promise<void>((r) => (see = r));
  return { see: () => see(), locks: { request: <T>(_: string, callback: () => Promise<T>) => seen.then(callback) } };
}
const asked = (): string => said[0]?.replace('wants ', '') ?? '';

// Catches: a signed-in person whose desk stays empty behind the film, because the page waits for a turn it can't get; and one that renews before it is lent.
it('renews out of sight only in the turn the film lends, and gives it back', async () => {
  const { locks } = held(),
    work = vi.fn(async () => 'in');
  const all = lentTurn(locks).request('turn', work);
  word('yours somebody-else');
  await Promise.resolve();
  expect(work).not.toHaveBeenCalled();
  word(`yours ${asked()}`);
  expect(await all).toBe('in');
  await vi.waitFor(() => expect(said).toEqual([`wants ${asked()}`, `done ${asked()}`]));
});

// Catches: the sign-in renewed twice, once in the lent turn and once in its own, when the page is seen: the second would end the first.
it('works once, however many turns come', async () => {
  const { see, locks } = held(),
    work = vi.fn(async () => 'in');
  const all = lentTurn(locks).request('turn', work);
  word(`yours ${asked()}`);
  see();
  word(`yours ${asked()}`);
  await all;
  await new Promise((r) => setTimeout(r));
  expect(work).toHaveBeenCalledTimes(1);
  expect(heard.size).toBe(0);
});

it('takes its own turn once it is seen, where nobody lends one', async () => {
  const { see, locks } = held(),
    work = vi.fn(async () => 'in');
  const all = lentTurn(locks).request('turn', work);
  see();
  expect(await all).toBe('in');
  expect(work).toHaveBeenCalledTimes(1);
});

it('tells a failure, and gives the turn back all the same', async () => {
  const all = lentTurn(held().locks).request('turn', () => Promise.reject(new Error('no answer')));
  word(`yours ${asked()}`);
  await expect(all).rejects.toThrow('no answer');
  await vi.waitFor(() => expect(said.at(-1)).toBe(`done ${asked()}`));
});
