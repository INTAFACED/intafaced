import type { Plug } from '../plug.ts';
import { isZero } from './dec.ts';
import { NOT_YET } from './known.ts';
import { useLive, usePart } from './use-live.ts';

/** Nobody is signed in, so nobody can know whether they ever ordered. They get the easy first order, as somebody who never did. */
export function useStranger(p: Plug, check = true): boolean {
  const visits = usePart(check ? p.who : NOT_YET, (who) => who.as === 'visitor');
  return visits.is === 'known' && visits.value;
}

/** Proven to have never placed an order. An account that is unread, old or only lent proves nothing, and then this is false. */
export function useNeverOrdered(p: Plug, check = true): boolean {
  const person = usePart(check ? p.who : NOT_YET, (who) => who.as === 'person');
  // A borrowed account can already have positions, orders and fills. The venue
  // knows which orders the person placed, even on an account they set aside.
  const own = usePart(check && p.mode === 'practice' ? p.account : NOT_YET, (account) => account.hasPlacedOrder ?? null);
  const signedIn = person.is === 'known' && person.value;
  const history = signedIn && (p.mode !== 'practice' || (own.is === 'known' && own.value === null));
  const flat = usePart(history ? p.positions : NOT_YET, (positions) => positions.length === 0);
  const empty = usePart(history ? p.fills : NOT_YET, (fills) => fills.length === 0);
  const unfilled = usePart(history && p.past ? p.past : NOT_YET, (past) =>
    past.every((one) => one.ended !== 'filled' && typeof one.order.filled === 'string' && isZero(one.order.filled)),
  );
  // The fast lists cover only seven days and the last hundred orders. A new device
  // must also see a fresh answer from the exchange going back to the first fill.
  const recentEmpty = history && [flat, empty, unfilled].every((fact) => fact.is === 'known' && fact.value);
  const traded = useLive(recentEmpty ? (p.money?.hasTraded ?? NOT_YET) : NOT_YET);
  return (signedIn && own.is === 'known' && own.value === false) || (recentEmpty && traded.is === 'known' && traded.value === false);
}
