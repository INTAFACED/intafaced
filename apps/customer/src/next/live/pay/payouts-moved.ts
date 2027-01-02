/** What each transaction of a payout desk was, for whoever paid it and for whoever got it, so that the list of what moved says a firm where the network knows only our contract. */
import { ROOM_MOVED } from '@intafaced/payout-desk-contract/room';
import type { z } from 'zod';
import type { Between, Sold } from '../money/moved';
import { api, read, userId } from '../services';
import { live, LOADING } from '../store';

const EVERY_MS = 10_000;
export function paidOutIn({ received, paid }: z.output<typeof ROOM_MOVED.output>): Between {
  const by: Record<string, Sold> = {};
  for (const { id, firm, title } of received) by[id.split(':')[1]!.toLowerCase()] = { did: 'got_from', who: firm, for: firm, under: title };
  for (const { id, transaction, title, people, firm, back } of paid)
    by[transaction.toLowerCase()] = {
      did: 'paid',
      who: title,
      for: people === 1 ? '1 person' : `${people} people`,
      under: title,
      opens: `payouts/${id}`,
      // What nobody could take comes back in the same transaction, in one piece. Anything else that comes in is what the payout paid to a wallet of their own.
      cameBack: 'Came back from a payout',
      ...(firm === undefined || back === undefined ? {} : { returned: back, comesIn: `Got paid by ${firm}` }),
    };
  return by;
}
let last: { readonly said: string; readonly by: Between } | null = null;
/** The same object while nothing in it changed: the list of every move is made anew from it. */
function steady(by: Between): Between {
  const said = JSON.stringify(by);
  if (last?.said !== said) last = { said, by };
  return last.by;
}
export const paidOut = live<Between>(
  (get) => get(userId) ?? '',
  (get) => {
    const user = get(userId);
    if (user === null) return LOADING;
    const now = get(
      read(
        `next-paid-out:${user}`,
        (signal) => api.read().scopedRest('firm-payouts', ROOM_MOVED.path, ROOM_MOVED.output, { signal }),
        EVERY_MS,
      ),
    );
    return now.data === null ? LOADING : { value: steady(paidOutIn(now.data)), at: now.at };
  },
);
