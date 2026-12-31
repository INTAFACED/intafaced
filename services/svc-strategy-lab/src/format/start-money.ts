import { parseAmount } from '@intafaced/money-math';

/** Why no test can begin with this much money. Null: it can. Asked when an idea is read, so that nobody says yes to it first, and again by the test. */
export function whyNoStart(money: string): string | null {
  if (parseAmount(money) < parseAmount('10')) return 'start with at least $10: the venue takes no smaller order';
  if (parseAmount(money) > parseAmount('1000000000')) return 'at most $1,000,000,000: no market here would take more';
  return null;
}
