/** What is owed, in the bar of all their money. A debt is no part of a whole, so it is taken off the parts it stands on. */
import { add, cmp } from '../../base/dec.ts';
import type { Dec } from '../../plug.ts';

interface Part {
  readonly id: string;
  name: string;
  amount: Dec;
  leaves?: Dec;
}
/**
 * `owed`: below zero. First off the coins behind it, and what those don't carry, because they fell or nobody knows their price, off the dollars there: they
 * came from the loan. So the parts always come to what is theirs. All of the dollars may still leave, and that is said beside them.
 */
export function takeOff(owed: Dec, where: string, all: Part[]): void {
  const there = all.filter(({ id }) => id === where || id.startsWith(`${where}-`));
  const coins = there.filter(({ id }) => id.startsWith(`${where}-coins-`)),
    free = there.filter(({ id }) => id === where);
  let rest = owed;
  for (const part of new Set([...coins, ...free, ...there])) {
    if (cmp(rest, '0') >= 0) return;
    if (cmp(part.amount, '0') <= 0) continue;
    const left = add(part.amount, rest),
      whole = cmp(left, '0') < 0;
    if (free.includes(part)) part.leaves ??= part.amount;
    part.name = coins.includes(part) ? 'Coins less your loan' : 'Dollars less your loan';
    rest = whole ? left : '0';
    part.amount = whole ? '0' : left;
  }
}
