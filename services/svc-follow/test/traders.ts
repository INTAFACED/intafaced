import { formatAmount, mul, parseAmount as $, SCALE, type Amount } from '@intafaced/ledger-client/money';
import { DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import type { AccountReading, BarReading, MarketReading } from '../src/source.js';

/** 30 December 2026, 08:00 in UTC. Every made-up past ends here. */
export const UNTIL = Date.UTC(2026, 11, 30, 8);
export const NOW = UNTIL + 11 * 60_000;
const text = (value: Amount): string => formatAmount(value);

/** The same numbers for the same seed. */
function dice(seed: number): (most: number) => number {
  let state = seed;
  return (most) => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state % most;
  };
}

export interface Past {
  readonly reading: AccountReading;
  readonly markets: readonly MarketReading[];
  /** Inside an hour the price goes straight from one end to the other. */
  bars(coin: string, span: { readonly barMs: number; readonly startMs: number; readonly endMs: number }): BarReading[];
}
interface Habit {
  readonly seed: number;
  /** Dollars they have, and how many of them one trade is worth. */
  readonly worth: number;
  readonly times: string;
  readonly everyHours: number;
  readonly holdsHours: number;
  /** Of a hundred trades, how many go the right way. */
  readonly right: number;
  readonly markets: readonly {
    readonly coin: string;
    readonly price: string;
    readonly lotDecimals: number;
    readonly gapBps: string | null;
    readonly moves: number;
  }[];
  /** Futures nobody can follow here, on which they made this much. */
  readonly elsewhere?: { readonly made: string };
  readonly knownDays?: number;
}

