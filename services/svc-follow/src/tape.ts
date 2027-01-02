import { div, mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  DAY_MS,
  holdsStop,
  HOUR_MS,
  type Bars,
  type Funding,
  type Fill,
  type Market,
  type Run,
  type Tape,
  type Terms,
} from '@intafaced/follow-sum';
import type { AccountReading, BarReading, MarketReading } from './source.js';

const MINUTE_MS = 60_000;
/** The exchange keeps so many bars of each length, some of them less because time goes on while they are read. */
export const BARS_KEPT = 4_900;
export const BAR_MS = { '1m': MINUTE_MS, '5m': 5 * MINUTE_MS, '15m': 15 * MINUTE_MS, '1h': HOUR_MS } as const;
export type BarName = keyof typeof BAR_MS;
const FINE = ['1m', '5m', '15m'] as const;
/** What the finer bars of one trader may ask for in all: about two minutes of this service's share. */
const FINE_WEIGHT = 600;
/** Each market costs a read of its own the first time: for more of them than this there is no answer, and none that leaves some out. */
export const MARKETS_MOST = 100;
/** What may be left out: markets on which they traded less than a hundredth of their money, all of them together. */
const CRUMBS = 100n;

export interface WantedBars {
  readonly coin: string;
  readonly bar: BarName;
  readonly fromMs: number;
  readonly untilMs: number;
}
export interface Span {
  readonly fromMs: number;
  readonly untilMs: number;
}

/**
 * The markets of a trader in this time, the most traded first. Whoever joins what is held already needs those as well that they never touched since.
 *
 * A trade that was opened and closed can't bring or take more than was traded, so crumbs that are small beside the trader's own money can't change the
 * answer. Small beside all they traded is no measure: whoever turns their money over a hundred times has it all in one hundredth of that.
 */
export function coinsOf(reading: AccountReading, { fromMs, untilMs, atStart, share }: Span & Pick<Terms, 'atStart' | 'share'>): string[] {
  const dollars = new Map<string, Amount>();
  const held = new Set(reading.open.map(({ coin }) => coin));
  for (const { coin, price, size, atMs, before } of reading.fills)
    if (atMs >= fromMs && atMs < untilMs) {
      if (!dollars.has(coin) && parseAmount(before) !== ZERO) held.add(coin);
      dollars.set(coin, (dollars.get(coin) ?? ZERO) + mul(parseAmount(price), parseAmount(size)));
    }
  const money = reading.worth.filter(({ atMs }) => atMs >= fromMs && atMs <= untilMs).map(({ worth }) => parseAmount(worth));
  const least = money.reduce((a, b) => (a < b ? a : b), money[0] ?? ZERO);
  let crumbs = ZERO;
  const traded = [...dollars]
    .sort(([a, x], [b, y]) => (x > y ? 1 : x < y ? -1 : a < b ? 1 : -1))
    .filter(([coin, worth]) => {
      if (!held.has(coin)) crumbs += mul(worth, share, 'ceil');
      return held.has(coin) || crumbs * CRUMBS > least;
    })
    .map(([coin]) => coin)
    .reverse();
  const untouched = atStart === 'join' ? reading.open.map(({ coin }) => coin).filter((coin) => !dollars.has(coin)) : [];
  return [...traded, ...untouched];
}

/** From when to when they held something of it in this time, with room for whoever comes later. */
function heldIn(reading: AccountReading, coin: string, { fromMs, untilMs }: Span): Span {
  const inside = reading.fills.filter((fill) => fill.coin === coin && fill.atMs >= fromMs && fill.atMs < untilMs);
  const [first, last] = [inside[0], inside.at(-1)];
  if (!first || !last) return { fromMs: fromMs - 3 * HOUR_MS, untilMs };
  const isOut = parseAmount(last.before) === (last.side === 'buy' ? -parseAmount(last.size) : parseAmount(last.size));
  return {
    fromMs: parseAmount(first.before) === ZERO ? Math.floor(first.atMs / HOUR_MS) * HOUR_MS - 3 * HOUR_MS : fromMs - 3 * HOUR_MS,
    untilMs: isOut ? Math.min(untilMs, Math.ceil(last.atMs / HOUR_MS) * HOUR_MS + 3 * HOUR_MS) : untilMs,
  };
}

/**
 * Which past prices the sum needs. Hours for every market as long as something of it was held: they value it. Shorter bars tell the price some seconds after a
 * trade, and only for the stretch in which there were trades; the most traded markets come first, until the share is used up.
 */
