import { mul, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { HOUR_MS, type Bars, type Market, type Tape, type Terms } from '@intafaced/follow-sum';
import type { AccountReading, BarReading, MarketReading } from './source.js';

const MINUTE_MS = 60_000;
/** The exchange keeps so many bars of each length, some of them less because time goes on while they are read. */
const BARS_KEPT = 4_900;
export const BAR_MS = { '1m': MINUTE_MS, '5m': 5 * MINUTE_MS, '15m': 15 * MINUTE_MS, '1h': HOUR_MS } as const;
export type BarName = keyof typeof BAR_MS;
const FINE = ['1m', '5m', '15m'] as const;
/** What the finer bars of one trader may ask for in all: about two minutes of this service's share. */
const FINE_WEIGHT = 600;
/**
 * Each market costs a read of its own the first time, so the many that hardly count are left out, and named: what lies beyond 990 of 1,000 of
 * the dollars traded, and beyond the 25 largest.
 */
const MARKETS_MOST = 25;
const MARKETS_PART = 990n;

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

/** The markets of a trader in this time, the most traded first. Whoever joins what is held already needs those as well that they never touched since. */
export function coinsOf(reading: AccountReading, { fromMs, untilMs, atStart }: Span & Pick<Terms, 'atStart'>): string[] {
  const dollars = new Map<string, Amount>();
  let all = ZERO;
  for (const { coin, price, size, atMs } of reading.fills)
    if (atMs >= fromMs && atMs < untilMs) {
      const worth = mul(parseAmount(price), parseAmount(size));
      dollars.set(coin, (dollars.get(coin) ?? ZERO) + worth);
      all += worth;
    }
  let before = ZERO;
  const untouched = atStart === 'join' ? reading.open.map(({ coin }) => coin).filter((coin) => !dollars.has(coin)) : [];
  const traded = [...dollars]
    .sort(([a, x], [b, y]) => (x > y ? -1 : x < y ? 1 : a < b ? -1 : 1))
    .filter(([, worth]) => {
      const counts = before * 1_000n < all * MARKETS_PART;
      before += worth;
      return counts;
    })
    .map(([coin]) => coin);
  return [...traded, ...untouched].slice(0, MARKETS_MOST);
}

/**
 * Which past prices the sum needs. Hours for every market over the whole time: they value what is held. Shorter bars tell the price some seconds after a
 * trade, and only for the stretch in which there were trades; the most traded markets come first, until the share is used up.
 */
export function barsFor(reading: AccountReading, coins: readonly string[], { fromMs, untilMs }: Span): WantedBars[] {
  const wanted: WantedBars[] = coins.map((coin) => ({ coin, bar: '1h', fromMs: fromMs - 3 * HOUR_MS, untilMs }));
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

/** What was read, as the sum takes it. `gapsUnknown`: markets without a live book just now, which get the widest gap of the others. */
export function tapeOf(
  reading: AccountReading,
  markets: readonly MarketReading[],
  bars: ReadonlyMap<string, ReadonlyMap<BarName, readonly BarReading[]>>,
): { readonly tape: Tape; readonly gapsUnknown: number } {
  const gaps = markets.flatMap(({ gapBps }) => (gapBps === null ? [] : [parseAmount(gapBps)]));
  const widest = gaps.reduce((a, b) => (a > b ? a : b), ZERO);
  const known = new Map<string, Market>();
  for (const { coin, lotDecimals, exchangeFeeBps, gapBps } of markets)
    if (exchangeFeeBps !== null)
      known.set(coin, {
        coin,
        lotDecimals,
        exchangeFeeBps: parseAmount(exchangeFeeBps),
        gapBps: gapBps === null ? widest : parseAmount(gapBps),
      });
  return {
    gapsUnknown: markets.filter(({ exchangeFeeBps, gapBps }) => exchangeFeeBps !== null && gapBps === null).length,
    tape: {
      fills: reading.fills.map((fill) => ({
        ...fill,
        price: parseAmount(fill.price),
        size: parseAmount(fill.size),
        before: parseAmount(fill.before),
        // A fee in something else than dollars is only paid for a coin, and coins aren't followed.
        fee: parseAmount(fill.fee ?? '0'),
      })),
      knownFromMs: reading.knownFromMs,
      open: reading.open.map(({ coin, size }) => ({ coin, size: parseAmount(size) })),
      funding: reading.funding?.map((row) => ({ ...row, size: parseAmount(row.size), amount: parseAmount(row.amount) })) ?? null,
      worth: reading.worth.map(({ atMs, worth, made }) => ({ atMs, worth: parseAmount(worth), made: parseAmount(made) })),
      moves: reading.moves.map(({ atMs, worth }) => ({ atMs, worth: parseAmount(worth) })),
      markets: known,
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