const DAYS = 95;
/** At most twenty times their money, and half of a twentieth has to stand behind it. */
const STEPS: MarketReading['steps'] = [{ from: '0', mostLeverage: '20', keep: '0.025', less: '0' }];
/** A trader with a habit in prices that wander. They know now and then where the price goes, which is what makes them worth following or not. */
export function trader(habit: Habit): Past {
  const roll = dice(habit.seed);
  const start = UNTIL - DAYS * DAY_MS;
  const hours = DAYS * 24;
  const closes = new Map<string, Amount[]>();
  for (const { coin, price, moves } of habit.markets) {
    const row = [$(price)];
    for (let hour = 0; hour < hours; hour += 1) {
      const last = row.at(-1) ?? SCALE;
      row.push(((last * BigInt(100_000 - moves + roll(2 * moves + 1))) / 100_000_000n) * 1_000n);
    }
    closes.set(coin, row);
  }
  const at = (coin: string, hour: number): Amount => closes.get(coin)?.[Math.max(0, Math.min(hours, hour))] ?? SCALE;
  const fills: AccountReading['fills'] = [];
  const funding: NonNullable<AccountReading['funding']> = [];
  /** What came and went with each trade and each payment. */
  const booked: { readonly atMs: number; readonly cash: Amount; readonly coin: string; readonly size: Amount }[] = [];
  const knownFrom = habit.knownDays === undefined ? null : UNTIL - habit.knownDays * DAY_MS;
  let held: AccountReading['open'] = [];
  let id = 0;
  for (let hour = 2; hour < hours - 1; hour += habit.everyHours) {
    const market = habit.markets[roll(habit.markets.length)];
    if (!market) break;
    const { coin, lotDecimals } = market;
    const out = hour + 1 + roll(habit.holdsHours);
    const rises = at(coin, out) > at(coin, hour);
    const long = roll(100) < habit.right ? rises : !rises;
    const price = at(coin, hour);
    const unit = SCALE / 10n ** BigInt(lotDecimals);
    const size = ((mul($(String(habit.worth)), $(habit.times)) * SCALE) / price / unit) * unit;
    if (size === 0n) continue;
    const put = (when: number, side: 'buy' | 'sell', before: Amount) => {
      const fee = mul(mul(size, at(coin, when)), $('0.00015'));
      const atMs = start + when * HOUR_MS + roll(3_000_000);
      const signed = side === 'buy' ? size : -size;
      booked.push({ atMs, cash: -mul(signed, at(coin, when)) - fee, coin, size: signed });
      fills.push({
        id: String((id += 1)),
        coin,
        side,
        price: text(at(coin, when)),
        size: text(size),
        before: text(before),
        fee: text(fee),
        atMs,
      });
    };
    put(hour, long ? 'buy' : 'sell', 0n);
    for (let paid = hour + 1; paid <= Math.min(out, hours); paid += 1) {
      const amount = -mul(mul(long ? size : -size, at(coin, paid)), $(RATE));
      funding.push({ coin, size: text(long ? size : -size), amount: text(amount), atMs: start + paid * HOUR_MS + 40, hours: 1 });
      booked.push({ atMs: start + paid * HOUR_MS + 40, cash: amount, coin, size: 0n });
    }
    if (out >= hours) {
      held = [{ coin, size: text(long ? size : -size) }];
      break;
    }
    put(out, long ? 'sell' : 'buy', long ? size : -size);
    hour = out;
  }
  if (habit.elsewhere) {
    const [bought, sold] = [UNTIL - 50 * DAY_MS + 7, UNTIL - 20 * DAY_MS + 9];
    fills.push(
      { id: '900001', coin: 'xyz:GOLD', side: 'buy', price: '4000', size: '40', before: '0', fee: '24', atMs: bought },
      { id: '900002', coin: 'xyz:GOLD', side: 'sell', price: '5000', size: '40', before: '40', fee: '24', atMs: sold },
    );
    fills.sort((a, b) => a.atMs - b.atMs);
    // Told in one line a day, and in all it came to nothing.
    for (let day = bought - 7; day < sold; day += DAY_MS) funding.push({ coin: 'xyz:GOLD', size: '40', amount: '0', atMs: day, hours: 24 });
    booked.push({ atMs: sold, cash: $(habit.elsewhere.made), coin: 'xyz:GOLD', size: 0n });
  }
  const worth = Array.from({ length: DAYS + 1 }, (_, day) => {
    const inTime = booked.filter(({ atMs }) => atMs <= start + day * DAY_MS);
    const sum = inTime.reduce((all, { cash, coin, size }) => all + cash + mul(size, at(coin, day * 24)), 0n);
    return { atMs: start + day * DAY_MS, worth: text($(String(habit.worth)) + sum), made: text(sum) };
  });
  const known = <T extends { readonly atMs: number }>(rows: readonly T[]): T[] => rows.filter(({ atMs }) => atMs >= (knownFrom ?? 0));
  return {
    reading: {
      knownFromMs: knownFrom,
      role: 'account',
      others: 0,
      elsewhere: [],
      fills: known(fills),
      open: held,
      openAtMs: UNTIL,
      funding: known(funding),
      worth,
      moves: [],
      purse: { kept: 'apart', dollars: null, futures: worth, moves: [] },
      rates: [],
    },
    markets: [
      ...habit.markets.map(({ coin, lotDecimals, gapBps }) => ({
        coin,
        lotDecimals,
        exchangeFeeBps: '4.5',
        gapBps,
        gone: false,
        margin: 'shared' as const,
        steps: STEPS,
      })),
      ...(habit.elsewhere
        ? [{ coin: 'xyz:GOLD', lotDecimals: 2, exchangeFeeBps: null, gapBps: null, gone: false, margin: 'own' as const, steps: STEPS }]
        : []),
    ],
    bars: (coin, { barMs, startMs, endMs }) => {
      const priceAt = (ms: number): Amount => {
        const [hour, over] = [Math.floor((ms - start) / HOUR_MS), (ms - start) % HOUR_MS];
        const [from, to] = [at(coin, hour), at(coin, hour + 1)];
        return ((from + ((to - from) * BigInt(over)) / BigInt(HOUR_MS)) / 1_000_000n) * 1_000_000n;
      };
      const rows: BarReading[] = [];
      for (let openMs = Math.ceil(startMs / barMs) * barMs; openMs < endMs; openMs += barMs) {
        const [open, close] = [priceAt(openMs), priceAt(openMs + barMs)];
        rows.push([openMs, text(open), text(open > close ? open : close), text(open < close ? open : close), text(close)]);
      }
      return rows;
    },
  };
}

/** What a long pays a short each hour, on every market here. */
export const RATE = '0.0000125';

