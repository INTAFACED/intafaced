/**
 * BEST CUT solver: finds the globally smallest, cheapest cut that survives a simultaneous multi-market crash.
 *
 * Reuses `live/risk/draft-impact.ts` (`prepareCutContext`, `priceMarketClose`, `evaluatePoolCut`,
 * `cutBreakpointsForPosition`) so there is ZERO second sum for maintenance margins, shared pools,
 * stops, targets, waiting orders, fees, or L2 order book slippage.
 *
 * Exact optimality guarantee:
 *   - Within any single trade `p`, finds the EXACT minimum valid lot count `q*` (respecting `lotSize`,
 *     `minOrderNotional`, and L2 book depth) that survives the crash — using exact piecewise-concave
 *     breakpoint search when non-monotone (multi-level L2 books, hedges, stops/targets, flipping limits,
 *     multi-tier isolated margin) and exact binary search when provably monotone.
 *   - Across all candidate trades in an endangered pool, picks the globally optimal cut under exact
 *     lexicographic order `(exitCost ASC, cutNotional ASC, share ASC, symbol ASC)`:
 *       1. Lowest exact dollar cost of leaving (fee + adverse book slippage) — equivalently maximizing
 *          margin room freed per dollar it costs to get out.
 *       2. Tie-break by smallest cut notional (exact dollar size sold/bought).
 *       3. Tie-break by smallest share of position, then deterministic symbol order.
 *   - When NO single trade can save an endangered pool even at 100%, computes the exact minimum uniform
 *     `{ do: 'close all', only, share }` cut in 0.01% steps (`1..10_000` bps) that survives in one press.
 */
import type { Dec, Draft, MarketId } from '../../../plug.ts';
import {
  cutBreakpointsForPosition,
  evaluatePoolCut,
  formatDec,
  parseDec,
  prepareCutContext,
  priceMarketClose,
  SCALE,
  type CrashScenario,
  type CutContext,
  type CutPoolBaseline,
  type CutPoolEval,
  type ImpactAccount,
} from '../../risk/draft-impact.ts';

/** Exact scan threshold: any position with <= 2,048 valid partial steps is scanned directly for zero-risk exactness. */
const DIRECT_SCAN_MAX_STEPS = 2048n;
const TERNARY_SCAN_WIDTH = 8n;
const SHARE_BPS_FULL = 10_000n;

export interface BestCutOptions {
  /** Markets that cannot currently accept a close order (halted/closed or pending unanswered hold). */
  readonly blockedSymbols?: ReadonlySet<MarketId>;
  /** @internal Override direct-scan threshold (defaults to 2048) so tests can stress the breakpoint solver on small-lot cases. */
  readonly _directScanMaxSteps?: bigint;
}

export interface SingleTradeCut {
  readonly kind: 'single';
  readonly poolKey: string;
  readonly shared: boolean;
  readonly symbol: MarketId;
  readonly side: 'long' | 'short';
  /** Exact base quantity to close (valid multiple of `lotSize`, or full `absSize`). */
  readonly cutBase: Dec;
  /** Exact share in `(0, 1]` such that `judgeClose`'s lot floor lands on `cutBase`. */
  readonly share: Dec;
  /** Exact dollar value of the cut at mark (`ceil(cutBase * mark)`). */
  readonly cutNotional: Dec;
  /** Exact dollar cost of leaving now (taker fee + adverse book slippage vs mark). */
  readonly exitCost: Dec;
  readonly fee: Dec;
  readonly adverseSlippage: Dec;
  readonly fillPrice: Dec;
  /** Pool equity and maintenance margin at the end of the crash AFTER executing this cut. */
  readonly equityAfterFall: Dec;
  readonly mmAfterFall: Dec;
  /** Minimum cushion `eq - mm` across every checkpoint along the crash path (> 0). */
  readonly minCushionAfterFall: Dec | null;
  /** Symbols in this pool that would have been force-closed without the cut. */
  readonly savesSymbols: readonly MarketId[];
  /** Pool equity at risk without the cut (exact non-negative Dec). */
  readonly stake: Dec;
  /** Exact one-press Draft for the usual review screen. */
  readonly draft: Extract<Draft, { do: 'close' }>;
}

