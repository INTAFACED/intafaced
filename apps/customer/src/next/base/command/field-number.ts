/** What a number typed into a field counts, and the question it leaves open. How one number is read stands in `number-read.ts`. */
import { cmp, mul, plain } from '../dec.ts';
import { plainly } from './number-read.ts';

/** What a field counts. A number of coins: the most there can be. A price: the one of now. Null: it isn't known. */
export type Counts = 'dollars' | { readonly most: string | null | undefined } | { readonly near: string | null | undefined };
/**
 * A number in a field, where one point or comma before three digits has two readings. A price is the reading that lies nearer to the price of now, and of
 * a coin only what is there can be meant. What stays unclear then is handed on as it was typed with a question mark behind it: that is no number, so
 * nothing is worked out from it and nothing can be sent, until one of the two is chosen (`WhichNumber`). "1,000" is a thousand, as the app writes it, and more
 * than there is gets refused. Only `onPhone`, where many keyboards have a comma and no point, "1,234" of ten coins is 1.234, and the field shows it so.
 */
export function fieldReads(typed: string, counts?: Counts, onPhone = false): string {
  const t = typed.trim(),
    [, before = '', whole, mark, rest = '', behind = ''] = /^(\$?\s*)([1-9]\d{0,2})([.,])(\d{3})(\s*(?:\$|[a-z]+)?)$/i.exec(t) ?? [];
  if (!whole || !counts || /^\s*[km]$/i.test(behind)) return plainly(t);
  const small = `${whole}.${rest}`,
    large = whole + rest,
    as = (one: string): string => before + one + behind,
    unclear = mark === '.' ? `${t}?` : as(large);
  // "$1.000" counts dollars by itself, also in a field that counts a coin.
  if (counts === 'dollars' || (!('near' in counts) && /\$|^\s*(?:usdc?|dollars?)$/i.test(before + behind))) return unclear;
  if ('near' in counts)
    return counts.near ? as(cmp(mul(counts.near, counts.near, 'floor'), mul(small, large, 'floor')) < 0 ? small : large) : plainly(t);
  if (!counts.most) return plainly(t);
  if (cmp(large, counts.most) <= 0) return unclear;
  return as(mark === ',' && !(onPhone && rest !== '000') ? large : small);
}
/** The two amounts such a field waits between, the smaller one first. */
export function unsureIn(value: string): readonly [string, string] | null {
  const small = /([1-9]\d{0,2}\.\d{3})\s*[a-z$]*\?$/i.exec(value)?.[1];
  return small ? [plain(small), small.replace('.', '')] : null;
}
/** What stands in the field: the question mark is for the app alone. */
export const withoutDoubt = (value: string): string => value.replace(/\?$/, '');
/** The same with the chosen one in it. A "$" or a word that was typed beside the number stays there, or 1,000 dollars would become 1,000 coins. */
export const chosenIn = (value: string, one: string): string => withoutDoubt(value).replace(/\d[\d.]*/, one);
