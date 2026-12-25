import { coinName } from '@intafaced/contracts/coin-name';
import { add, compare, dec, roundScaled, str, sub, sumOf, times, ZERO, type Scaled } from '../../../data/decimal';
import type { VenueFill } from '../../../features/trade/venue-api';
import type { Dec, Time } from '../../plug';
import type { Paid } from '../../plug/rest';
import type { Row } from '../money/activity';
import { isDollar } from '../money/past';

/** What a fill cost, in dollars. The exchange takes the fee of a coin somebody buys in that coin: it is worth what the coin was bought at. */
export function feeOfFill(one: VenueFill): Dec | null {
  const [venue, ours, price] = [dec(one.venueFee), dec(one.builderFee ?? '0'), dec(one.price)];
  if (venue === null || ours === null) return null;
  const [cost, asset] = [add(venue, ours), coinName(one.feeAsset)];
  if (cost === ZERO || isDollar(asset)) return str(cost);
  const [base = '', quote = ''] = one.symbol.split('-');
  const priced = price !== null && asset === coinName(base) && isDollar(coinName(quote));
  return priced ? str(times(cost, price)) : null;
}

/** The fees among these lines since a moment. A line that cost nothing isn't one of them; one whose cost nobody knows is. */
export const feesIn = ({ rows, since }: { rows: readonly Row[]; since: Time }): Paid[] =>
  rows.flatMap((one) =>
    one.at < since || (one.cost === ZERO && one.uncounted === null)
      ? []
      : [{ at: one.at, for: one.paidFor, fee: one.uncounted === null ? str(-one.cost) : null, why: one.uncounted }],
  );

const KINDS = [
  ['trading', 'Trading'],
  ['withdrawals', 'Withdrawals'],
  ['the network', 'Network'],
] as const satisfies readonly (readonly [Paid['for'], string])[];
const CENTS = 2;
const size = (value: Scaled): Scaled => (value < ZERO ? -value : value);
/**
 * All of them to the nearest cent, and what each kind has of it, below zero as everywhere. The largest kind takes the cent that rounding each by itself
 * leaves over, so the lines always come to the sum above them. A kind that comes to no cent has no line.
 */
export function inCents(paid: readonly Pick<Paid, 'for' | 'fee'>[]): { fees: Dec; lines: { words: string; amount: Dec }[] } {
  const kinds = KINDS.map(([kind, words]) => {
    const exact = sumOf(paid.flatMap((one) => (one.for === kind ? [-(dec(one.fee) ?? ZERO)] : [])));
    return { words, exact, cents: roundScaled(exact, CENTS) };
  });
  const fees = roundScaled(sumOf(kinds.map((one) => one.exact)), CENTS);
  const over = sub(fees, sumOf(kinds.map((one) => one.cents)));
  const largest = kinds.reduce((most, one) => (compare(size(one.exact), size(most.exact)) > 0 ? one : most));
  const lines = kinds.map((one) => ({ words: one.words, amount: one === largest ? add(one.cents, over) : one.cents }));
  return { fees: str(fees), lines: lines.flatMap((one) => (one.amount === ZERO ? [] : [{ ...one, amount: str(one.amount) }])) };
}
