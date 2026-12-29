/** What a line is read against: the markets, and this person's own positions, orders and money. Nothing here sends or decides. */
import { abs, div, formatAmount, max, min, mul, parseAmount, SCALE, ZERO, type Amount } from '@intafaced/money-math';
import { roundScaled } from '../../../data/decimal';
import type { Dec, Draft, Market, MarketId, Preview } from '../../plug';

export { abs, div, max, min, mul, ZERO, type Amount };
export const ONE = SCALE;
export type Dir = 1 | -1;

export interface Pos {
  readonly market: MarketId;
  readonly dir: Dir;
  readonly size: Amount;
  /** What it was bought or sold for. */
  readonly cost: Amount;
  /** Open profit in quote, signed. Absent when not supplied. */
  readonly profit?: Amount;
  readonly lev: Amount;
  /** The margin set apart for it. Null: it shares the account. */
  readonly iso: Amount | null;
  readonly stop: { readonly price: Amount } | null;
  readonly target: { readonly price: Amount } | null;
}
/** A closed trade from history, newest first, for "same as yesterday" and "repeat my last BTC trade". */
export interface PastTrade {
  readonly market: MarketId;
  readonly dir: Dir;
  readonly size: Amount;
  readonly entry: Amount;
  readonly openedAt: number;
  readonly closedAt: number;
  /** The last stop price on that trade, if known. */
  readonly stop: Amount | null;
}
export interface Mine {
  readonly pos: readonly Pos[];
  /** They were read a while ago and are being asked for again. Then what is missing here may have come since. */
  readonly old?: boolean;
  /** The positions or the coins weren't read. Then what is missing here says nothing. */
  readonly unread?: boolean;
  /** Trading itself wasn't read, so a coin that is missing below may well lie there. */
  readonly coinsUnread?: boolean;
  readonly coins: readonly {
    readonly where: 'trading';
    readonly market: MarketId;
    /** All of it. */
    readonly amount: Amount;
    /** Without what a sale that waits keeps aside. Absent: nobody looked. */
    readonly free?: Amount;
  }[];
  readonly orders: readonly { readonly market: MarketId }[];
  readonly watch: readonly MarketId[];
  /** The leverage and margin a new trade there would use. Null: not read yet. */
  setting(id: MarketId): { readonly lev: Amount; readonly mode: 'cross' | 'isolated' } | null;
  /** What the last trade sized by its risk could lose. */
  readonly lastRisk: Amount | null;
  /** Null: the account can't be read, so no share of it can be worked out. */
  readonly money: {
    readonly equity: Amount;
    /** What a new trade in this market may use, on this side, once it has set this leverage. Null: not known. */
    free(market: Market, leverage: Amount | null, side: 'long' | 'short'): Amount | null;
  } | null;
  /** Dollars of theirs outside trading, as far as they were read. */
  readonly beside?: Amount;
  /** Recent closed trades, newest first. Absent when unread or unavailable. */
  readonly trades?: readonly PastTrade[];
  /** Why trade history couldn't be read, when a read failed rather than still loading. */
  readonly tradesWhy?: string;
  /** Current clock in ms UTC for "yesterday" resolution. Defaults to Date.now(). */
  readonly now?: number;
  /** Minutes ahead of UTC for "yesterday" calendar day (e.g. 480 for UTC+8). Defaults to the runtime's local timezone. */
  readonly dayOffsetMin?: number;
}
export interface Look {
  market(id: MarketId): Market | null;
  mark(id: MarketId): Amount | null;
  /** The best prices, where they are known. */
  best(id: MarketId): { readonly bid: Amount | null; readonly ask: Amount | null };
  /** What a draft would do, by the engine that reviews it. Missing: a target in R is then as many times the way to the stop, before fees. */
  preview?(draft: Draft): Pick<Preview, 'ifStop' | 'ifTarget' | 'ownIfStop' | 'ownIfTarget' | 'filled' | 'fee'>;
  /** The same once this market stands at this price: for an order that waits for it. */
  previewAt?(draft: Draft, market: MarketId, price: Dec): ReturnType<NonNullable<Look['preview']>>;
  /** Its first answer about this market is on its way. */
  reads?(id: MarketId): boolean;
  /** Start reading closed trade history when a history-relative line arrives before it has loaded. */
  readTrades?(): void;
}

