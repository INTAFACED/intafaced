/**
 * One way to read a typed number, in every field and in every sentence. Half the world writes 20,50 and the other half 1,000: "20,50"
 * is twenty and a half, "1,000" and "1.234,56" are what they look like, and "0,125" is an eighth. What can't be read clearly ("1.2.3", "12.34,5") stays as
 * it was typed and is no number: a comma or a point too many never makes an amount larger.
 */
import { isDec, plain } from '../dec.ts';

/** Only a sum limited to cents (a trade cost question) can assume the point groups thousands. */
export const dottedThousands = (digits: string): string | null => (/^[1-9]\d{0,2}\.\d{3}$/.test(digits) ? digits.replace('.', '') : null);

/** Before a command can prepare a dollar amount, ask which reading was meant. Keep coin quantities, prices and scaled amounts exact. */
export function unclearDollars(line: string): string | null {
  if (!line.includes('.')) return null;
  for (const match of line.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const digits = match[0],
      grouped = dottedThousands(digits);
    if (!grouped) continue;
    const before = line.slice(0, match.index),
      after = line.slice(match.index + digits.length);
    if (/[.,]$/.test(before) || /^\s*[km]\b/i.test(after)) continue;
    const marked = /\$\s*$/.test(before) || /^\s*(?:\$|(?:usd[ct]?|dollars?|bucks)\b)/i.test(after),
      payment =
        /\b(?:send|pay|transfer|withdraw|take out|move|deposit|(?:pay|send)\s+@?[\p{L}_][\p{L}\d_.'’-]*)\s+$/iu.test(before) &&
        /^\s*(?:[.!?]*$|(?:to|from|into|please)\b)/i.test(after);
    if (marked || payment) {
      const decimal = digits.endsWith('0') ? plain(digits) : digits + '0';
      return `Type ${decimal} or ${grouped}.`;
    }
  }
  return null;
}

function one(typed: string): string {
  // A point pressed twice is one point, and one at the end has nothing behind it yet.
  const t = typed.replace(/([.,])\1+/g, '$1').replace(/[.,]$/, ''),
    signs = t.replace(/\d/g, ''),
    at = Math.max(t.lastIndexOf('.'), t.lastIndexOf(',')),
    w = t.slice(0, at),
    d = t.slice(at + 1),
    last = t[at];
  if (!signs) return t;
  if (signs.length === 1) return last === ',' && /^[1-9]\d{0,2},\d{3}$/.test(t) ? w + d : `${w || '0'}.${d}`;
  if (/^[1-9]\d{0,2}(?:,\d{3})+$|^[1-9]\d{0,2}(?:\.\d{3})+$/.test(t)) return t.replace(/[.,]/g, '');
  return (last === '.' ? /^[1-9]\d{0,2}(?:,\d{3})+$/ : /^[1-9]\d{0,2}(?:\.\d{3})+$/).test(w) ? `${w.replace(/[.,]/g, '')}.${d}` : typed;
}
/** Every number in it with a point for its decimals and nothing between its thousands. Words beside it ("0,01 btc") stay. */
export const plainly = (t: string): string => t.replace(/[\d.,]*\d[\d.,]*|[.,]+/g, one);
/** The same in a sentence. There a number begins and ends with a digit, so that "btc falls below 44k, close half" keeps its comma. */
export const numbersIn = (t: string): string => t.replace(/\d[\d.,]*\d|(?<=^|[\s$])[.,]\d+/g, one);

/** After numbersIn, reject the whole command if a number would be dropped or read only up to its first bad digit. */
export function badNumberIn(line: string): boolean {
  for (const [n] of line.matchAll(/\d+(?:[.,]\d+)*/g)) if (!isDec(n)) return true;
  return /\b\d+(?:\.\d+)?e[+-]?\d+\b/i.test(line);
}

const LEADS = new Set('at to @ is hit hits reach reaches above below over under'.split(' ')),
  OF = new Set('of my the worth percent %'.split(' '));
/**
 * Which word of "stop on 20 link at 8.6" or "alert half of eth 1700" is the price: the number behind "at", else the first that doesn't say how much.
 * A stop, a target and an alert know no amount, so one of those is never taken for the price. `more`: numbers that could be a price as well.
 */
export function priceWord(
  all: readonly string[],
  isName: (w: string) => boolean,
): { price: number | null; amounts: readonly number[]; more: readonly number[] } {
  const numbers = all.flatMap((w, i) => (/^[+−-]?\$?\.?\d/.test(w) && !isName(w) ? [i] : [])),
    much = (i: number): boolean => {
      let k = i + 1;
      while (OF.has(all[k] ?? '')) k++;
      return isName(all[k] ?? '') && (all[i + 1] === 'of' || numbers.length > 1 || ['on', 'for'].includes(all[i - 1] ?? ''));
    },
    price = numbers.find((i) => LEADS.has(all[i - 1] ?? '')) ?? numbers.find((i) => !much(i)) ?? null,
    left = numbers.filter((i) => i !== price),
    amounts = left.filter((i) => much(i) || /^\d.*%$/.test(all[i]!));
  return { price, amounts, more: left.filter((i) => !amounts.includes(i)) };
}
