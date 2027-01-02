/** What each transaction of Get paid was, for the list of what moved. In a file of its own, because that list needs nothing else of the room. */
import { MOVED_READ } from '@intafaced/get-paid-contract';
import type { Between, Sold } from '../../money/moved';
import { api, read, userId } from '../../services';
import { live, LOADING } from '../../store';

const EVERY_MS = 10_000;
/** By this name `index.ts` asks for it again after a press of their own. */
const keyOf = (user: string): string => `next-get-paid:${user}:moved`;

let last: { readonly said: string; readonly by: Between } | null = null;
/** The same object while nothing in it changed: the list of every move is made anew from it. */
function steady(by: Between): Between {
  const said = JSON.stringify(by);
  if (last?.said !== said) last = { said, by };
  return last.by;
}
/** By the transaction. One that carried two different things is none of them, so it keeps its address. */
export function soldIn(moved: readonly ({ readonly hash: string } & Sold)[]): Between {
  const by = new Map<string, Sold | null>();
  for (const { hash, did, who, for: what } of moved)
    by.set(hash.toLowerCase(), by.has(hash.toLowerCase()) ? null : { did, who, for: what });
  return Object.fromEntries([...by].flatMap(([hash, one]) => (one === null ? [] : [[hash, one]])));
}
export const sold = live<Between>(
  (get) => get(userId) ?? '',
  (get) => {
    const user = get(userId);
    if (user === null) return LOADING;
    const { path, output, method } = MOVED_READ;
    const now = get(read(keyOf(user), (signal) => api.read().scopedRest('get-paid', path, output, { method, signal }), EVERY_MS));
    return now.data === null ? LOADING : { value: steady(soldIn(now.data.moved)), at: now.at };
  },
);