export const parse = (one: string): Amount => parseAmount(one);
export const text = (one: Amount): Dec => formatAmount(one);
export const posOf = (s: Mine, id: MarketId): Pos | undefined => s.pos.find((one) => one.market === id);

/** On the market's step, to the nearest. */
export function toStep(m: Market, price: Amount): Amount {
  if (price <= ZERO) return price;
  const step = parse(m.priceStep(text(price)));
  if (step <= ZERO) return price;
  const low = price - (price % step);
  return (price - low) * 2n >= step ? low + step : low;
}

/**
 * "Out if I'm down sixty": the farthest stop at which the engine says that no more than `sum` goes, with every fee and the price it may get in at.
 * "Out when I'm up 150": the nearest target that makes as much. `at` says where to begin. Null: the engine can't say it.
 */
export function levelFor(
  look: Look,
  m: Market,
  { at, up, sum, what, aim }: { at: Amount; up: boolean; sum: Amount; what: 'stop' | 'target'; aim: (price: Dec) => Draft },
): Dec | null {
  const makes = (price: Amount): Amount | null => {
    const p = look.preview?.(aim(text(price))),
      made = what === 'stop' ? (p?.ownIfStop ?? p?.ifStop) : (p?.filled?.ifTarget ?? p?.ownIfTarget ?? p?.ifTarget);
    return made ? parse(made) : null;
  };
  const least = what === 'stop' ? -sum : sum,
    next = toStep(m, up ? at + at / 200n : at - at / 200n),
    [a, b] = [makes(at), makes(next)];
  if (a === null || b === null || a === b) return null;
  let price = toStep(m, at + div(mul(least - a, next - at), b - a));
  // What is reached first when it goes against them lies nearer to the price, and a target farther away.
  for (let i = 0; i < 4 && price > ZERO; i++) {
    const made = makes(price);
    if (made === null) return null;
    if (made >= least) return text(price);
    const step = parse(m.priceStep(text(price)));
    price += up ? step : -step;
  }
  return null;
}

export const round = (one: Amount, places: number): Amount => roundScaled(one, places);
/** "44,200", "0.25": no more digits than the number has. */
export function num(one: Amount, places = 8): string {
  const [whole = '0', part = ''] = formatAmount(abs(round(one, places))).split('.');
  return (one < ZERO ? '-' : '') + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? `.${part}` : '');
}
/** "214.30 USDC" */
export function usd(one: Amount, quote = 'USDC'): string {
  const [whole = '0', part = ''] = formatAmount(abs(round(one, 2))).split('.');
  return `${one < ZERO ? '-' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${part.padEnd(2, '0')} ${quote}`;
}

/**
 * "target 2r": the first price on the market's step at which the trade makes at least that many times what it loses at its stop. Both are the
 * engine's own results with every fee in them, so 200 at risk is 400 made and not 317. `at` says where to begin and is the answer where
 * nothing is lost at the stop, or the engine has read the market and can't say what the stop costs. Null: it is still reading, so nobody knows yet.
 */
export function targetOf(look: Look, m: Market, at: Dec, up: boolean, r: Amount, aim: (target: Dec) => Draft): Dec | null {
  const from = parse(at);
  const results = (price: Amount): { lost: Amount; made: Amount } | null => {
    const p = look.preview?.(aim(text(price)));
    const [stop, target] = p?.ownIfTarget !== undefined ? [p.ownIfStop, p.ownIfTarget] : [p?.ifStop, p?.ifTarget];
    return stop && target && parse(stop) < ZERO ? { lost: abs(parse(stop)), made: parse(target) } : null;
  };
  const next = toStep(m, up ? from + from / 100n : from - from / 100n);
  const [a, b] = [results(from), results(next)];
  // Asked after the first preview, because that one starts the read.
  if (!a && look.reads?.(m.id)) return null;
  if (!a || !b || a.made === b.made) return at;
  const wanted = mul(a.lost, r, 'ceil');
  // What a trade makes goes up evenly with its price, so two of them give the third.
  let price = toStep(m, from + div(mul(wanted - a.made, next - from), b.made - a.made));
  const one = parse(m.priceStep(text(price)));
  // On the step to the nearest it can lie one short, and the promise is "at least".
  for (let i = 0; i < 4 && price > ZERO; i++) {
    const now = results(price);
    if (!now) return at;
    if (now.made >= wanted) return text(price);
    price += up ? one : -one;
  }
  return at;
}
