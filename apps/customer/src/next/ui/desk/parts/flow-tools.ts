/** What the depth curve and the trade flow say, worked out from the book and the trades the desk already reads. Sums are exact; only places on the screen are floats. */
import { add, apportion, cmp, div, fromAtoms, max, min, mul, sub, toAtoms, toPixel, toStep } from '../../../base/dec';
import type { Book, Dec, Level, Print } from '../../../plug';

/** One price of the curve: how far from the middle it lies, what waits there, and all that waits up to it. Worth is in the quote currency. */
export interface Step {
  readonly price: Dec;
  readonly away: Dec;
  readonly worth: Dec;
  readonly total: Dec;
}
export interface Curve {
  readonly bids: readonly Step[];
  readonly asks: readonly Step[];
  readonly mid: Dec;
  readonly spread: Dec;
  /** How far from the middle both sides are known. Beyond it one of them ends, so nothing further out is compared. */
  readonly reach: Dec;
  /** The higher of both sums. */
  readonly top: Dec;
  /** Whole shares of both sums, together 100. */
  readonly shares: readonly [bigint, bigint];
}
const HALF = '0.5';
const awayFrom = (mid: Dec, price: Dec): Dec => (cmp(price, mid) < 0 ? sub(mid, price) : sub(price, mid));
function stepsOf(levels: readonly Level[], mid: Dec, reach: Dec): Step[] {
  let total: Dec = '0';
  const out: Step[] = [];
  for (const { price, size } of levels) {
    const away = awayFrom(mid, price);
    if (cmp(away, reach) > 0) break;
    const worth = mul(price, size, 'half-up');
    out.push({ price, away, worth, total: (total = add(total, worth)) });
  }
  return out;
}
/** Both sides as far as the shorter one reaches. Null while a side is empty or the best prices cross: then there is no middle to measure from. */
export function curveOf({ bids, asks }: Pick<Book, 'bids' | 'asks'>): Curve | null {
  const bid = bids[0]?.price,
    ask = asks[0]?.price;
  if (!bid || !ask || cmp(bid, ask) >= 0) return null;
  const mid = mul(add(bid, ask), HALF, 'half-up'),
    reach = min(awayFrom(mid, bids.at(-1)!.price), awayFrom(mid, asks.at(-1)!.price));
  const [b, a] = [stepsOf(bids, mid, reach), stepsOf(asks, mid, reach)],
    [allBids, allAsks] = [b.at(-1)?.total ?? '0', a.at(-1)?.total ?? '0'],
    [first = 0n, second = 0n] = apportion([allBids, allAsks], 100) ?? [];
  return { bids: b, asks: a, mid, spread: sub(ask, bid), reach, top: max(allBids, allAsks), shares: [first, second] };
}
/** What waits up to so far from the middle. Null: nothing yet. */
export function upTo(steps: readonly Step[], away: number): Step | null {
  let found: Step | null = null;
  for (const one of steps) {
    if (toPixel(one.away) > away) break;
    found = one;
  }
  return found;
}
/** The price at which most waits. */
export const wallOf = (steps: readonly Step[]): Step | null =>
  steps.reduce<Step | null>((most, one) => (most && cmp(most.worth, one.worth) >= 0 ? most : one), null);

export interface Hit extends Print {
  readonly worth: Dec;
}
/** The desk keeps the last sixty trades: of a busy coin that is a few seconds. So the box remembers what it saw, but never longer than this. */
export const REMEMBERS = 5 * 60_000;
export const MOST = 1200;
const hitOf = (one: Print): Hit => ({ ...one, worth: mul(one.price, one.size, 'half-up') });
/**
 * The trades of now with the ones seen before behind them, newest first. Only where both lists share a trade is nothing missing between them; otherwise
 * it begins again, because a sum over a hole would be wrong.
 */
export function grow(kept: readonly Hit[], now: readonly Print[]): readonly Hit[] {
  const known = new Map(kept.map((one) => [one.id, one]));
  const fresh = now.map((one) => known.get(one.id) ?? hitOf(one));
  const oldest = now.at(-1),
    newest = now[0];
  if (!oldest || !newest || !now.some((one) => known.has(one.id))) return fresh;
  const here = new Set(now.map((one) => one.id));
  const before = kept.filter((one) => !here.has(one.id) && one.at <= oldest.at && one.at >= newest.at - REMEMBERS);
  return [...fresh, ...before].slice(0, Math.max(MOST, fresh.length));
}

