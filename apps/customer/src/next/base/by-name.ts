/**
 * What of the wallet can be paid to somebody by name although the network's own coin is missing there. A payment by name needs none of it, every other
 * move does, and an address only where People pay doesn't pay it (`PayNow.addresses`). Only for telling it: `Place.mayLeave` stays what can go anywhere, and a payment asks its own service.
 */
import { noBetter } from './cents.ts';
import type { Dec, Known } from '../plug.ts';
import type { Place, Stuck } from '../plug/money.ts';
import type { PayNow } from '../plug/pay.ts';
import { cmp, min, sub } from './dec.ts';

/** A read that comes a little late is still of now. */
const LATE_MS = 60_000;
/** So much the cents of a place can be apart by rounding alone (`Place`). */
const ROUNDED = '0.03';
export interface ByName {
  /** In whole cents, rounded down: nobody is promised a cent that isn't there. */
  readonly amount: Dec;
  /** The same as a part of the place, so that all parts come to its sum: mostly the same, and never more than three cents over it. */
  readonly part: Dec;
  /** Where the network's coin is needed all the same. */
  readonly needs: string;
  /** What still waits for that coin, as `Place.stuck` has it. */
  readonly stuck: readonly Stuck[];
}
/** Null: nothing of it waits for the network's coin alone, or nobody can say right now that it can be paid. */
export function byNameIn(p: Pick<Place, 'read' | 'at' | 'stuck'>, pay: Known<PayNow>): ByName | null {
  if (!('value' in pay) || pay.value.off || pay.value.most === null || p.read === 'unknown') return null;
  const { most, saved, chainId } = pay.value,
    // What its savings add lies in another place, and is told there. Where nobody can say how much that is, `most` is without it already.
    here = sub(most, saved ?? '0'),
    now = Date.now(),
    late = (is: string, at: number): boolean => is === 'old' && now - at >= LATE_MS;
  if (late(pay.is, pay.at) || late(p.read, p.at)) return null;
  for (const [i, one] of p.stuck.entries())
    for (const [k, x] of (one.parts ?? []).entries()) {
      if (!x.lacks || x.lacks.chainId !== chainId) continue;
      const amount = min(noBetter(min(here, x.lacks.dollars)), x.amount);
      if (cmp(amount, '0') <= 0) return null;
      const over = sub(x.amount, amount),
        // what rounding leaves is no money that waits for anything
        rest = cmp(over, ROUNDED) <= 0 && cmp(here, x.lacks.dollars) >= 0 ? '0' : over,
        part = sub(x.amount, rest),
        parts = one.parts!.flatMap((y, n) => (n !== k ? [y] : cmp(rest, '0') > 0 ? [{ ...y, amount: rest }] : [])),
        left = sub(one.amount, part);
      return {
        amount,
        part,
        needs: `${pay.value.addresses ? 'Moving it between your own places' : 'Sending to an address, or moving it,'} needs ${x.lacks.coin} on ${x.lacks.network}`,
        stuck: p.stuck.flatMap((y, n) => (n !== i ? [y] : cmp(left, '0') > 0 ? [{ ...y, amount: left, parts }] : [])),
      };
    }
  return null;
}
