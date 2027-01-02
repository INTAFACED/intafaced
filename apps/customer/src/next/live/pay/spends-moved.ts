/** What each transaction of a payment through a partner was, for the list of what moved. In a file of its own, because that list needs nothing else of it. */
import { SPENDS_LIST, type Spend } from '@intafaced/personal-pay-contract';
import { saysOf, WAYS } from '@intafaced/money-contract/ways';
import type { z } from 'zod';
import type { AtPartner, Between, Sold } from '../money/moved';
import { api, read, userId } from '../services';
import { live, LOADING } from '../store';

const EVERY_MS = 10_000;
const minorOf = (value: unknown): bigint | null => (typeof value === 'string' && /^\d{1,15}$/.test(value) ? BigInt(value) : null);
/**
 * Whether whoever is paid has it, as long as they don't: the dollars left the wallet, and a partner pays with them or gave them back. Undefined: they have
 * it, or nobody stands between, and then it arrived with the dollars.
 */
function atPartner({
  way,
  state,
  payee,
  straight,
  sharedBy,
}: Pick<Spend, 'way' | 'state' | 'payee' | 'straight' | 'sharedBy'>): AtPartner | undefined {
  if (state === 'paid' || WAYS[way].partner === null) return undefined;
  if (state === 'returned')
    // Out of somebody else's card it isn't back in this person's wallet.
    return sharedBy === undefined ? { is: 'back', words: saysOf(way, state, payee) } : { is: 'not paid', words: 'Not paid.' };
  if (straight && straight.dollars !== 'there')
    return {
      is: 'not paid',
      words:
        straight.dollars === 'kept'
          ? 'Not paid. The money is with the partner in your name.'
          : 'Not paid. The partner is sending it back to your wallet.',
    };
  if (state === 'unclear') return { is: 'unseen', words: saysOf(way, state, payee) };
  return { is: 'waits', words: saysOf(way, 'held', payee) };
}
/**
 * What whoever is paid gets in their own money, from the terms that the wallet signed: a bank or a shop is paid in that, and the network only knows the
 * dollars. Undefined: they got the dollars themselves. Null: they get nothing, or the terms don't say, so nobody knows an amount.
 */
function getsOf({ way, agreed }: Pick<Spend, 'way' | 'agreed'>, partner: AtPartner | undefined): Sold['gets'] {
  if (way !== 'bill' && !way.startsWith('shop')) return undefined;
  if (partner?.is === 'back' || partner?.is === 'not paid') return null;
  let said: unknown;
  try {
    said = JSON.parse(agreed);
  } catch {
    return null;
  }
  if (typeof said !== 'object' || said === null) return null;
  const { currency, minor, places, bill, charge, tip } = said as Readonly<Record<string, unknown>>;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) return null;
  // A shop abroad gets three parts, in hundredths.
  const parts = (places === 2 ? [bill, charge, tip] : [minor]).map(minorOf),
    sum = parts.reduce((all, one) => (all === null || one === null ? null : all + one), 0n);
  return sum ? { currency, minor: String(sum) } : null;
}
/** `lent`: what others paid with a card of this person's. Under it stands who did. */
export function spentIn(
  spends: readonly Pick<Spend, 'id' | 'way' | 'state' | 'agreed' | 'payee' | 'title' | 'moved' | 'sharedBy' | 'straight'>[],
  lent: z.output<typeof SPENDS_LIST.output>['lent'] = [],
): Between {
  const by: Record<string, Sold> = {};
  for (const spend of spends) {
    const { id, way: kind, payee, title, sharedBy, moved = [] } = spend,
      partner = atPartner(spend),
      gets = getsOf(spend, partner);
    for (const { hash, way } of moved)
      by[hash.toLowerCase()] = {
        did: way === 'out' ? 'paid' : 'came_back',
        who: payee,
        for: payee,
        under: sharedBy === undefined ? title : [title, `@${sharedBy}’s card`].filter(Boolean).join(' · '),
        ...(sharedBy === undefined ? {} : { card: sharedBy }),
        ...(kind === 'bill' || kind === 'card' ? { as: kind } : {}),
        ...(kind === 'pass' ? { opens: `passes/${id}` } : {}),
        ...(way === 'out' && gets !== undefined ? { gets } : {}),
        ...(way === 'out' && partner ? { partner } : {}),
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
