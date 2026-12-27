/**
 * Of several trades without a stop the app names the one whose own worst day would cost most, and the exchange gives only some of these
 * days in one minute. This says which one to ask for next, and whether one that is still missing could change the answer. It has no sums of
 * its own: it asks the app's functions what they would say if a missing worst day were this or that.
 */
import { bareTrades } from '../../../customer/src/next/base/command/questions';
import type { WorstDayMove } from '../../../customer/src/next/base/worst-day';
import type { Reading } from '../../../customer/src/next/night';
import { openIn, symbolOf } from './account';
import { tell, type Told } from './tell';

/** The worst days that are here, by coin. */
export type Have = ReadonlyMap<string, WorstDayMove>;
export interface Compare {
  /** The coins whose worst day the answer needs. */
  readonly coins: readonly string[];
  /** The one to ask for now. Null: none that is left could change the answer. */
  next(have: Have, asked: ReadonlySet<string>): string | null;
  /** `sofar`: how many are compared, while a missing one could still change the answer. */
  answer(have: Have): { readonly told: Told; readonly sofar: { readonly here: number; readonly of: number } | null };
}

/** The app's sentence while it has no history for the worst day. */
const NO_HISTORY = /[Aa] 10% (?:drop|fall|rise) would cost/;
/** The least and the most a worst day can be. What a trade can cost, and how far away its stop may stand, only grow in between. */
const LEAST: WorstDayMove = { down: '0.000001', up: '0.000001' };
const MOST: WorstDayMove = { down: '1', up: '1000000' };

/**
 * Only a guess for the order, and never shown: the exchange allows less leverage where a price moves more. About 15% for a market with 40x,
 * 30% with 10x and 55% with 3x.
 */
function likely(reading: Reading, coin: string): WorstDayMove {
  const most = reading.look.market(coin)?.steps[0]?.maxLeverage ?? 1;
  const move = (0.95 / Math.sqrt(most)).toFixed(6);
  return { down: move, up: move };
}

export function compareOf(reading: Reading, known: readonly string[]): Compare {
  const open = openIn(reading.account).map(({ coin }) => coin);
  const coinOf = (market: string | null) => open.find((coin) => [coin, symbolOf(coin)].includes(market ?? '')) ?? null;
  const daysOf = (have: Have) => Object.fromEntries([...have].map(([coin, move]) => [symbolOf(coin), move]));
  /** What the app would say if each missing worst day were like this. */
  const ifMissing = (have: Have, coins: readonly string[], day: (coin: string) => WorstDayMove) =>
    tell(reading, known, daysOf(new Map([...coins.map((coin) => [coin, day(coin)] as const), ...have]))).safe;
  const guess = (have: Have) => coinOf(ifMissing(have, coins, (coin) => likely(reading, coin)).market);

  const first = tell(reading, known);
  const coins = NO_HISTORY.test(first.safe.why)
    ? [
        ...new Set(
          [first.safe.market, ...bareTrades(first.safe.market, first.hurt.list).map(({ market }) => market)].flatMap(
            (market) => coinOf(market) ?? [],
          ),
        ),
      ]
    : [];
  const alone = (one: string) => (coin: string) => (coin === one ? MOST : LEAST);
  /** A market that is too new has no worst day, and then all are held against the same 10%: the answer without the missing ones says that. */
  const isFinal = (have: Have): boolean => {
    if (coins.every((coin) => have.has(coin))) return true;
    const now = JSON.stringify(tell(reading, known, daysOf(have)).safe);
    const same = (day: (coin: string) => WorstDayMove) => JSON.stringify(ifMissing(have, coins, day)) === now;
    // Each by itself too: the app can't name every trade that costs most, and one like that would hide another that it can name.
    return same(() => LEAST) && same(() => MOST) && coins.every((one) => have.has(one) || same(alone(one)));
  };

  return {
    coins,
    next(have, asked) {
      const left = coins.filter((coin) => !have.has(coin) && !asked.has(coin));
      if (left.length === 0 || isFinal(have)) return null;
      const best = guess(have);
      if (best !== null && left.includes(best)) return best;
      // Those that can still be named come before those that can only move the price of a stop.
      return left.find((coin) => coinOf(ifMissing(have, coins, alone(coin)).market) === coin) ?? left[0]!;
    },
    answer(have) {
      const told = tell(reading, known, daysOf(have));
      if (coins.length < 2 || isFinal(have)) return { told, sofar: null };
      const best = guess(have);
      return {
        told: best === null ? told : tell(reading, known, daysOf(have), symbolOf(best)),
        sofar: { here: coins.filter((coin) => have.has(coin)).length, of: coins.length },
      };
    },
  };
}
