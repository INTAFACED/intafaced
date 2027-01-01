/** What each transaction of a payment through a partner was, for the list of what moved. In a file of its own, because that list needs nothing else of it. */
import { SPENDS_LIST, type Spend } from '@intafaced/personal-pay-contract';
import type { z } from 'zod';
import type { Between, Sold } from '../money/moved';
import { api, read, userId } from '../services';
import { live, LOADING } from '../store';

const EVERY_MS = 10_000;
/** `lent`: what others paid with a card of this person's. Under it stands who did. */
export function spentIn(
  spends: readonly Pick<Spend, 'id' | 'way' | 'payee' | 'title' | 'moved' | 'sharedBy'>[],
  lent: z.output<typeof SPENDS_LIST.output>['lent'] = [],
): Between {
  const by: Record<string, Sold> = {};
  for (const { id, way: kind, payee, title, sharedBy, moved = [] } of spends)
    for (const { hash, way } of moved)
      by[hash.toLowerCase()] = {
        did: way === 'out' ? 'paid' : 'came_back',
        who: payee,
        for: payee,
        under: sharedBy === undefined ? title : [title, `@${sharedBy}’s card`].filter(Boolean).join(' · '),
        ...(sharedBy === undefined ? {} : { card: sharedBy }),
        ...(kind === 'bill' || kind === 'card' ? { as: kind } : {}),
        ...(kind === 'pass' ? { opens: `passes/${id}` } : {}),
      };
  for (const { hash, payee, title, by: who } of lent)
    by[hash.toLowerCase()] = { did: 'paid', who: payee, for: payee, under: [title, who && `@${who}`].filter(Boolean).join(' · ') };
  return by;
}
let last: { readonly said: string; readonly by: Between } | null = null;
/** The same object while nothing in it changed: the list of every move is made anew from it. */
function steady(by: Between): Between {
  const said = JSON.stringify(by);
  if (last?.said !== said) last = { said, by };
  return last.by;
}
export const spent = live<Between>(
  (get) => get(userId) ?? '',
  (get) => {
    const user = get(userId);
    if (user === null) return LOADING;
    const { path, output, method } = SPENDS_LIST;
    const now = get(
      read(`next-spends:${user}`, (signal) => api.read().scopedRest('people-pay', path, output, { method, signal }), EVERY_MS),
    );
    return now.data === null ? LOADING : { value: steady(spentIn(now.data.spends, now.data.lent)), at: now.at };
  },
);
