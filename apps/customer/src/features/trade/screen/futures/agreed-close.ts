import { formatAmount, parseAmount } from '../../../../shared/money';
import { partOf } from '../../venue-api';

export interface CloseNow {
  readonly amount: string;
  /** What it closes of the position as it is now. 100 only when it closes all of it. */
  readonly percent: number;
  /** The position is larger than when this was agreed, so it closes less than that percent of it. */
  readonly grew: boolean;
}

/**
 * How much a close takes now. `held` is what the position was when somebody agreed to it, for a close that waited since: it then never
 * takes more than that percent of what was held, also when the position grew. Null: it is agreed to right now.
 */
export function closeNow({ size, percent, lot, held }: { size: string; percent: number; lot: string; held: string | null }): CloseNow {
  const partIn = (of: string) => (percent === 100 ? of : partOf(of, percent, lot));
  const now = partIn(size);
  if (held === null || parseAmount(held) >= parseAmount(size)) return { amount: now, percent, grew: false };
  const agreed = partOf(partIn(held), 100, lot);
  if (parseAmount(agreed) >= parseAmount(now)) return { amount: now, percent, grew: false };
  const share = (parseAmount(agreed) * 100n) / parseAmount(size);
  return { amount: formatAmount(parseAmount(agreed)), percent: Math.max(1, Number(share)), grew: true };
}

/** The same for an amount in coins: never more than that, and never more than is held. */
export function closeCoins({ size, coins, lot }: { size: string; coins: string; lot: string }): CloseNow {
  if (parseAmount(coins) >= parseAmount(size)) return { amount: size, percent: 100, grew: false };
  const amount = partOf(coins, 100, lot);
  return { amount, percent: Math.max(1, Number((parseAmount(amount) * 100n) / parseAmount(size))), grew: false };
}