export function barsFor(reading: AccountReading, coins: readonly string[], { fromMs, untilMs }: Span): WantedBars[] {
  const wanted: WantedBars[] = coins.map((coin) => ({ coin, bar: '1h', ...heldIn(reading, coin, { fromMs, untilMs }) }));
  let left = FINE_WEIGHT;
  for (const coin of coins) {
    const times = reading.fills.filter((fill) => fill.coin === coin).map(({ atMs }) => atMs);
    let newer = untilMs;
    for (const bar of FINE) {
      const barMs = BAR_MS[bar];
      const older = untilMs - BARS_KEPT * barMs;
      const inside = times.filter((atMs) => atMs >= Math.max(older, fromMs) && atMs < newer);
      newer = older;
      const [first, last] = [inside[0], inside.at(-1)];
      if (first === undefined || last === undefined) continue;
      const from = Math.max(older, Math.floor((first - HOUR_MS) / HOUR_MS) * HOUR_MS);
      const until = Math.min(untilMs, Math.ceil((last + 2 * HOUR_MS) / HOUR_MS) * HOUR_MS);
      const weight = 20 + Math.ceil((until - from) / barMs / 60);
      if (weight > left) continue;
      left -= weight;
      wanted.push({ coin, bar, fromMs: Math.ceil(from / barMs) * barMs, untilMs: until });
    }
  }
  return wanted;
}

/** So many reads of the exchange's hourly rates one trader may cost. What they don't reach stays unknown. */
const RATE_READS = 24;
/** One read tells 500 hours. */
const RATE_DAYS = 20;
/** Which of the exchange's hourly rates tell what the trader's own payments don't (`untoldDays`). The stretches with the most such hours come first. */
export function ratesFor(
  untold: Run['untold'],
  { untilMs }: Pick<Span, 'untilMs'>,
): readonly { readonly coin: string; readonly startMs: number; readonly endMs: number }[] {
  const reads: { coin: string; startMs: number; endMs: number; hours: number }[] = [];
  for (const { coin, dayMs, hours } of untold) {
    const last = reads.at(-1);
    const isSame = last !== undefined && last.coin === coin && dayMs - last.startMs < RATE_DAYS * DAY_MS;
    const read = isSame ? last : { coin, startMs: dayMs, endMs: 0, hours: 0 };
    if (!isSame) reads.push(read);
    // The payment of a full hour is written down some moments after it.
    read.endMs = Math.min(dayMs + DAY_MS - 1, untilMs + PAID_WITHIN_MS);
    read.hours += hours;
  }
  return reads
    .sort((a, b) => b.hours - a.hours)
    .slice(0, RATE_READS)
    .map(({ coin, startMs, endMs }) => ({ coin, startMs, endMs }));
}

const fillsOf = (fills: AccountReading['fills']): Fill[] =>
  fills.map((fill) => ({
    ...fill,
    price: parseAmount(fill.price),
    size: parseAmount(fill.size),
    before: parseAmount(fill.before),
    // A fee in something else than dollars is only paid for a coin, and coins aren't followed.
    fee: parseAmount(fill.fee ?? '0'),
  }));
const openOf = (open: AccountReading['open']): Tape['open'] => open.map(({ coin, size }) => ({ coin, size: parseAmount(size) }));
const fundingOf = (funding: NonNullable<AccountReading['funding']>): Funding[] =>
  funding.map((row) => ({ ...row, size: parseAmount(row.size), amount: parseAmount(row.amount) }));
function ratesOf(rates: AccountReading['rates']): Map<string, Map<number, Amount>> {
  const by = new Map<string, Map<number, Amount>>();
  for (const { coin, atMs, rate } of rates) {
    const hours = by.get(coin) ?? new Map<number, Amount>();
    by.set(coin, hours.set(Math.round(atMs / HOUR_MS) * HOUR_MS, parseAmount(rate)));
  }
  return by;
}

const amountOrNull = (text: string | null): Amount | null => (text === null ? null : parseAmount(text));
/** Null: it can't be followed here. `gap`: for one without a live book just now. */
export function marketOf({ coin, lotDecimals, exchangeFeeBps, gapBps, margin, steps }: MarketReading, gap: Amount = ZERO): Market | null {
  if (exchangeFeeBps === null || steps.length === 0) return null;
  return {
    coin,
    lotDecimals,
    exchangeFeeBps: parseAmount(exchangeFeeBps),
    gapBps: gapBps === null ? gap : parseAmount(gapBps),
    margin,
    steps: steps.map(({ from, mostLeverage, keep, less }) => ({
      from: parseAmount(from),
      mostLeverage: parseAmount(mostLeverage),
      keep: parseAmount(keep),
      less: parseAmount(less),
    })),
  };
}
/** Whether somebody with a stop so far away can follow in this market. */
export const canFollowIn = (market: MarketReading, stop: Amount | null | undefined): boolean => {
  const one = marketOf(market);
  return one !== null && holdsStop(one, stop ?? null);
};
interface Prices {
  readonly markets: readonly MarketReading[];
  readonly bars: ReadonlyMap<string, ReadonlyMap<BarName, readonly BarReading[]>>;
}
/**
 * What was read, as the sum takes it. `gapsUnknown`: markets without a live book just now, which get the widest gap of the others. `stopFails`: markets
 * where a stop so far away wouldn't hold, so nothing is opened there.
 */
