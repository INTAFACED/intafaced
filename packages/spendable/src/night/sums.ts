/**
 * The sums behind "Can I walk away?": what stands behind a position, what the exchange wants kept for it, and at which price it
 * closes the position by force. Exact amounts only. Its rules are in the exchange's documents: liquidations, margining, margin tiers.
 */
import type { PublicMarket, PublicMarketKind } from '@intafaced/account-reader';
import { abs, div, formatAmount, max, min, mul, parseAmount, SCALE, sum, type Amount } from '@intafaced/money-math';

export { abs, div, max, min, mul, sum, type Amount };
export const parse = parseAmount;
export const text = formatAmount;
export const ONE = SCALE;
/** An exact amount as text, for whoever draws it. */
export type Dec = string;
/** In ms, as every clock here counts. */
export type Time = number;
/** As the exchange calls it: "BTC", or "xyz:NVDA" on a list somebody else runs. A coin bought outright is "PURR/USDC" or "@107". */
export type MarketId = string;
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** What has to be there. Where it isn't, there is no answer, and whoever asked says so. */
export function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error('A part of the account is missing.');
  return x;
}

export type Dir = 1 | -1;
export const dirOf = (side: 'long' | 'short' | 'buy' | 'sell'): Dir => (side === 'long' || side === 'buy' ? 1 : -1);
export const shortName = (id: MarketId): string => id.replace(/^[^:]*:/, '').replace(/\/.*$/, '');

export interface Rules extends PublicMarket {
  /** Null: nobody says what it is about. */
  readonly kind: PublicMarketKind | null;
  /** What its positions stand on: "USDC". */
  readonly money: string;
}

export interface Price {
  mark: Amount;
  index: Amount;
  /** For one hour, as a share of the position. A long pays what is above zero. */
  funding: Amount;
  /** Since a day ago, as a share. */
  change: Amount | null;
}

/** The market as one look at the account sees it. */
export interface Look {
  now: Time;
  market(id: MarketId): Rules | null;
  /** The live price. Null when there is none. */
  live(id: MarketId): Price | null;
  mark(id: MarketId): Amount | null;
}

export interface Pos {
  market: MarketId;
  dir: Dir;
  size: Amount;
  /** Size times average entry, exact. */
  cost: Amount;
  /** The money set apart for it, open profit left out. Null: it stands on what the account shares. */
  iso: Amount | null;
  /** A stop or target at the market for all of it. */
  stop: Out | null;
  target: Out | null;
}
export interface Out {
  id: string;
  price: Amount;
}
/** A stop or target for a part of a position. */
export interface Part extends Out {
  market: MarketId;
  /** The way it trades: a part of a long is sold. */
  dir: Dir;
  size: Amount;
  /** It wakes up when the price comes from below. */
  up: boolean;
}
/** One place at the exchange, or one account that shares all its money: what is in it, without open profit, and what is open. */
export interface Place {
  cash: Amount;
  pos: Pos[];
  parts: Part[];
}
export const copyOf = (s: Place): Place => ({ cash: s.cash, pos: s.pos.map((p) => ({ ...p })), parts: s.parts.map((x) => ({ ...x })) });

export const valueAt = (p: Pos, mark: Amount): Amount => mul(p.size, mark);
export const profitAt = (p: Pos, mark: Amount): Amount => (p.dir === 1 ? valueAt(p, mark) - p.cost : p.cost - valueAt(p, mark));
/** A price that was never known counts as the entry, so that nothing is invented. */
export const markOf = (p: Pos, look: Look): Amount => look.mark(p.market) ?? div(p.cost, p.size);

interface Step {
  from: Amount;
  /** Half of one over the highest leverage of this step. */
  rate: Amount;
  /** Makes one step go over into the next. */
  less: Amount;
}
const known = new WeakMap<Rules, readonly Step[]>();
function stepsOf(m: Rules): readonly Step[] {
  let out = known.get(m);
  if (out === undefined) {
    let less = 0n;
    let last = 0n;
    out = m.steps.map(({ from, maxLeverage }) => {
      const rate = div(ONE, 2n * BigInt(maxLeverage) * ONE);
      less += mul(from, rate - last);
      last = rate;
      return { from, rate, less };
    });
    known.set(m, out);
  }
  return out;
}
/** What the exchange wants kept for a position of this value. */
export function maintenance(m: Rules, value: Amount): Amount {
  const all = stepsOf(m);
  const step = all.findLast((x) => value >= x.from) ?? must(all[0]);
  return mul(value, step.rate, 'ceil') - step.less;
}

