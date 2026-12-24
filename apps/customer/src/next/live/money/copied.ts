/**
 * Whether the account that stands in trading is a copy of somebody's. A copy is everything while it stands: the total, its line and what it is made of are
 * those that the copied account has at the exchange, to the cent. What the person has themselves lies beside it (`aside`), and is in no sum.
 */
import type { Known } from '../../plug';
import * as account from '../account';
import { owner, venueStatus } from '../services';
import { LOADING, type Answer, type Get, type Store } from '../store';

/** Which account our service last said stands here, by the exchange's own name for it. */
export interface Which {
  readonly account: string;
  readonly copy: boolean;
}
let which: Store<Known<Which>> | null = null;
/** Said once, where the page is put together (`live/index.ts`). */
export const asksWhich = (one: Store<Known<Which>>): void => void (which = one);

/** Said by the exchange itself, and true for as long as the page is open: while it is silent, the last whole sum still has to know what it was made of. */
let practice = false;

/** Before this is known no sum stands: with the person's own wallet in it, it would be the total of nobody. */
export function copyStands(get: Get): Answer<boolean> {
  const { up } = get(venueStatus);
  if (up) practice = up.venue.practice === true;
  // only play money can be a copy, so nobody else is asked for it
  if (!practice || which === null) return { value: false, at: Date.now() };
  const { address } = get(owner);
  if (address === null) return { value: false, at: Date.now() };
  const said = get(which);
  if (said.is === 'unknown') return { missing: 'unread', why: 'Whether this is a copied account can’t be read right now.' };
  if (said.is === 'loading') return LOADING;
  // the exchange can know of another account before our service has said what it is
  const stands = get(account.standing(address));
  return stands !== null && stands !== said.value.account ? LOADING : { value: said.value.copy, at: said.at };
}
