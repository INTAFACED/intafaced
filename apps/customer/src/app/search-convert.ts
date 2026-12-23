import { dec, roundScaled, SCALE, str } from '../data/decimal';
import { readNumber } from './search-plan';

/** Dollars are named the way the person typed them. A coin is named by its short name. */
export type ConvertUnit = { is: 'dollars'; name: 'USD' | 'USDC' } | { is: 'coin'; name: string };
export interface ConvertSum {
  amount: string;
  from: ConvertUnit;
  to: ConvertUnit;
}
/** "0.1 btc in usd": a question about worth. It never asks for an order. */
export interface ConvertAsk {
  verb: 'convert';
  sum: ConvertSum | null;
  coin: string | null;
  unread: readonly string[];
}

const DOLLARS: ReadonlyMap<string, 'USD' | 'USDC'> = new Map([
  ['usdc', 'USDC'],
  ...['$', 'usd', 'dollar', 'dollars', 'buck', 'bucks'].map((word) => [word, 'USD'] as const),
]);
const QUESTION = /^(?:how much (?:is|are)|what(?:'s| is| are))\s+/;
const SENTENCE = /^(\$?)([\d.,]+)(.*?)\s(?:in|to|into|as|=)\s+(\S.*)$/;
const TIMES = /^[km](?![a-z])\s*/;

/** Null: not a sum between a coin and dollars, or two coins, so the plain search has its turn. */
export function readConvert(typed: string, coins: ReadonlyMap<string, string>): ConvertAsk | null {
  const text = typed
    .toLowerCase()
    .replaceAll('’', "'")
    .trim()
    .split(/\s+/)
    .join(' ')
    .replace(/\s?\?$/, '');
  const said = SENTENCE.exec(text.replace(QUESTION, ''));
  if (!said) return null;
  const [sign, digits, behind, last] = said.slice(1) as [string, string, string, string];
  const unitOf = (word: string): ConvertUnit | null => {
    const dollars = DOLLARS.get(word);
    if (dollars) return { is: 'dollars', name: dollars };
    const coin = coins.get(word);
    return coin ? { is: 'coin', name: coin } : null;
  };
  // "5kas" is 5 KAS where that coin exists, and "5k usd" is five thousand.
  const whole = behind.trim();
  const joined = /^[km]/.test(behind) && !unitOf(whole) && (TIMES.test(whole) || unitOf(whole.slice(1)) !== null);
  const number = joined ? `${digits}${whole[0]}` : digits;
  const word = (joined ? whole.slice(1).trim() : whole) || sign;
  const from = unitOf(word);
  const to = unitOf(last);
  if (!word || (!from && !to) || (sign && from?.is === 'coin')) return null;
  const coin = from?.is === 'coin' ? from.name : to?.is === 'coin' ? to.name : null;
  if (!from || !to) return { verb: 'convert', sum: null, coin: null, unread: [from ? last : word] };
  if (coin === null || from.name === to.name) return null;
  const amount = readNumber(number);
  if (amount !== null) return { verb: 'convert', sum: { amount, from, to }, coin, unread: [] };
  return /[1-9]/.test(number) ? { verb: 'convert', sum: null, coin, unread: [number] } : null;
}

export interface CoinPrice {
  /** In dollars. */
  last: string | null;
  /** When this price was true: its trade, or else the read that brought it. */
  pricedAt: number | 'reading' | null;
}
export type Converted<Price> =
  | { is: 'answer'; amount: string; at: readonly Price[] }
  | { is: 'reading' | 'no price' | 'old price'; coin: string }
  | { is: 'out of range' };

/** Prices are read every half minute. One that is older than this has missed a read, and nothing is worked out with it. */
export const PRICE_LIVE_MS = 60_000;

/** `pricesOf` gives a coin's prices with the one the app shows first. The next is used only where the first isn't live. */
export function convert<Price extends CoinPrice>(
  { amount, from, to }: ConvertSum,
  pricesOf: (coin: string) => readonly Price[],
  now: number,
): Converted<Price> {
  const at: Price[] = [];
  const worth: bigint[] = [];
  for (const unit of [from, to]) {
    if (unit.is === 'dollars') {
      worth.push(SCALE);
      continue;
    }
    const known = pricesOf(unit.name).filter((one) => (dec(one.last) ?? 0n) > 0n);
    const live = known.find(({ pricedAt }) => typeof pricedAt === 'number' && now - pricedAt <= PRICE_LIVE_MS);
    if (!live) {
      const reading = pricesOf(unit.name).some(({ pricedAt }) => pricedAt === 'reading');
      return { is: reading ? 'reading' : known.length ? 'old price' : 'no price', coin: unit.name };
    }
    at.push(live);
    worth.push(dec(live.last)!);
  }
  const [mine, theirs] = worth as [bigint, bigint];
  const top = dec(amount)! * mine;
  const sum = str((2n * top + theirs) / (2n * theirs)); // one rounding, half up, at the 18th decimal
  return (dec(sum) ?? 0n) > 0n ? { is: 'answer', amount: sum, at } : { is: 'out of range' };
}

const DIGITS_READ = 6;
const LEAST_PLACES = 2;
/** For reading only, half up: six digits that count, and cents at least. */
export function readable(amount: string): string {
  const value = dec(amount) ?? 0n;
  const beforePoint = value.toString().length - 18;
  return str(roundScaled(value, Math.max(LEAST_PLACES, DIGITS_READ - beforePoint)));
}
