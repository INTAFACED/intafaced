/** What each transaction of a payment through a partner was, for the list of what moved. In a file of its own, because that list needs nothing else of it. */
import { BANK_PAY_QUOTE } from '@intafaced/contracts/bank-pay-procedures';
import { SPENDS_LIST, type Spend } from '@intafaced/personal-pay-contract';
import type { z } from 'zod';
import type { Between, Sold } from '../money/moved';
import { api, read, userId } from '../services';
import { live, LOADING } from '../store';

const EVERY_MS = 10_000;
const delivery = BANK_PAY_QUOTE.output.pick({ currency: true, minor: true });
type Listed = Pick<Spend, 'id' | 'way' | 'payee' | 'title' | 'moved' | 'sharedBy'> & Partial<Pick<Spend, 'state' | 'agreed'>>;

/** The wallet reports the dollars sent to the partner. Only a paid bill tells what reached the recipient. */
function billDelivery({ state, agreed }: Listed) {
  if (state !== 'paid' || !agreed) return undefined;
  try {
    return delivery.safeParse(JSON.parse(agreed)).data;
  } catch {
    return undefined;
  }
}

/** `lent`: what others paid with a card of this person's. Under it stands who did. */
export function spentIn(spends: readonly Listed[], lent: z.output<typeof SPENDS_LIST.output>['lent'] = []): Between {
  const by: Record<string, Sold> = {};
  for (const spend of spends) {
    const { id, way: kind, payee, title, sharedBy, moved = [] } = spend;
    for (const { hash, way } of moved)
      by[hash.toLowerCase()] = {
        did: way === 'out' ? 'paid' : 'came_back',
        who: payee,
        for: payee,
        under: sharedBy === undefined ? title : [title, `@${sharedBy}’s card`].filter(Boolean).join(' · '),
        ...(sharedBy === undefined ? {} : { card: sharedBy }),
        ...(kind === 'bill' || kind === 'card' ? { as: kind } : {}),
        ...(kind === 'bill' && way === 'out' ? { bankDelivery: billDelivery(spend) } : {}),
        ...(kind === 'pass' ? { opens: `passes/${id}` } : {}),
      };
  }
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
