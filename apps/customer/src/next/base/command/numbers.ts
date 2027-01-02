/**
 * One way to read a typed number, in every field and in every sentence. Half the world writes 20,50 and the other half 1,000: "20,50"
 * is twenty and a half, "1,000" and "1.234,56" are what they look like, and "0,125" is an eighth. What can't be read clearly ("1.2.3", "12.34,5") stays as
 * it was typed and is no number: a comma or a point too many never makes an amount larger.
 */
import type { Dec } from '../../plug.ts';
import { cmp, isDec, mul, plain } from '../dec.ts';

/** Only a sum limited to cents (a trade cost question) can assume the point groups thousands. */
export const dottedThousands = (digits: string): string | null => (/^[1-9]\d{0,2}\.\d{3}$/.test(digits) ? digits.replace('.', '') : null);

/** "1.000" as dollars: the two amounts it can mean, each written so that it means only that. Null: one amount, or it counts in thousands by itself. */
export function twoDollars(typed: string): readonly [string, string] | null {
  const digits = /^\s*\$?\s*([1-9]\d{0,2}\.\d{3})(?![.,]?\d|\s*[km]\b)/i.exec(typed)?.[1],
    grouped = digits && dottedThousands(digits);
  return grouped ? [digits.endsWith('0') ? plain(digits) : digits + '0', grouped] : null;
}
/** The question for one amount that is read as dollars. Null: there is nothing to ask. */
export function whichDollars(typed: string): string | null {
  const two = twoDollars(typed);
  return two && `Type ${two[0]} or ${two[1]}.`;
}
/** Whether a reader answered with that question. */
export const asksWhichDollars = (words: string | null | undefined): words is string => /^Type \d+(?:\.\d+)? or \d+\.$/.test(words ?? '');

/** Within ten times of the price of now. Two amounts that are a thousand apart never both are. */
const like = (price: string, mark: string): boolean =>
  cmp(mul(price, '10', 'floor'), mark) >= 0 && cmp(price, mul(mark, '10', 'ceil')) <= 0;
/** Beside one of these a number may be dollars of a result, of a limit or of an account, and no price. */
const SUMS =
  /\b(?:profits?|loss(?:es)?|lose|losing|lost|pnl|worth|value|balance|equity|account|spend|spending|day|daily|weekly|risk limit)\b/i;
/** What a price stands behind: "stop at 45.000", "from 48.000 to 49.000", "hits 58,500". An amount of a coin never does. */
const PRICED =
  /(?<=(?:^|[\s,])(?:at|@|to|is|hits?|reach(?:es)?|above|below|over|under|past|crosses|stop|stops|sl|loss|target|targets|tp|profit|limit|entry|price|from|between|near)(?:\s+(?:at|to|of|is|price|above|below))*\s*[@=:]?\s*\$?)[1-9]\d{0,2}[.,]\d{3}(?![.,]?\d|\s*(?:[km%x×]|percent)(?![a-z]))/gi;
/**
 * "Stop 45.000" beside Bitcoin at 47,000 is forty-five thousand, and "stop 56,500" beside Solana at 58 is fifty-six and a half: only one of the two
 * readings lies anywhere near the price, so that one is written down. Where it is no help the number stays as it was typed, and whoever reads it asks.
 */
export function pricesMeant(line: string, markOf: (word: string) => string | null, here: string | null = null): string {
  if (line.search(PRICED) < 0 || SUMS.test(line.replace(/\b(?:stop[ -]loss|take[ -]profit|of (?:my|the) account)\b/gi, ' '))) return line;
  const marks = [...new Set(line.toLowerCase().split(/[\s,;]+/))].flatMap((word) => markOf(word) ?? []);
  // Without a name it is about the market in front of them, and then only an exit surely has a price: "stop me at 1.000" is a loss in dollars.
  if (!marks.length && !/\b(?:stop|sl|target|tp|profit|entry|limit)\s+\$?\d/i.test(line)) return line;
  const beside = marks.length ? marks : here ? [here] : [];
  const near = (price: string): boolean => beside.some((mark) => like(price, mark));
  return line.replace(PRICED, (typed) => {
    const [read, other] = typed.includes('.') ? [typed, typed.replace('.', '')] : [typed.replace(',', ''), plain(typed.replace(',', '.'))];
    return !near(read) && near(other) ? other : typed;
  });
}

/** What stands before a sum that is paid, asked for or shared, or that moves between somebody's own places. */
const PAYS =
  /\b(?:send|pay|transfer|withdraw|take out|move|deposit|split|request|(?:pay|send|ask|request|charge)\s+@?[\p{L}_][\p{L}\d_.'’-]*|(?:ask|request|charge)\s+@?[\p{L}_][\p{L}\d_.'’-]*\s+for)\s+$/iu;
/**
 * What the words alone already show to be dollars, asked before anything reads them. A bare number ("risk 1.000", "buy btc with 1.000") is asked by whoever
 * takes it for dollars, with `whichDollars`: only there a price and a number of coins, which stay exact, are told apart from it.
 */
export function unclearDollars(line: string): string | null {
  if (!line.includes('.')) return null;
  for (const match of line.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const before = line.slice(0, match.index),
      after = line.slice(match.index + match[0].length),
      asks = whichDollars(line.slice(match.index));
    if (!asks || /[.,]$/.test(before)) continue;
    const marked = /\$\s*$/.test(before) || /^\s*(?:\$|(?:usd[ct]?|dollars?|bucks)\b)/i.test(after),
      payment = PAYS.test(before) && /^\s*(?:[.!?]*$|(?:to|from|into|please|for|with|between|among|every|each|per)\b)/i.test(after);
    if (marked || payment) return asks;
  }
  return null;
}
/**
 * Whether what was read of a line counts one of its unclear numbers in dollars. Read once more with a number beside it: the amount that moves along is
 * the one that was taken from there, whatever words stand around it and in whichever language.
 */
export function readsAsDollars(line: string, amounts: (line: string) => readonly (string | null | undefined)[]): string | null {
  for (const match of line.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const asks = whichDollars(line.slice(match.index)),
      beside = `${match[0]}7`;
    if (asks && amounts(line.slice(0, match.index) + beside + line.slice(match.index + match[0].length)).includes(beside)) return asks;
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
/** What a field counts. A number of coins: the most there can be. A price: the one of now. Null: it isn't known. */
export type Counts = 'dollars' | { readonly most: string | null | undefined } | { readonly near: string | null | undefined };
/**
 * A number in a field, where one point or comma before three digits has two readings. A price is the reading that lies nearer to the price of now, and of
 * a coin only what is there can be meant. What stays unclear then is handed on as it was typed with a question mark behind it: that is no number, so
 * nothing is worked out from it and nothing can be sent, until one of the two is chosen (`WhichNumber`). "1,000" is a thousand, as the app writes it.
 */
export function fieldReads(typed: string, counts?: Counts): string {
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
  return as(mark === ',' && rest === '000' ? large : small);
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
/** Dollars out of a field that takes cents and nothing smaller: "$200", "1,200" and "12,50". A comma is never taken away before it is read: that made 1250 of the last. */
export function dollarsIn(typed: string): Dec | null {
  const n = plainly(typed.trim().replace(/^\$\s*/, ''));
  return isDec(n) && !n.startsWith('-') && (n.split('.')[1]?.length ?? 0) <= 2 ? n : null;
}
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
