/**
 * Whether the account that stands in trading is a copy of somebody's. A copy is everything while it stands: the total, its line and what it is made of are
 * those that the copied account has at the exchange, to the cent. What the person has themselves lies beside it (`aside`), and is in no sum.
 */
import type { Known } from '../../plug';
import * as account from '../account';
import { here } from '../play';
import { owner, venueStatus } from '../services';
import { has, kept, LOADING, map, type Answer, type Get, type Store } from '../store';

/** Which account our service last said stands here, by the exchange's own name for it. */
export interface Which {
  readonly account: string;
  readonly copy: boolean;
  /** The deposits that arrived on another account of theirs here, by the exchange's own names. Null: our service doesn't say it. */
  readonly paidElsewhere: readonly string[] | null;
  /** When the copied account was read at its own exchange. Absent: this is no copy. */
  readonly readAt?: number;
}
let which: Store<Known<Which>> | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksWhich = (one: Store<Known<Which>>): void => void (which = one);

/** Said by the exchange itself, and true for as long as the page is open: while it is silent, the last whole sum still has to know what it was made of. */
let practice = false;

/** Before this is known no sum stands: with the person's own wallet in it, it would be the total of nobody. */
export const copyStands = (get: Get): Answer<boolean> => map(whichStands(get), (one) => one?.copy ?? false);

/** Until when its past is another exchange's record. Null: this is no copy, or nobody knows right now. */
export function copyReadAt(get: Get): number | null {
  const now = whichStands(get);
  return has(now) ? (now.value?.readAt ?? null) : null;
}

/** Null: nobody can copy an account there, so there is only ever this one. */
function whichStands(get: Get): Answer<Which | null> {
  const { up } = get(venueStatus);
  if (up) practice = up.venue.practice === true;
  // only play money can be a copy, so nobody else is asked for it, and nothing is ever copied into the account of a browser
  if (!practice || which === null || get(here)) return { value: null, at: Date.now() };
  const { address } = get(owner);
  if (address === null) return { value: null, at: Date.now() };
  const said = get(which);
  if (said.is === 'unknown') return { missing: 'unread', why: 'Whether this is a copied account can’t be read right now.' };
  if (said.is === 'loading') return LOADING;
  // the exchange can know of another account before our service has said what it is
  const stands = get(account.standing(address));
  return stands !== null && stands !== said.value.account ? LOADING : { value: said.value, at: said.at };
}

const NONE: ReadonlySet<string> = new Set();
/** Months of moves are made from it, so it stays the same one as long as it says the same. */
const transactionsOf = kept(({ names }: { names: string }): ReadonlySet<string> => {
  const all = names.split(/[ :/]/).filter((part) => part.startsWith('0x'));
  return all.length === 0 ? NONE : new Set(all);
});
/**
 * The transactions that paid into trading while another account stood there: the person's own before a copy, or a copy that is gone. The wallet still
 * lists them, and the account that stands there now never will: they arrived all the same. Null: nobody knows right now.
 */
export function paidElsewhere(get: Get): ReadonlySet<string> | null {
  const now = whichStands(get);
  if (!has(now)) return null;
  if (now.value === null) return NONE;
  const names = now.value.paidElsewhere;
  return names && transactionsOf({ names: names.join(' ').toLowerCase() });
}
