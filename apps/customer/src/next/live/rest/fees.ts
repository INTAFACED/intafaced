import { coinName } from '@intafaced/contracts/coin-name';
import { centsNear, sharedCents } from '../../base/cents.ts';
import { add, dec, str, sumOf, times, ZERO } from '../../../data/decimal';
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
  ['shops', 'Shops'],
  ['the network', 'Network'],
] as const satisfies readonly (readonly [Paid['for'], string])[];
/**
 * All of them to the nearest cent, and what each kind has of it, below zero as everywhere. The lines always come to the sum above
 * them: the largest kind takes the cent that is left over. A kind that comes to no cent has no line.
 */
export function inCents(paid: readonly Pick<Paid, 'for' | 'fee'>[]): { fees: Dec; lines: { words: string; amount: Dec }[] } {
  const kinds = KINDS.map(([kind, words]) => {
    const exact = sumOf(paid.flatMap((one) => (one.for === kind ? [-(dec(one.fee) ?? ZERO)] : [])));
    return { words, of: exact };
  });
  const fees = centsNear(sumOf(kinds.map((one) => one.of)));
  // none is above zero, so the largest is the least
  const largest = kinds.reduce((most, one) => (one.of < most ? one.of : most), ZERO);
  const cents = sharedCents(
    kinds.map(({ of }) => ({ of, last: of === largest ? 0 : 1 })),
    fees,
  );
  const lines = kinds.map(({ words }, i) => ({ words, amount: cents[i]! }));
  return { fees: str(fees), lines: lines.flatMap((one) => (one.amount === ZERO ? [] : [{ ...one, amount: str(one.amount) }])) };
}