export interface PoolUniformCut {
  readonly kind: 'pool';
  readonly poolKey: string;
  readonly shared: boolean;
  readonly symbols: readonly MarketId[];
  /** Exact uniform share in `(0, 1]` (in 0.01% bps steps) for `{ do: 'close all', only, share }`. */
  readonly share: Dec;
  readonly legs: readonly {
    readonly symbol: MarketId;
    readonly side: 'long' | 'short';
    readonly cutBase: Dec;
    readonly cutNotional: Dec;
    readonly exitCost: Dec;
  }[];
  readonly totalCutNotional: Dec;
  readonly totalExitCost: Dec;
  readonly equityAfterFall: Dec;
  readonly mmAfterFall: Dec;
  readonly minCushionAfterFall: Dec | null;
  readonly savesSymbols: readonly MarketId[];
  readonly stake: Dec;
  readonly draft: Extract<Draft, { do: 'close all' }>;
}

export type PoolCutPlan = SingleTradeCut | PoolUniformCut;

export type PoolCutResult =
  | { readonly status: 'safe'; readonly poolKey: string }
  | { readonly status: 'unknown'; readonly poolKey: string; readonly reason: string }
  | {
      readonly status: 'blocked';
      readonly poolKey: string;
      readonly reason: string;
      readonly stake: Dec;
      readonly symbols: readonly MarketId[];
    }
  | {
      readonly status: 'cannot_survive';
      readonly poolKey: string;
      readonly reason: string;
      readonly stake: Dec;
      readonly symbols: readonly MarketId[];
    }
  | { readonly status: 'cut'; readonly poolKey: string; readonly plan: PoolCutPlan };

export type BestCutResult =
  | { readonly status: 'safe'; readonly pools: readonly PoolCutResult[] }
  | { readonly status: 'unknown'; readonly reasons: readonly string[]; readonly pools: readonly PoolCutResult[] }
  | {
      readonly status: 'cut';
      /** Highest-stake endangered pool's globally optimal cut (for the single sentence & button). */
      readonly best: PoolCutPlan;
      readonly pools: readonly PoolCutResult[];
    }
  | {
      readonly status: 'blocked';
      readonly reason: string;
      readonly stake: Dec;
      readonly symbols: readonly MarketId[];
      readonly pools: readonly PoolCutResult[];
    }
  | {
      readonly status: 'cannot_survive';
      readonly reason: string;
      readonly stake: Dec;
      readonly symbols: readonly MarketId[];
      readonly pools: readonly PoolCutResult[];
    };

