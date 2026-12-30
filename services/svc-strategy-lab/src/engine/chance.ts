import { SCALE, min } from '@intafaced/money-math';
import { need, type Candle } from '../fx.js';
import type { Signal, Wish } from '../signal/signal.js';
import { dice } from './loss.js';
import { runEngine, type EngineInput, type EngineResult } from './run.js';
import { ENOUGH_TRADES } from './trust.js';

/** So many versions that only had luck stand beside one test. */
export const VERSIONS = 100;
/** One that cannot be played as it was dealt, because a share of its money became too small an order, is dealt again. This often in all. */
const MOST_DEALT = 2 * VERSIONS;
/** On average a version must stand differently in at least this share of the candles. Below it, it is hardly another strategy. */
const LEAST_OTHER = 0.05;
/** All that a test is played with, but for the strategy itself. */
export type Setting = Omit<EngineInput, 'signal'>;
/**
 * How a version is played: the same candles, costs, funding and size, but without a stop or a target of its own. It ends when it was dealt to
 * end, so it is in the market exactly as long as the strategy was. A stop could end it earlier, and then the strategy would stand beside
 * versions that had less of a rising market. An order of so many dollars is always sent, also when the version has lost so much that its money
 * would no longer do: the strategy could place all of its own, so the others have to be able to as well.
 */
export const asDealt = (setting: Setting): Setting => ({
  ...setting,
  stopPercent: 10n ** 9n * SCALE,
  targetPercent: null,
  money: 'usd' in setting.size ? 10n ** 12n * SCALE : setting.money,
});

/** The candles, and which of them is the first that may be traded. */
export type Period = Pick<Setting, 'bars' | 'tradeFrom'>;

/** One trade by the candles at whose closes it was decided to begin and to end it. */
interface Stretch {
  readonly long: boolean;
  readonly from: number;
  readonly to: number;
}

/** Why there is no number. `trades`: too few. `alike`: every other arrangement is nearly the same one. `money`: it does not last for them. */
export type NoLuck = 'trades' | 'alike' | 'money';
export interface Luck {
  readonly asGood: number | null;
  readonly why: NoLuck | null;
}
const unknown = (why: NoLuck): Luck => ({ asGood: null, why });

/** A stop ends a trade inside a candle, and the next one can be decided at that candle's close. So the whole candle counts as held. */
function stretchesOf(result: EngineResult, bars: readonly Candle[]): Stretch[] {
  const at = new Map(bars.map((b, i) => [b.t, i]));
  return result.trades.map((t) => ({
    long: t.long,
    from: need(at.get(t.decidedAt)),
    to: need(at.get(t.exitDecidedAt ?? need(t.exit).at)),
  }));
}

function shuffled<T>(all: readonly T[], roll: () => number): T[] {
  const out = [...all];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const k = Math.floor(roll() * (i + 1));
    [out[i], out[k]] = [need(out[k]), need(out[i])];
  }
  return out;
}

/**
 * The same trades at other moments: each with its side and its length, in another order, and with the time between them dealt out by chance.
 * Two can follow each other at one close, as in the engine after a stop. It never sees a price.
 */
function deal(own: readonly Stretch[], { bars, tradeFrom }: Period, seed: number): Stretch[] {
  const roll = dice(seed);
  const free = bars.length - tradeFrom - 1 - own.reduce((sum, s) => sum + s.to - s.from, 0);
  const idle = own.map(() => Math.floor(roll() * (free + 1))).sort((x, y) => x - y);
  let held = tradeFrom;
  return shuffled(own, roll).map(({ long, from, to }, i) => {
    const begin = held + need(idle[i]);
    held += to - from;
    return { long, from: begin, to: begin + to - from };
  });
}

/** Plays such a plan as a strategy would say it, candle by candle. */
function signalOf(plan: readonly Stretch[]): Signal {
  const begins = new Map(plan.map((s) => [s.from, s.long]));
  const ends = new Map(plan.map((s) => [s.to, s.long]));
  let i = -1;
  return {
    next: (): Wish => {
      i += 1;
      const [enter, exit] = [begins.get(i), ends.get(i)];
      return {
        enterLong: enter === true,
        exitLong: exit === true,
        enterShort: enter === false,
        exitShort: exit === false,
        again: enter !== undefined && enter === exit,
      };
    },
  };
}

/** Number, direction, beginning and end of every trade. Anything else would be another comparison than the one the answer names. */
const playedAsDealt = ({ trades }: EngineResult, plan: readonly Stretch[], bars: readonly Candle[]): boolean =>
  trades.length === plan.length &&
  plan.every((s, i) => {
    const t = need(trades[i]);
    return t.long === s.long && t.decidedAt === need(bars[s.from]).t && t.exitDecidedAt === need(bars[s.to]).t;
  });

/** What is held at each candle: 1, -1 or nothing. */
function standing(plan: readonly Stretch[], candles: number): Int8Array {
  const out = new Int8Array(candles);
  for (const s of plan) out.fill(s.long ? 1 : -1, s.from + 1, s.to + 1);
  return out;
}

/**
 * How many of 100 such versions made at least as much. The strategy's own trades are played that way too, and a version counts as soon as it
 * reaches the lower of the two results: a lucky price at a stop is no skill either.
 */
export async function luckIn100(result: EngineResult, setting: Setting, run = runEngine): Promise<Luck> {
  if (result.trades.length < ENOUGH_TRADES) return unknown('trades');
  const { bars, tradeFrom } = setting;
  const own = stretchesOf(result, bars);
  const plans = Array.from({ length: MOST_DEALT }, (_, seed) => deal(own, setting, seed + 1));
  const mine = standing(own, bars.length);
  const other = plans.slice(0, VERSIONS).reduce((sum, plan) => {
    const theirs = standing(plan, bars.length);
    return sum + mine.reduce((n, side, i) => n + (side === theirs[i] ? 0 : 1), 0);
  }, 0);
  if (other < LEAST_OTHER * VERSIONS * (bars.length - tradeFrom)) return unknown('alike');

  const dealt = asDealt(setting);
  const play = (plan: readonly Stretch[]): Promise<EngineResult> => run({ ...dealt, signal: signalOf(plan) });
  const again = await play(own);
  if (!playedAsDealt(again, own, bars)) return unknown('money');
  const reach = min(again.end - dealt.money, result.end - setting.money);
  let [played, asGood] = [0, 0];
  for (const plan of plans) {
    const version = await play(plan);
    // One that came out shorter is never counted, on neither side.
    if (!playedAsDealt(version, plan, bars)) continue;
    if (version.end - dealt.money >= reach) asGood += 1;
    played += 1;
    if (played === VERSIONS) return { asGood, why: null };
  }
  return unknown('money');
}