export interface Figures {
  equity: Amount;
  /** Behind the positions that share the account's money, and what they need at the least. */
  shared: Amount;
  needs: Amount;
}
export function figures(s: Place, look: Look): Figures {
  let open = 0n;
  let sharedOpen = 0n;
  let needs = 0n;
  let apart = 0n;
  for (const p of s.pos) {
    const mark = markOf(p, look);
    const profit = profitAt(p, mark);
    open += profit;
    if (p.iso !== null) {
      apart += p.iso;
      continue;
    }
    sharedOpen += profit;
    const m = look.market(p.market);
    if (m !== null) needs += maintenance(m, valueAt(p, mark));
  }
  return { equity: s.cash + open, shared: s.cash - apart + sharedOpen, needs };
}

/**
 * price − side × (money behind − what is wanted) ÷ size ÷ (1 − rate × side), with the step that holds at that price. `money` is what
 * stands behind the position, `others` what the other positions on the same money need. Null when no price above zero gets there.
 */
function forcedAt(m: Rules, p: Pos, { mark, money, others }: Readonly<Record<'mark' | 'money' | 'others', Amount>>): Amount | null {
  if (p.size <= 0n) return null;
  const dir = BigInt(p.dir);
  const all = stepsOf(m);
  const HAIR = ONE / 1_000_000n;
  let best: Amount | null = null;
  let edge: Amount | null = null;
  for (const [i, step] of all.entries()) {
    const under = mul(p.size, dir * ONE - step.rate);
    if (under === 0n) continue;
    const price = div(dir * mul(mark, p.size) - money + others - step.less, under);
    if (price <= 0n) continue;
    const value = mul(price, p.size);
    const next = all[i + 1];
    if (value < step.from || (next !== undefined && value >= next.from)) {
      // Right between two steps, rounding can put it a hair outside both.
      if (abs(value - step.from) <= HAIR || (next !== undefined && abs(value - next.from) <= HAIR)) edge = price;
      continue;
    }
    // The first one the price meets on its way.
    if (best === null || (p.dir === 1 ? price > best : price < best)) best = price;
  }
  return best ?? edge;
}
/** `f`: the figures of `s`, where whoever asks has them already. */
export function forcedCloseOf(s: Place, look: Look, { p, f = figures(s, look) }: { p: Pos; f?: Figures }): Amount | null {
  const m = look.market(p.market);
  const mark = look.mark(p.market);
  if (m === null || mark === null) return null;
  if (p.iso !== null) return forcedAt(m, p, { mark, money: p.iso + profitAt(p, mark), others: 0n });
  return forcedAt(m, p, { mark, money: f.shared, others: f.needs - maintenance(m, valueAt(p, mark)) });
}

/** Five figures that count, and never more decimals than the market allows. A whole number is always allowed. */
function priceStep(m: Rules, near: Amount): Amount {
  const lead = String(near).length - 1 - DECIMALS;
  return 10n ** BigInt(DECIMALS - Math.min(MOST_DECIMALS - m.sizeDecimals, Math.max(0, 4 - lead)));
}
const DECIMALS = 18;
const MOST_DECIMALS = 6;
export const sizeStep = (m: Rules): Amount => 10n ** BigInt(DECIMALS - m.sizeDecimals);
/** Rounds a price to the market's step, down or up; to the nearest when no way is given. */
export function toStep(m: Rules, price: Amount, way?: 'down' | 'up'): Amount {
  if (price <= 0n) return price;
  const step = priceStep(m, price);
  const low = price - (price % step);
  if (low === price || way === 'down') return low;
  return way === 'up' || (price - low) * 2n >= step ? low + step : low;
}

const MICRO = ONE / 1_000_000n;
/** Dollars move in millionths. What is paid is rounded up, what is received down. */
export function dollars(paid: Amount): Amount {
  const down = (paid / MICRO) * MICRO;
  return down === paid || paid < 0n ? down : down + MICRO;
}
export const feeOn = (m: Rules | null, value: Amount): Amount => (m === null ? 0n : dollars(mul(value, m.takerRate, 'ceil')));
