/** What each step between the trader's result and the follower's took or spared, in cents: once for the bars on the screen and for the words that are copied. */
import { formatAmount, parseAmount } from '@intafaced/money-math';
import { centsDown, centsTo } from '@intafaced/money-math/cents';

interface Way<S> {
  readonly steps: readonly S[];
  readonly money: string;
  /** What copying them one to one would have left, and what is left after all steps. Null: nobody knows, and then the steps stay as they are. */
  readonly began: string | null;
  readonly left: string | null;
}
/**
 * From the trader's result, as it is written, the steps lead exactly to the follower's. Steps that aren't all of the way have no sum: then each is cut by
 * itself, a cost away from nothing and a gain toward it. Less than a cent is "0".
 */
export function stepsInCents<S extends { readonly amount: string }>({ steps, money, began, left }: Way<S>): readonly S[] {
  if (left === null || began === null) return steps;
  const amounts = steps.map((one) => parseAmount(one.amount));
  const made = (of: string): bigint => centsDown(parseAmount(of) - parseAmount(money));
  const whole = made(left) - made(began);
  const cents = centsTo(amounts, whole);
  const isAll = cents.reduce((a, b) => a + b, 0n) === whole;
  return steps.map((one, i) => ({ ...one, amount: formatAmount((isAll ? cents[i] : undefined) ?? centsDown(parseAmount(one.amount))) }));
}