function divCeil(a: bigint, b: bigint): bigint {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

/**
 * Compute an exact `share` in `(0, 1]` for `{ do: 'close', market, share, kind: 'market' }` such that
 * `judgeClose` (`nearestStep(floor(absSize * share / SCALE), lotSize, 'down')`) lands on the EXACT lot `cutQty`.
 */
export function closeShareForSize(absSize: bigint, cutQty: bigint, lotSize: bigint): Dec {
  if (absSize <= 0n || cutQty >= absSize) return '1';
  if (cutQty <= 0n) return '0';
  let share = divCeil(cutQty * SCALE, absSize);
  if (share >= SCALE) return '1';
  // Guard against ultra-large absSize (> lotSize * SCALE) where ceil could overshoot into the next lot.
  if (lotSize > 0n && (absSize * share) / SCALE >= cutQty + lotSize && share > 1n) {
    const prev = share - 1n;
    if ((absSize * prev) / SCALE >= cutQty) share = prev;
  }
  return formatDec(share);
}

interface ScoredSingle {
  readonly symbol: MarketId;
  readonly side: 'long' | 'short';
  readonly cutQty: bigint;
  readonly shareScaled: bigint;
  readonly share: Dec;
  readonly cutNotional: bigint;
  readonly exitCost: bigint;
  readonly fee: bigint;
  readonly adverseSlippage: bigint;
  readonly fillPrice: bigint;
  readonly evalRes: CutPoolEval;
}

function isBetterSingle(a: ScoredSingle, b: ScoredSingle): boolean {
  if (a.exitCost !== b.exitCost) return a.exitCost < b.exitCost;
  if (a.cutNotional !== b.cutNotional) return a.cutNotional < b.cutNotional;
  if (a.shareScaled !== b.shareScaled) return a.shareScaled < b.shareScaled;
  return a.symbol < b.symbol;
}

type PositionSearchResult =
  | { readonly is: 'found'; readonly candidate: ScoredSingle }
  | { readonly is: 'none'; readonly bookDepthExceeded: boolean }
  | { readonly is: 'unknown'; readonly reason: string; readonly bookDepthExceeded: boolean };

/**
 * Find the EXACT smallest surviving cut `q*` on a single position `symbol` inside `poolKey`.
 * Guaranteed identical to exhaustive enumeration over every valid lot step `k` + full close.
 */
function searchSinglePosition(
  ctx: CutContext,
  poolKey: string,
  symbol: MarketId,
  side: 'long' | 'short',
  directScanMaxSteps: bigint,
): PositionSearchResult {
  const bp = cutBreakpointsForPosition(ctx, poolKey, symbol);
  if (!bp.valid) {
    return {
      is: 'unknown',
      reason: bp.reason ?? `Cannot price close for ${symbol}.`,
      bookDepthExceeded: bp.maxBookPartialStep === 0n && !bp.bookCoversFull,
    };
  }

  const effectiveMaxPartial =
    bp.maxBookPartialStep !== null && bp.maxBookPartialStep < bp.maxPartialStep ? bp.maxBookPartialStep : bp.maxPartialStep;
  const hasPartials = bp.minPartialStep <= effectiveMaxPartial;
  const FULL_SENTINEL = -1n;

  const cache = new Map<bigint, CutPoolEval>();
  let sawUnknown = false;
  let unknownReason: string | null = null;
  let sawDepthExceeded = !bp.bookCoversFull;

  const evalStep = (step: bigint): CutPoolEval => {
    const cached = cache.get(step);
    if (cached) return cached;
    const q = step === FULL_SENTINEL ? bp.absSize : step * bp.lotSize;
    const res = evaluatePoolCut(ctx, poolKey, new Map([[symbol, q]]));
    if (res.bookDepthExceeded) sawDepthExceeded = true;
    if (res.unknown && !res.bookDepthExceeded) {
      sawUnknown = true;
      if (unknownReason === null && res.reason) unknownReason = res.reason;
    }
    cache.set(step, res);
    return res;
  };

  /** Binary search for the smallest surviving integer step in `(loFail, hiPass]` given `evalStep(hiPass).survives === true`. */
  const binaryLeftmost = (loFail: bigint, hiPass: bigint): bigint => {
    let lo = loFail;
    let hi = hiPass;
    while (lo + 1n < hi) {
      const mid = (lo + hi) / 2n;
      if (evalStep(mid).survives) hi = mid;
      else lo = mid;
    }
    // Step down if 1-wei rounding ever made `hi - 1` also survive.
    while (hi > bp.minPartialStep && evalStep(hi - 1n).survives) hi -= 1n;
    return hi;
  };

  let winningStep: bigint | null = null;

  if (hasPartials) {
    const span = effectiveMaxPartial - bp.minPartialStep + 1n;
    if (span <= directScanMaxSteps) {
      for (let k = bp.minPartialStep; k <= effectiveMaxPartial; k += 1n) {
        if (evalStep(k).survives) {
          winningStep = k;
          break;
        }
      }
    } else if (bp.isProvablyMonotone) {
      if (evalStep(bp.minPartialStep).survives) {
        winningStep = bp.minPartialStep;
      } else if (evalStep(effectiveMaxPartial).survives) {
        winningStep = binaryLeftmost(bp.minPartialStep, effectiveMaxPartial);
      }
    } else {
      // Exact piecewise-concave search over all sorted knot intervals [a, b] from left to right.
      const knots = bp.partialKnots;
      for (let i = 0; i < knots.length && winningStep === null; i += 1) {
        const a = knots[i]!;
        if (evalStep(a).survives) {
          winningStep = a;
          break;
        }
        if (i + 1 >= knots.length) break;
        const b = knots[i + 1]!;
        if (b <= a) continue;
        if (evalStep(b).survives) {
          winningStep = binaryLeftmost(a, b);
          break;
        }
        if (b - a <= TERNARY_SCAN_WIDTH * 2n) {
          for (let k = a + 1n; k < b; k += 1n) {
            if (evalStep(k).survives) {
              winningStep = k;
              break;
            }
          }
          continue;
        }
        // Concave peak search on (a, b): `minCushion(k)` is concave on [a, b], so if ANY step in (a, b) survives,
        // the peak has `minCushion > 0` and survives!
        let lo = a;
        let hi = b;
        let hitSurviving: bigint | null = null;
        while (hi - lo > TERNARY_SCAN_WIDTH) {
          const third = (hi - lo) / 3n;
          const m1 = lo + third;
          const m2 = hi - third;
          const e1 = evalStep(m1);
          if (e1.survives) {
            hitSurviving = m1;
            break;
          }
          const e2 = evalStep(m2);
          if (e2.survives) {
            hitSurviving = m2;
            break;
          }
          const c1 = e1.minCushion;
          const c2 = e2.minCushion;
          if (c1 === null || c2 === null) break;
          if (c1 < c2) lo = m1;
          else hi = m2;
        }
        if (hitSurviving !== null) {
          winningStep = binaryLeftmost(a, hitSurviving);
          break;
        }
        for (let k = lo + 1n; k < hi; k += 1n) {
          if (evalStep(k).survives) {
            winningStep = binaryLeftmost(a, k);
            break;
          }
        }
      }
    }
  }

  // Try full close `q = absSize` if no partial step survived and the book covers the full position.
  if (winningStep === null && bp.bookCoversFull) {
    if (evalStep(FULL_SENTINEL).survives) {
      winningStep = FULL_SENTINEL;
    }
  }

  if (winningStep === null) {
    if (sawUnknown) {
      return {
        is: 'unknown',
        reason: unknownReason ?? `Crash survival could not be verified when cutting ${symbol}.`,
        bookDepthExceeded: sawDepthExceeded,
      };
    }
    return { is: 'none', bookDepthExceeded: sawDepthExceeded };
  }

  const cutQty = winningStep === FULL_SENTINEL ? bp.absSize : winningStep * bp.lotSize;
  const quote = priceMarketClose(ctx, symbol, cutQty);
  const evalRes = evalStep(winningStep);
  if (!quote.ok || quote.exitCost === null || quote.cutNotional === null || quote.fee === null || quote.fillPrice === null) {
    return {
      is: 'unknown',
      reason: quote.reason ?? `Cannot price winning cut for ${symbol}.`,
      bookDepthExceeded: quote.bookDepthExceeded,
    };
  }
  const share = closeShareForSize(bp.absSize, cutQty, bp.lotSize);
  const shareScaled = parseDec(share) ?? SCALE;
  return {
    is: 'found',
    candidate: {
      symbol,
      side,
      cutQty,
      shareScaled,
      share,
      cutNotional: quote.cutNotional,
      exitCost: quote.exitCost,
      fee: quote.fee,
      adverseSlippage: quote.adverseSlippage,
      fillPrice: quote.fillPrice,
      evalRes,
    },
  };
}

/** Build the exact per-symbol cuts executed by `{ do: 'close all', only, share }` at `shareBps / 10_000`. */
function cutsForUniformShare(
  ctx: CutContext,
  pool: CutPoolBaseline,
  tradeableSymbols: readonly MarketId[],
  shareBps: bigint,
): { readonly cuts: Map<MarketId, bigint>; readonly activeSymbols: MarketId[] } {
  const cuts = new Map<MarketId, bigint>();
  const activeSymbols: MarketId[] = [];
  const full = shareBps >= SHARE_BPS_FULL;
  const shareScaled = full ? SCALE : (shareBps * SCALE) / SHARE_BPS_FULL;

  for (const m of pool.members) {
    if (!tradeableSymbols.includes(m.symbol)) continue;
    if (m.lotSize === null || m.lotSize <= 0n || m.mark === null || m.mark <= 0n) continue;
    let q: bigint;
    if (full) {
      q = m.absSize;
    } else {
      const raw = (m.absSize * shareScaled) / SCALE;
      q = (raw / m.lotSize) * m.lotSize;
      if (q <= 0n) continue;
      if (q < m.absSize && m.minOrderNotional !== null && m.minOrderNotional > 0n) {
        if ((q * m.mark) / SCALE < m.minOrderNotional) continue;
      }
    }
    if (q > 0n) {
      cuts.set(m.symbol, q);
      activeSymbols.push(m.symbol);
    }
  }
  return { cuts, activeSymbols };
}

/**
 * Fallback when NO single trade in an endangered pool can rescue it:
 * find the exact smallest uniform `share` in 0.01% steps (`1..10_000` bps) for `{ do: 'close all', only, share }`.
 */
function searchUniformPoolCut(
  ctx: CutContext,
  pool: CutPoolBaseline,
  tradeableSymbols: readonly MarketId[],
  stake: Dec,
  savesSymbols: readonly MarketId[],
): { readonly is: 'found'; readonly plan: PoolUniformCut } | { readonly is: 'none'; readonly unknownReason: string | null } {
  if (tradeableSymbols.length < 2) return { is: 'none', unknownReason: null };

  const evalBps = (bps: bigint): { readonly cuts: Map<MarketId, bigint>; readonly active: MarketId[]; readonly res: CutPoolEval } => {
    const { cuts, activeSymbols } = cutsForUniformShare(ctx, pool, tradeableSymbols, bps);
    if (cuts.size === 0) {
      return {
        cuts,
        active: activeSymbols,
        res: {
          ok: true,
          unknown: false,
          reason: null,
          bookDepthExceeded: false,
          survives: false,
          liquidatedInMove: true,
          liquidatedByHorizon: true,
          equityAtCrashEnd: 0n,
          mmAtCrashEnd: 0n,
          minCushion: pool.minCushion,
          totalExitCost: 0n,
          totalCutNotional: 0n,
        },
      };
    }
    return { cuts, active: activeSymbols, res: evaluatePoolCut(ctx, pool.key, cuts) };
  };

  let unknownReason: string | null = null;
  let bestBps: bigint | null = null;
  let bestEval: { readonly cuts: Map<MarketId, bigint>; readonly active: MarketId[]; readonly res: CutPoolEval } | null = null;

  // Check if every tradeable leg in this pool is provably monotone (no shallow books, stops, waiting orders, hedges, or flips).
  let allMonotone = true;
  const rawKnots: bigint[] = [1n, SHARE_BPS_FULL];
  const pushBps = (b: bigint): void => {
    if (b >= 1n && b <= SHARE_BPS_FULL) rawKnots.push(b);
  };

  for (const sym of tradeableSymbols) {
    const bp = cutBreakpointsForPosition(ctx, pool.key, sym);
    if (!bp.valid || !bp.isProvablyMonotone) allMonotone = false;
    if (bp.valid && bp.absSize > 0n) {
      const knotSteps: bigint[] = [...bp.partialKnots, bp.minPartialStep, bp.maxPartialStep];
      if (bp.maxBookPartialStep !== null) knotSteps.push(bp.maxBookPartialStep);
      for (const step of knotSteps) {
        const q = step * bp.lotSize;
        if (q <= 0n || q > bp.absSize) continue;
        const bDown = (q * SHARE_BPS_FULL) / bp.absSize;
        const bUp = (q * SHARE_BPS_FULL + bp.absSize - 1n) / bp.absSize;
        pushBps(bDown - 1n);
        pushBps(bDown);
        pushBps(bDown + 1n);
        pushBps(bUp - 1n);
        pushBps(bUp);
        pushBps(bUp + 1n);
      }
    }
  }

  const evalCache = new Map<bigint, ReturnType<typeof evalBps>>();
  const cachedEval = (bps: bigint): ReturnType<typeof evalBps> => {
    const hit = evalCache.get(bps);
    if (hit) return hit;
    const ev = evalBps(bps);
    if (ev.res.unknown && unknownReason === null && ev.res.reason) unknownReason = ev.res.reason;
    evalCache.set(bps, ev);
    return ev;
  };

  if (allMonotone) {
    const fullCheck = cachedEval(SHARE_BPS_FULL);
    if (fullCheck.res.survives) {
      let lo = 1n;
      let hi = SHARE_BPS_FULL;
      let winEval = fullCheck;
      while (lo < hi) {
        const mid = (lo + hi) / 2n;
        const ev = cachedEval(mid);
        if (ev.res.survives) {
          hi = mid;
          winEval = ev;
        } else {
          lo = mid + 1n;
        }
      }
      bestBps = hi;
      bestEval = winEval;
    }
  } else {
    // Non-monotone fallback (thin L2 books, stops, waiting orders, hedges):
    // Between consecutive critical bps knots (book level edges, depth caps, min-notional jumps, tier/order knots),
    // minCushion(bps) is piecewise concave. Inspect intervals left-to-right so the first surviving bps is globally optimal.
    rawKnots.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const knots: bigint[] = [];
    for (const k of rawKnots) {
      if (knots.length === 0 || knots[knots.length - 1] !== k) knots.push(k);
    }

    const scoreOf = (ev: ReturnType<typeof evalBps>): bigint => {
      if (ev.res.bookDepthExceeded) return -(10n ** 36n);
      if (!ev.res.ok || ev.res.minCushion === null) return -(10n ** 35n);
      return ev.res.minCushion;
    };

    const findFirstSurviving = (loInit: bigint, hiInit: bigint): { bps: bigint; ev: ReturnType<typeof evalBps> } => {
      let lo = loInit;
      let hi = hiInit;
      let win = cachedEval(hi);
      while (lo < hi) {
        const mid = (lo + hi) / 2n;
        const ev = cachedEval(mid);
        if (ev.res.survives) {
          hi = mid;
          win = ev;
        } else {
          lo = mid + 1n;
        }
      }
      return { bps: hi, ev: win };
    };

    for (let i = 0; i < knots.length - 1; i += 1) {
      const a = knots[i]!;
      const b = knots[i + 1]!;
      if (b - a <= 16n) {
        for (let bps = a; bps <= b; bps += 1n) {
          const ev = cachedEval(bps);
          if (ev.res.survives) {
            bestBps = bps;
            bestEval = ev;
            break;
          }
        }
        if (bestBps !== null) break;
        continue;
      }

      const evA = cachedEval(a);
      if (evA.res.survives) {
        bestBps = a;
        bestEval = evA;
        break;
      }
      const evB = cachedEval(b);
      if (evB.res.survives) {
        const found = findFirstSurviving(a + 1n, b);
        bestBps = found.bps;
        bestEval = found.ev;
        break;
      }

      // Neither endpoint survives: ternary search for a concave interior surviving peak on (a, b).
      let l = a;
      let r = b;
      let hitBps: bigint | null = null;
      while (r - l > 6n) {
        const m1 = l + (r - l) / 3n;
        const m2 = r - (r - l) / 3n;
        const e1 = cachedEval(m1);
        if (e1.res.survives) {
          hitBps = m1;
          break;
        }
        const e2 = cachedEval(m2);
        if (e2.res.survives) {
          hitBps = m2;
          break;
        }
        if (scoreOf(e1) < scoreOf(e2)) l = m1;
        else r = m2;
      }
      if (hitBps === null) {
        for (let bps = l; bps <= r; bps += 1n) {
          if (cachedEval(bps).res.survives) {
            hitBps = bps;
            break;
          }
        }
      }
      if (hitBps !== null) {
        const found = findFirstSurviving(a + 1n, hitBps);
        bestBps = found.bps;
        bestEval = found.ev;
        break;
      }
    }
  }

  if (bestBps === null || bestEval === null) {
    return { is: 'none', unknownReason };
  }

  const share = bestBps >= SHARE_BPS_FULL ? '1' : formatDec((bestBps * SCALE) / SHARE_BPS_FULL);
  const memberBySymbol = new Map(pool.members.map((m) => [m.symbol, m]));
  const legs: PoolUniformCut['legs'][number][] = [];
  for (const sym of bestEval.active) {
    const q = bestEval.cuts.get(sym)!;
    const m = memberBySymbol.get(sym)!;
    const quote = priceMarketClose(ctx, sym, q);
    if (!quote.ok || quote.exitCost === null || quote.cutNotional === null) {
      return { is: 'none', unknownReason: quote.reason };
    }
    legs.push({
      symbol: sym,
      side: m.side,
      cutBase: formatDec(q),
      cutNotional: formatDec(quote.cutNotional),
      exitCost: formatDec(quote.exitCost),
    });
  }

  const draft: Extract<Draft, { do: 'close all' }> =
    bestBps >= SHARE_BPS_FULL ? { do: 'close all', only: bestEval.active } : { do: 'close all', only: bestEval.active, share };

  return {
    is: 'found',
    plan: {
      kind: 'pool',
      poolKey: pool.key,
      shared: pool.shared,
      symbols: bestEval.active,
      share,
      legs,
      totalCutNotional: formatDec(bestEval.res.totalCutNotional),
      totalExitCost: formatDec(bestEval.res.totalExitCost),
      equityAfterFall: formatDec(bestEval.res.equityAtCrashEnd ?? 0n),
      mmAfterFall: formatDec(bestEval.res.mmAtCrashEnd),
      minCushionAfterFall: bestEval.res.minCushion !== null ? formatDec(bestEval.res.minCushion) : null,
      savesSymbols,
      stake,
      draft,
    },
  };
}

function solvePool(
  ctx: CutContext,
  pool: CutPoolBaseline,
  blockedSymbols: ReadonlySet<MarketId>,
  directScanMaxSteps: bigint,
): PoolCutResult {
  if (pool.unknownEquity || pool.moveUnknown || pool.carryUnknown || pool.equity === null) {
    return { status: 'unknown', poolKey: pool.key, reason: 'Margin or market figures are missing for this position.' };
  }
  if (!pool.liquidatedInMove && !pool.liquidatedByHorizon) {
    return { status: 'safe', poolKey: pool.key };
  }

  let fallbackNotional = 0n;
  for (const m of pool.members) {
    if (m.mark !== null && m.mark > 0n) fallbackNotional += divCeil(m.absSize * m.mark, SCALE);
  }
  const stakeBig = pool.equity > 0n ? pool.equity : fallbackNotional > 0n ? fallbackNotional : 1n;
  const stake = formatDec(stakeBig);
  const poolSymbols = pool.members.map((m) => m.symbol);
  const savesSymbols = pool.liquidatedSymbols.size > 0 ? [...pool.liquidatedSymbols].sort() : [...poolSymbols].sort();
  const tradeable = pool.members.filter((m) => !blockedSymbols.has(m.symbol));

  if (tradeable.length === 0) {
    return {
      status: 'blocked',
      poolKey: pool.key,
      reason: 'Every affected market is closed or waiting on an order right now.',
      stake,
      symbols: savesSymbols,
    };
  }

  let bestSingle: ScoredSingle | null = null;
  let anyUnknownReason: string | null = null;
  let anyBookDepthExceeded = false;

  for (const m of tradeable) {
    const res = searchSinglePosition(ctx, pool.key, m.symbol, m.side, directScanMaxSteps);
    if (res.is === 'found') {
      if (bestSingle === null || isBetterSingle(res.candidate, bestSingle)) {
        bestSingle = res.candidate;
      }
    } else if (res.is === 'unknown') {
      if (anyUnknownReason === null) anyUnknownReason = res.reason;
      if (res.bookDepthExceeded) anyBookDepthExceeded = true;
    } else if (res.bookDepthExceeded) {
      anyBookDepthExceeded = true;
    }
  }

  if (bestSingle !== null) {
    // If another trade had unreadable fee/book rules (not merely shallow depth), we cannot prove `bestSingle` is globally cheapest!
    if (anyUnknownReason !== null) {
      return { status: 'unknown', poolKey: pool.key, reason: anyUnknownReason };
    }
    const plan: SingleTradeCut = {
      kind: 'single',
      poolKey: pool.key,
      shared: pool.shared,
      symbol: bestSingle.symbol,
      side: bestSingle.side,
      cutBase: formatDec(bestSingle.cutQty),
      share: bestSingle.share,
      cutNotional: formatDec(bestSingle.cutNotional),
      exitCost: formatDec(bestSingle.exitCost),
      fee: formatDec(bestSingle.fee),
      adverseSlippage: formatDec(bestSingle.adverseSlippage),
      fillPrice: formatDec(bestSingle.fillPrice),
      equityAfterFall: formatDec(bestSingle.evalRes.equityAtCrashEnd ?? 0n),
      mmAfterFall: formatDec(bestSingle.evalRes.mmAtCrashEnd),
      minCushionAfterFall: bestSingle.evalRes.minCushion !== null ? formatDec(bestSingle.evalRes.minCushion) : null,
      savesSymbols,
      stake,
      draft: {
        do: 'close',
        market: bestSingle.symbol,
        share: bestSingle.share,
        kind: 'market',
      },
    };
    return { status: 'cut', poolKey: pool.key, plan };
  }

  if (anyUnknownReason !== null) {
    return { status: 'unknown', poolKey: pool.key, reason: anyUnknownReason };
  }

  // No single trade alone could save the pool: try a one-press uniform `{ do: 'close all', only, share }` cut.
  const uniform = searchUniformPoolCut(
    ctx,
    pool,
    tradeable.map((m) => m.symbol),
    stake,
    savesSymbols,
  );
  if (uniform.is === 'found') {
    return { status: 'cut', poolKey: pool.key, plan: uniform.plan };
  }

  if (anyBookDepthExceeded || uniform.unknownReason !== null) {
    return {
      status: 'unknown',
      poolKey: pool.key,
      reason: uniform.unknownReason ?? 'Order book depth does not cover the cut size needed.',
    };
  }

  return {
    status: 'cannot_survive',
    poolKey: pool.key,
    reason: 'No single partial or full close of the open trades survives this move.',
    stake,
    symbols: savesSymbols,
  };
}

/**
 * Pure, deterministic BEST CUT engine.
 * Safe to invoke headlessly from REPLAY (with no person or UI present) and from the live app.
 */
export function findBestCut(account: ImpactAccount, scenario: CrashScenario, options: BestCutOptions = {}): BestCutResult {
  if (account.positions.length === 0) {
    return { status: 'safe', pools: [] };
  }

  const ctx = prepareCutContext(account, scenario);
  if (!ctx.modeSupported || ctx.unknownReasons.length > 0) {
    const reasons = ctx.unknownReasons.length > 0 ? ctx.unknownReasons : ['Account margin mode cannot be read.'];
    return { status: 'unknown', reasons, pools: [] };
  }

  const blocked = options.blockedSymbols ?? new Set<MarketId>();
  const directScanMaxSteps = options._directScanMaxSteps ?? DIRECT_SCAN_MAX_STEPS;
  const poolResults: PoolCutResult[] = [];
  for (const pool of ctx.pools.values()) {
    poolResults.push(solvePool(ctx, pool, blocked, directScanMaxSteps));
  }

  // Pick the highest-stake actionable cut first (forced close with most equity at risk wins).
  const cuts = poolResults
    .filter((r): r is Extract<PoolCutResult, { status: 'cut' }> => r.status === 'cut')
    .sort((a, b) => {
      const sa = parseDec(a.plan.stake) ?? 0n;
      const sb = parseDec(b.plan.stake) ?? 0n;
      if (sa !== sb) return sb > sa ? 1 : -1;
      return a.poolKey < b.poolKey ? -1 : a.poolKey > b.poolKey ? 1 : 0;
    });
  if (cuts.length > 0) {
    return { status: 'cut', best: cuts[0]!.plan, pools: poolResults };
  }

  const unknowns = poolResults.filter((r): r is Extract<PoolCutResult, { status: 'unknown' }> => r.status === 'unknown');
  if (unknowns.length > 0) {
    return { status: 'unknown', reasons: unknowns.map((u) => u.reason), pools: poolResults };
  }

  const blockedPools = poolResults
    .filter((r): r is Extract<PoolCutResult, { status: 'blocked' }> => r.status === 'blocked')
    .sort((a, b) => {
      const sa = parseDec(a.stake) ?? 0n;
      const sb = parseDec(b.stake) ?? 0n;
      return sb > sa ? 1 : sb < sa ? -1 : 0;
    });
  if (blockedPools.length > 0) {
    const top = blockedPools[0]!;
    return { status: 'blocked', reason: top.reason, stake: top.stake, symbols: top.symbols, pools: poolResults };
  }

  const impossible = poolResults
    .filter((r): r is Extract<PoolCutResult, { status: 'cannot_survive' }> => r.status === 'cannot_survive')
    .sort((a, b) => {
      const sa = parseDec(a.stake) ?? 0n;
      const sb = parseDec(b.stake) ?? 0n;
      return sb > sa ? 1 : sb < sa ? -1 : 0;
    });
  if (impossible.length > 0) {
    const top = impossible[0]!;
    return { status: 'cannot_survive', reason: top.reason, stake: top.stake, symbols: top.symbols, pools: poolResults };
  }

  return { status: 'safe', pools: poolResults };
}
