/**
 * Whether two counts tell the same months. Coins that no list saw come count at their price of now until something is kept. So for whoever has some no
 * two counts were alike, nothing was ever kept, and whatever came later changed the first month: it began with $27,891.82, and after 100 ETH came at
 * 23:27 with $187,762.21 (the beta, 1 Jan 2027, #22593). What those coins count as is left out here, and how many they are isn't.
 */
import type { KeptMonth } from '@intafaced/contracts/trade-kept-months-procedures';
import { add, dec, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { Months } from './months';

type Next = NonNullable<Months['next']>;
/** Each figure is rounded to its own cent, with other coins in it each time. */
const ROUNDED = dec('0.05')!;
const MONEY = ['in', 'out', 'apart', 'trading', 'coins', 'savings', 'funding', 'fees', 'corrected'] as const;

const worthOf = ({ unseen = [] }: Pick<KeptMonth, 'unseen'>): Scaled =>
  unseen.reduce((sum, { amount, price }) => add(sum, times(dec(amount)!, dec(price)!)), ZERO);
/** What was told beside the sums, and the sums without those coins. */
function partsOf({ opening, months }: Next): { readonly words: string; readonly sums: readonly Scaled[] } {
  const many = ({ unseen = [] }: Pick<KeptMonth, 'unseen'>) => unseen.map(({ asset, amount }) => [asset, amount]);
  const sums = [sub(dec(opening.value)!, worthOf(opening))];
  const words: unknown[] = [[opening.at, opening.made, opening.prices, many(opening)]];
  let before: Pick<KeptMonth, 'unseen'> = opening;
  for (const one of months) {
    sums.push(sub(dec(one.start)!, worthOf(before)), sub(dec(one.end)!, worthOf(one)), ...MONEY.map((line) => dec(one[line] ?? '0')!));
    words.push([one.id, one.from, one.to, one.made, one.prices, one.note, many(one)]);
    before = one;
  }
  return { words: JSON.stringify(words), sums };
}
export function isToldAgain(a: Next, b: Next): boolean {
  if (JSON.stringify(a) === JSON.stringify(b)) return true;
  if (![b.opening, ...b.months].some(({ unseen }) => unseen?.length)) return false;
  const [one, two] = [partsOf(a), partsOf(b)];
  return (
    one.words === two.words &&
    one.sums.every((sum, i) => {
      const apart = sub(sum, two.sums[i]!);
      return apart <= ROUNDED && -apart <= ROUNDED;
    })
  );
}
