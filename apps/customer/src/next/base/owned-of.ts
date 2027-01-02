import { add, cmp } from './dec.ts';
import { inCents } from './total.ts';
import type { Dec, Holding } from '../plug.ts';

/**
 * What somebody has of one coin: every page that says "You own" takes it from here. What goes from one of their places to another is theirs on the way as
 * well, as in the total. `worth` is in the cents of its lines, and null while one of them has no price.
 */
export function ownedOf(
  holdings: Iterable<Holding>,
  asset: string | undefined,
): { all: readonly Holding[]; amount: Dec; worth: Dec | null } {
  const all = [...holdings].filter((h) => h.asset === asset && cmp(h.amount, '0') > 0),
    worths = all.flatMap((h) => inCents(h) ?? []);
  return { all, amount: add('0', ...all.map((h) => h.amount)), worth: worths.length === all.length ? add('0', ...worths) : null };
}
