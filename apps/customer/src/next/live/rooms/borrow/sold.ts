/** What the exchange last sold for a loan, out of the moves that Activity lists too (`next-own-moves`). */
import { add, dec, str, sub, ZERO } from '../../../../data/decimal';
import type { Time } from '../../../plug';
import type { BorrowSold } from '../../../plug/rooms/borrow';
import type { Apart } from '../../money/moved';

const WEEK_MS = 7 * 24 * 3_600_000;

/** One moment can take of several coins. An amount that can't be read says nothing, rather than a part of it. */
export function lastSold(moves: readonly Apart[], now: Time): BorrowSold | null {
  const sales = moves.filter((one) => one.with === 'loan' && one.direction === 'out' && one.asset !== 'USDC' && one.debt !== undefined),
    at = Math.max(...sales.map((one) => Date.parse(one.movedAt)));
  if (!sales.length || !(now - at < WEEK_MS)) return null;
  let offLoan = ZERO;
  const coins = new Map<string, typeof ZERO>();
  for (const one of sales) {
    if (Date.parse(one.movedAt) !== at) continue;
    const [amount, debt] = [dec(one.amount), dec(one.debt)];
    if (amount === null || debt === null) return null;
    coins.set(one.asset, add(coins.get(one.asset) ?? ZERO, amount));
    offLoan = sub(offLoan, debt);
  }
  return { at, coins: [...coins].map(([coin, amount]) => ({ coin, amount: str(amount) })), offLoan: str(offLoan) };
}