/** Holds for days, and is right a little more often than not. */
const HOLDER: Habit = {
  seed: 420,
  worth: 200_000,
  times: '0.9',
  everyHours: 9,
  holdsHours: 60,
  right: 58,
  markets: [
    { coin: 'BTC', price: '91200', lotDecimals: 5, gapBps: '0.1', moves: 450 },
    { coin: 'ETH', price: '3140', lotDecimals: 4, gapBps: '0.3', moves: 600 },
    { coin: 'SOL', price: '148', lotDecimals: 2, gapBps: '0.7', moves: 800 },
  ],
};
export const holder = (seed = HOLDER.seed): Past => trader({ ...HOLDER, seed });
/** The same, and a good part of it was made where nobody can follow. */
export const elsewhere = (): Past => trader({ ...HOLDER, elsewhere: { made: '39952' } });
/** In and out within hours for a little each time, at the lowest fees. */
export const scalper = (seed = 257): Past =>
  trader({
    seed,
    worth: 60_000,
    times: '0.8',
    everyHours: 5,
    holdsHours: 2,
    right: 72,
    markets: [
      { coin: 'DOGE', price: '0.182', lotDecimals: 0, gapBps: '1.6', moves: 260 },
      { coin: 'XRP', price: '2.41', lotDecimals: 0, gapBps: '0.9', moves: 220 },
    ],
  });
/**
 * A trade a week. What they left is worked out in a moment, for whoever needs many traders and not what they left.
 * On a market of their own, because each market has one past for everybody.
 */
export const seldom = (): Past =>
  trader({
    seed: 11,
    worth: 60_000,
    times: '0.8',
    everyHours: 160,
    holdsHours: 2,
    right: 60,
    markets: [{ coin: 'LTC', price: '104', lotDecimals: 2, gapBps: '1.6', moves: 260 }],
  });
/**
 * One trade that doubled its price, and $6,000 that came around then without a word: with it behind the trade the copy is a quarter as large as without.
 */
export const unexplained = (): Past => {
  const bought = UNTIL - 60 * DAY_MS;
  const [from, to] = [bought + HOUR_MS, bought + 2 * HOUR_MS];
  const priceAt = (ms: number): Amount => $('100') + ($('100') * BigInt(Math.min(Math.max(ms, from), to) - from)) / BigInt(HOUR_MS);
  const fill = { coin: 'AVAX', size: '60', fee: '0' };
  const worth = [
    { atMs: UNTIL - DAYS * DAY_MS, worth: '2000', made: '0' },
    { atMs: bought + 5 * DAY_MS, worth: '14000', made: '6000' },
    { atMs: UNTIL, worth: '14000', made: '6000' },
  ];
  return {
    reading: {
      knownFromMs: null,
      role: 'account',
      others: 0,
      elsewhere: [],
      fills: [
        { ...fill, id: '1', side: 'buy', price: '100', before: '0', atMs: bought + 60_000 },
        { ...fill, id: '2', side: 'sell', price: '200', before: '60', atMs: to + 60_000 },
      ],
      open: [],
      openAtMs: UNTIL,
      funding: [],
      worth,
      moves: [],
      purse: { kept: 'apart', dollars: null, futures: worth, moves: [] },
      rates: [],
    },
    markets: [{ coin: 'AVAX', lotDecimals: 2, exchangeFeeBps: '4.5', gapBps: '1', gone: false, margin: 'shared', steps: STEPS }],
    bars: (_, { barMs, startMs, endMs }) => {
      const rows: BarReading[] = [];
      for (let openMs = Math.ceil(startMs / barMs) * barMs; openMs < endMs; openMs += barMs) {
        const [open, close] = [text(priceAt(openMs)), text(priceAt(openMs + barMs))];
        rows.push([openMs, open, close, open, close]);
      }
      return rows;
    },
  };
};
/** The exchange tells of the newest ten thousand trades only, and for a machine those are some days. */
export const machine = (): Past =>
  trader({
    seed: 3,
    worth: 900_000,
    times: '0.2',
    everyHours: 1,
    holdsHours: 1,
    right: 55,
    knownDays: 5,
    markets: [{ coin: 'HYPE', price: '33.4', lotDecimals: 2, gapBps: '0.6', moves: 300 }],
  });
