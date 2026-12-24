/**
 * A trade as a link that names nobody: its market, its direction, its entry, its stop and its target, and nothing else. No amount, no account
 * and no name goes in, so none can come out. Whoever opens one gets text from a stranger: every part is read as strictly as if it was typed, and
 * anything that isn't exactly one of these five is no link at all.
 */
import type { SharedTrade } from '../../features/trade/take/record';
import { dec, str, ZERO } from '../../data/decimal';
import type { Dec, Side } from '../plug';

export interface Idea {
  readonly market: string;
  readonly side: Side;
  readonly entry: Dec;
  readonly stop: Dec | null;
  readonly target: Dec | null;
}

const MARK = 'i1';
const NONE = '-';
const MARKET = /^[A-Za-z0-9][A-Za-z0-9:._/-]{0,39}$/;
const PRICE = /^\d{1,12}(?:\.\d{1,12})?$/;

const priceOf = (text: string): Dec | null => {
  if (!PRICE.test(text)) return null;
  const value = dec(text);
  return value === null || value <= ZERO ? null : str(value);
};

export function packIdea({ market, side, entry, stop, target }: Idea): string | null {
  const code = [MARK, encodeURIComponent(market), side, entry, stop ?? NONE, target ?? NONE].join('~');
  return readIdea(code) === null ? null : code;
}

/** Meant as such a link, whether or not it can be read. */
export const isIdea = (code: string): boolean => code.startsWith(`${MARK}~`);

export function readIdea(code: string): Idea | null {
  const parts = code.split('~');
  if (parts.length !== 6 || parts[0] !== MARK) return null;
  const [, name, side, from, stopAt, targetAt] = parts as [string, string, string, string, string, string];
  let market: string;
  try {
    market = decodeURIComponent(name);
  } catch {
    return null;
  }
  const entry = priceOf(from);
  const stop = stopAt === NONE ? null : priceOf(stopAt);
  const target = targetAt === NONE ? null : priceOf(targetAt);
  if (!MARKET.test(market) || (side !== 'long' && side !== 'short') || entry === null) return null;
  if ((stopAt !== NONE && stop === null) || (targetAt !== NONE && target === null)) return null;
  // A target on the losing side is none of a trade's own.
  if (target !== null && (side === 'long') !== dec(target)! > dec(entry)!) return null;
  return { market, side, entry, stop, target };
}

/** The same as the trade the rules for taking one read. What a link can't know, how much and since when, is left empty and never shown. */
export const tradeOf = ({ market, side, entry, stop, target }: Idea): SharedTrade => ({
  market,
  side,
  entry,
  target,
  stop: stop === null ? null : { price: stop, part: null, late: false },
  size: '0',
  openedAt: '',
  closedAt: null,
  exit: null,
  result: null,
  afterFees: false,
  since: null,
});
