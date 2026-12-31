import { mul, parseAmount, SCALE, type Amount } from '@intafaced/ledger-client/money';
import { DAY_MS, HOUR_MS } from './run.js';
import type { Bar, Fill, Funding, Market, Move, Purse, Tape, Terms, Worth } from './types.js';

export const $ = parseAmount;
/** A market that lets somebody hold twenty times their money, and wants half of a twentieth behind it. */
export const STEPS_20: Market['steps'] = [{ from: 0n, mostLeverage: $('20'), keep: $('0.025'), less: 0n }];
/** All their money stands behind their futures and nothing else, and everything that came or left is told. */
export const apart = (worth: readonly Worth[], moves: readonly Move[] = []): Purse => ({
  kept: 'apart',
  dollars: null,
  futures: worth,
  moves: moves.map((move) => ({ atMs: move.atMs, futures: move.worth, dollars: move.worth })),
});
/** The same numbers for the same seed. */
export function dice(seed: number): (most: number) => number {
  let state = seed >>> 0 || 1;
  return (most) => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state % most;
  };
}

const START = Date.UTC(2026, 8, 1);
export const TERMS: Terms = {
  money: $('1000'),
  fromMs: START + 2 * DAY_MS,
  untilMs: START + 32 * DAY_MS,
  delayMs: 10_000,
  share: $('1'),
  smallestOrder: $('10'),
  mostLeverage: $('3'),
  mostPerMarket: $('1'),
  mostLoss: $('0.5'),
  atStart: 'leave',
  appFeeBps: $('2.5'),
};

/** A made-up trader in a made-up month: prices that wander, positions that grow, shrink, turn and end, and what holding them cost. */
export function world(seed: number, trades = 200): Tape {
  const roll = dice(seed);
  const worth = $(String(5_000 + roll(500_000)));
  const [fills, funding]: [Fill[], Funding[]] = [[], []];
  const markets = new Map<string, Market>();
  const bars = new Map<string, { barMs: number; rows: Bar[] }[]>();
  const hours = (32 * DAY_MS) / HOUR_MS;
  for (const [n, coin] of ['AAA', 'BBB', 'CCC'].entries()) {
    const lotDecimals = roll(5);
    markets.set(coin, { coin, lotDecimals, exchangeFeeBps: $('4.5'), gapBps: $(String(roll(5))), steps: STEPS_20, margin: 'shared' });
    let price = $(String([60_000, 150, 0.4][n]));
    const rows: Bar[] = [];
    for (let hour = 0; hour < hours; hour += 1) {
      const open = price;
      const close = (open * BigInt(9_900 + roll(201))) / 10_000n;
      const high = ((open > close ? open : close) * BigInt(10_000 + roll(50))) / 10_000n;
      const low = ((open < close ? open : close) * BigInt(10_000 - roll(50))) / 10_000n;
      rows.push({ openMs: START + hour * HOUR_MS, open, high, low, close });
      price = close;
    }
    bars.set(coin, [{ barMs: HOUR_MS, rows }]);
  }
  const held = new Map([...markets.keys()].map((coin) => [coin, 0n]));
  let atMs = START;
  let [hour, id] = [START, 0];
  const pay = (untilMs: number) => {
    for (; hour + HOUR_MS <= untilMs; hour += HOUR_MS)
      for (const [coin, size] of held) {
        const bar = bars.get(coin)?.[0]?.rows[(hour - START) / HOUR_MS];
        if (size !== 0n && bar)
          funding.push({
            coin,
            size,
            amount: -mul(mul(size, bar.close), $(`0.0000${roll(9)}`)),
            atMs: hour + HOUR_MS + roll(90),
            hours: 1,
          });
      }
  };
  for (let n = 0; n < trades; n += 1) {
    atMs += roll(Math.floor((2 * 32 * DAY_MS) / trades));
    if (atMs >= START + 32 * DAY_MS) break;
    pay(atMs);
    const coin = ['AAA', 'BBB', 'CCC'][roll(3)] ?? 'AAA';
    const before = held.get(coin) ?? 0n;
    const bar = bars.get(coin)?.[0]?.rows[Math.floor((atMs - START) / HOUR_MS)];
    if (!bar) break;
    const price = bar.low + ((bar.high - bar.low) * BigInt(roll(101))) / 100n;
    const closes = before !== 0n && roll(3) === 0;
    const size: Amount = closes ? (before < 0n ? -before : before) : (((worth * BigInt(1 + roll(80))) / 100n) * SCALE) / price;
    const side = closes ? (before > 0n ? 'sell' : 'buy') : roll(2) ? 'buy' : 'sell';
    fills.push({ id: String((id += 1)), coin, side, price, size, before, fee: mul(mul(size, price), $('0.00045')), atMs });
    held.set(coin, before + (side === 'buy' ? size : -size));
  }
  pay(START + 32 * DAY_MS);
  return {
    fills,
    knownFromMs: null,
    open: [...held].map(([coin, size]) => ({ coin, size })),
    openAtMs: START + 32 * DAY_MS,
    funding,
    rates: new Map(),
    worth: [{ atMs: START, worth, made: 0n }],
    moves: [],
    purse: apart([{ atMs: START, worth, made: 0n }]),
    markets,
    gone: new Set(),
    bars,
  };
}