/** What was bought and sold in one piece of time. For drawing only. */
export interface Bar {
  buy: number;
  sell: number;
}
export interface Flow {
  readonly buys: Dec;
  readonly sells: Dec;
  readonly net: Dec;
  readonly shares: readonly [bigint, bigint];
  /** Trades that said which side hit, and those that didn't: they are in no sum. */
  readonly count: number;
  readonly unsided: number;
  readonly from: number;
  readonly to: number;
  /** From the first price to the last, "0.01" is +1 %. */
  readonly move: Dec;
  readonly largest: Hit;
}
/** Null while no trade says which side hit. */
export function flowOf(hits: readonly Hit[]): Flow | null {
  const sided = hits.filter((one) => !one.unsided),
    [last, first] = [sided[0], sided.at(-1)];
  if (!last || !first) return null;
  const totals = { buy: 0n, sell: 0n };
  let largest = last;
  let peak: bigint | undefined;
  for (const hit of sided) {
    const worth = toAtoms(hit.worth);
    totals[hit.side] += worth;
    if (peak === undefined || worth > peak) {
      peak = worth;
      largest = hit;
    }
  }
  const buys = fromAtoms(totals.buy),
    sells = fromAtoms(totals.sell),
    [bought = 0n, sold = 0n] = apportion([buys, sells], 100) ?? [];
  return {
    buys,
    sells,
    net: sub(buys, sells),
    shares: [bought, sold],
    count: sided.length,
    unsided: hits.length - sided.length,
    from: first.at,
    to: last.at,
    move: cmp(first.price, '0') > 0 ? div(sub(last.price, first.price), first.price, 'half-up') : '0',
    largest,
  };
}
const LENGTHS = [0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14_400, 43_200, 86_400].map((s) => s * 1000);
export interface Bars {
  /** How much time one bar holds. */
  readonly each: number;
  /** Oldest first. A piece of time without a trade stands empty. */
  readonly bars: readonly Bar[];
  /** Bought less sold, added up to the end of each bar. */
  readonly running: readonly number[];
}
/** The shortest round length of which no more than `room` bars are needed. They begin on the clock, so a new trade never moves the older ones into other bars. */
export function barsOf(hits: readonly Hit[], room: number): Bars {
  const sided = hits.filter((one) => !one.unsided),
    [last, first] = [sided[0], sided.at(-1)];
  if (!last || !first) return { each: LENGTHS[0]!, bars: [], running: [] };
  const many = (each: number) => Math.floor(last.at / each) - Math.floor(first.at / each) + 1;
  let each = LENGTHS.find((one) => many(one) <= room) ?? LENGTHS.at(-1)!;
  while (many(each) > Math.max(1, room)) each *= 2;
  const start = Math.floor(first.at / each),
    bars: Bar[] = Array.from({ length: many(each) }, () => ({ buy: 0, sell: 0 }));
  for (const one of sided) {
    const bar = bars[Math.floor(one.at / each) - start];
    if (bar) bar[one.side] += toPixel(one.worth);
  }
  let sum = 0;
  return { each, bars, running: bars.map((bar) => (sum += bar.buy - bar.sell)) };
}
/** "0.2 s", "42 s", "2 min 10 s", "3 h 5 min". */
export function lasting(ms: number): string {
  if (ms > 0 && ms < 1000) return `${Math.max(1, Math.round(ms / 100)) / 10} s`;
  const s = Math.max(0, Math.round(ms / 1000));
  const two = (big: number, name: string, small: number, unit: string) => `${big} ${name}${small ? ` ${small} ${unit}` : ''}`;
  if (s < 60) return `${s} s`;
  if (s < 3600) return two(Math.floor(s / 60), 'min', s % 60, 's');
  if (s < 86_400) return two(Math.floor(s / 3600), 'h', Math.floor((s % 3600) / 60), 'min');
  return two(Math.floor(s / 86_400), 'd', Math.floor((s % 86_400) / 3600), 'h');
}

/** Rank by traded value. Keep the most recent first on ties, without moving the source tape. */
export function largestOf(hits: readonly Hit[], rows: number): Hit[] {
  // A comparison against the smallest displayed trade usually suffices. No need to sort the whole window.
  if (rows < 1) return [];
  const top: { hit: Hit; worth: bigint }[] = [];
  for (const hit of hits) {
    const worth = toAtoms(hit.worth);
    if (top.length >= rows && worth <= top[top.length - 1]!.worth) continue;
    let i = top.length;
    while (i && worth > top[i - 1]!.worth) i--;
    top.splice(i, 0, { hit, worth });
    if (top.length > rows) top.pop();
  }
  return top.map((entry) => entry.hit);
}

interface Band {
  low: Dec;
  high: Dec;
  buy: Dec;
  sell: Dec;
  unknown: Dec;
  total: Dec;
}

/** Actual base units traded, never resting liquidity or inferred candle volume. Partition the observed
 * range into equal multiples of a tick, high prices first. Keep unknown sides in the total, in grey. */
export function volumeAtPrice(hits: readonly Hit[], tick: Dec, rows: number): Band[] {
  const first = hits[0];
  if (!first || rows < 1 || cmp(tick, '0') <= 0) return [];
  // One conversion per price and size, even on a full five-minute tape. Keep the
  // original prices for display and round the band width up to a whole tick.
  const trades = hits.map((hit) => ({ hit, price: toAtoms(hit.price) }));
  let low = trades[0]!,
    high = low;
  for (const trade of trades) {
    if (trade.price < low.price) low = trade;
    if (trade.price > high.price) high = trade;
  }
  const width = toAtoms(toStep(div(add(fromAtoms(high.price - low.price), tick), String(rows), 'ceil'), tick, 'ceil'));
  type Trade = (typeof trades)[number];
  const bands = new Map<bigint, { low: Trade; high: Trade; buy: bigint; sell: bigint; unknown: bigint }>();
  for (const trade of trades) {
    // The distance from the minimum is nonnegative, so integer division rounds down.
    const index = (trade.price - low.price) / width;
    let band = bands.get(index);
    if (!band) {
      band = { low: trade, high: trade, buy: 0n, sell: 0n, unknown: 0n };
      bands.set(index, band);
    }
    if (trade.price < band.low.price) band.low = trade;
    if (trade.price > band.high.price) band.high = trade;
    const { hit } = trade;
    band[hit.unsided ? 'unknown' : hit.side] += toAtoms(hit.size);
  }
  return [...bands.values()]
    .sort((a, b) => (a.high.price > b.high.price ? -1 : a.high.price < b.high.price ? 1 : 0))
    .map((b) => ({
      low: b.low.hit.price,
      high: b.high.hit.price,
      buy: fromAtoms(b.buy),
      sell: fromAtoms(b.sell),
      unknown: fromAtoms(b.unknown),
      total: fromAtoms(b.buy + b.sell + b.unknown),
    }));
}