export function tapeOf(
  reading: AccountReading,
  { markets, bars, stop }: Prices & { readonly stop: Amount | null | undefined },
): { readonly tape: Tape; readonly gapsUnknown: number; readonly stopFails: ReadonlySet<string> } {
  const gaps = markets.flatMap(({ gapBps }) => (gapBps === null ? [] : [parseAmount(gapBps)]));
  const widest = gaps.reduce((a, b) => (a > b ? a : b), ZERO);
  const known = new Map<string, Market>();
  const stopFails = new Set<string>();
  for (const market of markets) {
    const one = marketOf(market, widest);
    if (one && holdsStop(one, stop ?? null)) known.set(market.coin, one);
    else if (one) stopFails.add(market.coin);
  }
  return {
    stopFails,
    gapsUnknown: markets.filter(({ coin, gapBps }) => known.has(coin) && gapBps === null).length,
    tape: {
      fills: fillsOf(reading.fills),
      knownFromMs: reading.knownFromMs,
      open: openOf(reading.open),
      openAtMs: reading.openAtMs,
      funding: reading.funding && fundingOf(reading.funding),
      rates: ratesOf(reading.rates),
      worth: reading.worth.map(({ atMs, worth, made }) => ({ atMs, worth: parseAmount(worth), made: parseAmount(made) })),
      moves: reading.moves.map(({ atMs, worth }) => ({ atMs, worth: parseAmount(worth) })),
      purse: {
        kept: reading.purse.kept,
        dollars: amountOrNull(reading.purse.dollars),
        futures: reading.purse.futures.map(({ atMs, worth, made }) => ({ atMs, worth: parseAmount(worth), made: parseAmount(made) })),
        moves:
          reading.purse.moves?.map(({ atMs, futures, dollars }) => ({
            atMs,
            futures: amountOrNull(futures),
            dollars: amountOrNull(dollars),
          })) ?? null,
      },
      markets: known,
      gone: new Set(markets.filter(({ gone }) => gone).map(({ coin }) => coin)),
      bars: new Map(
        [...bars].map(([coin, lengths]) => [
          coin,
          [...lengths].map(([bar, rows]): Bars => ({
            barMs: BAR_MS[bar],
            rows: rows.map(([openMs, open, high, low, close]) => ({
              openMs,
              open: parseAmount(open),
              high: parseAmount(high),
              low: parseAmount(low),
              close: parseAmount(close),
            })),
          })),
        ]),
      ),
    },
  };
}

/** The hour of all these in which a price went farthest, from its lowest to its highest or the other way: 100 to 78 is 0.22, 78 to 100 is 0.282. */
export function sharpestOf(
  bars: Tape['bars'],
  { fromMs, untilMs }: Span,
): { readonly coin: string; readonly atMs: number; readonly part: Amount } | null {
  let most: ReturnType<typeof sharpestOf> = null;
  for (const [coin, lengths] of bars)
    for (const { barMs, rows } of lengths) {
      if (barMs !== HOUR_MS) continue;
      for (const { openMs, open, high, low, close } of rows) {
        if (openMs < fromMs || openMs >= untilMs || low <= ZERO) continue;
        const part = div(high - low, close < open ? high : low, 'ceil');
        if (most === null || part > most.part) most = { coin, atMs: openMs, part };
      }
    }
  return most;
}

/** What holding cost is read in pieces of so many days at most, and between two of them somebody sees that it goes on. */
const PIECE_DAYS = 10;
/** The payment of a whole hour is in the exchange's record so soon after it. */
export const PAID_WITHIN_MS = 2 * MINUTE_MS;
/** So many lines one piece may have: the reader stops at 6,000, and then nothing of it is known. One market has one each hour. */
const PIECE_LINES = 5_000;
/**
 * The pieces from the oldest on, each moment in exactly one of them. The time ends at a whole hour, and the payment of that hour is told some
 * moments after it, so the last piece ends a little later.
 * Older payments come as one line for a whole day, so every piece begins with a day. Whoever holds many markets at once has shorter ones.
 */
export function piecesOf(
  { fills, open }: Pick<AccountReading, 'fills' | 'open'>,
  { fromMs, untilMs }: Span,
): readonly { readonly startMs: number; readonly endMs: number }[] {
  const markets = new Set([...fills, ...open].map(({ coin }) => coin)).size;
  const pieceMs = DAY_MS * Math.max(1, Math.min(PIECE_DAYS, Math.floor(PIECE_LINES / 24 / Math.max(1, markets))));
  const pieces: { startMs: number; endMs: number }[] = [];
  for (let at = Math.floor(fromMs / DAY_MS) * DAY_MS; at < untilMs; at += pieceMs)
    pieces.push({ startMs: at, endMs: at + pieceMs >= untilMs ? untilMs + PAID_WITHIN_MS : at + pieceMs - 1 });
  return pieces;
}
