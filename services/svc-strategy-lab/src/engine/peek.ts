import { need, type Candle } from '../fx.js';
import type { Period } from './chance.js';
import type { EngineResult, Fill } from './run.js';

/** Runs a whole test over these candles, starting from nothing. */
export type Play = (bars: readonly Candle[]) => Promise<EngineResult>;

export interface PeekResult {
  /** Cut points tried. 0: there was nothing to try. */
  readonly cuts: number;
  /** Open time of the first candle at which a false future changed the past. */
  readonly caughtAt: number | null;
}

/** A future that never was: every price after the cut mirrored around the last true close, so what rose now falls. */
export function falseFuture(bars: readonly Candle[], cut: number): Candle[] {
  const pivot = need(bars[cut]).c;
  const least = pivot / 100n + 1n;
  const mirror = (p: bigint): bigint => {
    const m = 2n * pivot - p;
    return m < least ? least : m;
  };
  return bars.map((b, i) => (i <= cut ? b : { t: b.t, o: mirror(b.o), h: mirror(b.l), l: mirror(b.h), c: mirror(b.c), v: b.v / 2n + 1n }));
}

/** Everything a run did up to the close of a candle, in text. */
function pastOf(result: EngineResult, { tradeFrom, cut, at }: { tradeFrom: number; cut: number; at: number }): string {
  const fill = (f: Fill): string => `${f.at}:${f.buy ? 'b' : 's'}:${f.size}:${f.price}`;
  const fills = result.trades
    .flatMap((t) => (t.exit === null || t.exitKind === 'end' ? [t.entry] : [t.entry, t.exit]))
    .filter((f) => f.at <= at);
  return [...result.decisions.slice(0, Math.max(0, cut - tradeFrom + 1)), ...fills.map(fill)].join(' ');
}

/**
 * Swaps the candles after a cut for false ones and asks whether anything before the cut changed. A strategy or an engine that looks
 * ahead gives itself away at the cut, because it saw something else there. The cuts sit on candles where it decided something: that is
 * where looking ahead would pay.
 */
export async function lookForPeeking(
  play: Play,
  { bars, tradeFrom, truth, most = 12 }: Period & { readonly truth: EngineResult; readonly most?: number },
): Promise<PeekResult> {
  const decided = truth.decisions.flatMap((d, i) => (d === '-/-' ? [] : [tradeFrom + i])).filter((i) => i < bars.length - 1);
  const evenly = <T>(all: readonly T[], n: number): T[] =>
    all.length <= n ? [...all] : Array.from({ length: n }, (_, k) => need(all[Math.floor((k * all.length) / n)]));
  const span = bars.length - 1 - tradeFrom;
  const quiet = [0.25, 0.75].map((share) => tradeFrom + Math.floor(span * share));
  const cuts = [...new Set([...evenly(decided, most - quiet.length), ...quiet])]
    .filter((i) => i >= tradeFrom && i < bars.length - 1)
    .sort((a, b) => a - b);
  for (const cut of cuts) {
    const at = need(bars[cut]).t;
    // A few false candles are enough for the fills that follow, and keep the check short.
    const shown = falseFuture(bars.slice(0, cut + 20), cut);
    const other = await play(shown);
    if (pastOf(other, { tradeFrom, cut, at }) !== pastOf(truth, { tradeFrom, cut, at })) return { cuts: cuts.length, caughtAt: at };
  }
  return { cuts: cuts.length, caughtAt: null };
}
