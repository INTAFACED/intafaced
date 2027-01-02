/**
 * Whether the account that stands in trading is a copy of somebody's. A copy is everything while it stands: the total, its line and what it is made of are
 * those that the copied account has at the exchange, to the cent. What the person has themselves lies beside it (`aside`), and is in no sum.
 */
import type { Known } from '../../plug';
import * as account from '../account';
import { ACCOUNT_COPY_GET } from '@intafaced/contracts/trade-account-copy-procedures';
import { api, owner, venueStatus } from '../services';
import { has, kept, lensNow, LOADING, map, perKey, type Answer, type Get, type Store } from '../store';
import { connectedAs, mine } from './reads';

/** Which account our service last said stands here, by the exchange's own name for it. */
export interface Which {
  readonly account: string;
  readonly copy: boolean;
  /** The deposits that arrived on another account of theirs here, by the exchange's own names. Null: our service doesn't say it. */
  readonly paidElsewhere: readonly string[] | null;
  /** When the copied account was read at its own exchange. Absent: this is no copy. */
  readonly readAt?: number;
}
/** Null: the wallet isn't connected for trading, so nothing of its account is here, and no copy either. */
let which: Store<Known<Which | null>> | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksWhich = (one: Store<Known<Which | null>>): void => void (which = one);

/** Said by the exchange itself, and true for as long as the page is open: while it is silent, the last whole sum still has to know what it was made of. */
let practice = false;

/** What a list and a total say that go on without knowing it, without the full stop. */
export const COPY_UNREAD = 'Whether this is a copied account couldn’t be read';
/** Before this is known no sum stands: with the person's own wallet in it, it would be the total of nobody. */
export const copyStands = (get: Get): Answer<boolean> => map(whichStands(get), (one) => one?.copy ?? false);

/** Until when its past is another exchange's record. Null: this is no copy, or nobody knows right now. */
export function copyReadAt(get: Get): number | null {
  const now = whichStands(get);
  return has(now) ? (now.value?.readAt ?? null) : null;
}

/** Null: nobody can copy an account there, so there is only ever this one. Or the wallet isn't connected for trading, and then none can stand here. */
function whichStands(get: Get): Answer<Which | null> {
  const { up } = get(venueStatus);
  if (up) practice = up.venue.practice === true;
  // only play money can be a copy, so nobody else is asked for it
  if (!practice || which === null) return { value: null, at: Date.now() };
  const { address } = get(owner);
  if (address === null) return { value: null, at: Date.now() };
  if (lensNow() !== null) return ofAnother(get, address);
  const said = get(which);
  if (said.is === 'unknown') return { missing: 'unread', why: `${COPY_UNREAD}.` };
  if (said.is === 'loading') return LOADING;
  // the exchange can know of another account before our service has said what it is
  const stands = get(account.standing(address));
  return stands !== null && stands !== said.value?.account ? LOADING : { value: said.value, at: said.at };
}

const copyOf = perKey((address) =>
  mine(`money-copy-of:${address}`, (signal) => api.read().call(ACCOUNT_COPY_GET, { owner: address }, { signal }), 60_000),
);
/** The same of a wallet of theirs that isn't the open one, which nobody presses anything on. One that was never connected has no account to ask for. */
function ofAnother(get: Get, address: string): Answer<Which | null> {
  const connected = connectedAs(get, address);
  if (!has(connected)) return connected.missing === 'loading' ? LOADING : { missing: 'unread', why: `${COPY_UNREAD}.` };
  if (connected.value === 'off') return { missing: 'unread', why: `${COPY_UNREAD}.`, unconnected: true };
  const stands = get(account.standing(address));
  // the exchange can have answered for it before the list of them was read again
  if (connected.value === 'never' && stands === null) return { value: null, at: connected.at };
  const said = copyOf(address)(get);
  if (!has(said)) return said.missing === 'loading' ? LOADING : { missing: 'unread', why: `${COPY_UNREAD}.` };
  const { stands: account_, copy, paidElsewhere } = said.value;
  if (stands !== null && stands !== account_) return LOADING;
  const readAt = copy ? { readAt: Date.parse(copy.at) } : {};
  return { value: { account: account_, copy: copy !== null, paidElsewhere: paidElsewhere ?? null, ...readAt }, at: said.at };
}

/** The wallet isn't connected for trading, so no account of it will ever answer here: what is kept for an account is then none, and nothing to wait for. */
export function isUnconnected(get: Get): boolean {
  const now = whichStands(get);
  return practice && which !== null && get(owner).address !== null && has(now) && now.value === null;
}

/** Another account of theirs may have stood here before, and our service still lists what was withdrawn from that one. Only play money can have several. */
export function mayHaveOthers(get: Get): boolean {
  const now = whichStands(get);
  return practice && has(now) && now.value !== null;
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
