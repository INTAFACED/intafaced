/**
 * BEST CUT solver: finds the globally cheapest cut that survives a simultaneous multi-market crash,
 * plus exact before/after liquidation drop thresholds along that same crash ray.
 *
 * Reuses `live/risk/draft-impact.ts` (`prepareCutContext`, `priceMarketClose`, `evaluatePoolCut`,
 * `cutBreakpointsForPosition`) so there is ZERO second sum for maintenance margins, shared pools,
 * stops, targets, waiting orders, fees, or L2 order book slippage.
 *
 * Exact optimality guarantee:
 *   - Within any single trade `p`, prefers clean partial cuts that leave a real position behind
 *     (strictly below `fullCloseSnapShare`, default 85%, AND remaining notional >= `minOrderNotional`).
 *     If surviving requires selling so much that hardly anything is left, snaps honestly to full close
 *     (`share: '1'`, "Close SOL?") whenever full close survives; only falls back to residual `[85%, 100%)`
 *     partials if full close itself fails (e.g. shallow L2 book or broken hedge).
 *   - Within any valid range, finds the EXACT minimum valid lot count `q*` (respecting `lotSize`,
 *     `minOrderNotional`, and L2 book depth) using exact piecewise-concave breakpoint search when
 *     non-monotone and exact binary search when provably monotone.
 *   - Across all candidate trades in an endangered pool, picks the globally optimal cut under exact
 *     lexicographic order `(exitCost ASC, cutNotional ASC, share ASC, symbol ASC)`:
 *       1. Lowest exact dollar cost of leaving (fee + adverse book slippage).
 *       2. Tie-break by smallest cut notional (exact dollar size sold/bought).
 *       3. Tie-break by smallest share of position, then deterministic symbol order.
 *   - When NO single trade can save an endangered pool even at 100%, computes the exact minimum uniform
 *     `{ do: 'close all', only, share }` cut in 0.01% steps (`1..10_000` bps) that survives in one press
 *     (snapping >= 85% to full close-all when full close-all survives).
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
const MAX_RAY_LAMBDA = 32n * SCALE;

/** Default near-full-close snap share: cutting >= 85% leaves hardly anything behind, so say "Close SOL?" honestly. */
export const DEFAULT_FULL_CLOSE_SNAP_SHARE: Dec = '0.85';

export interface BestCutOptions {
  /** Markets that cannot currently accept a close order (halted/closed or pending unanswered hold). */
  readonly blockedSymbols?: ReadonlySet<MarketId>;
  /**
   * Share threshold in `(0, 1]` at or above which a partial cut snaps to a clean full close (`share: '1'`, "Close SOL?")
   * whenever full close survives. Defaults to `'0.85'`. Pass `'1'` or `null` to disable near-full snapping.
   */
  readonly fullCloseSnapShare?: Dec | null;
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

export interface PoolDropBenefit {
  readonly poolKey: string;
  readonly direction: 'drop' | 'rise' | 'move';
  /** Exact weighted move share along the scenario ray that liquidates the pool BEFORE the cut (`'0'` if liquidated now). */
  readonly beforeDrop: Dec;
  /**
   * Exact conservative move share that liquidates the pool AFTER the cut (`null` when all pool trades are closed,
   * when remaining longs survive even a 100% drop to $0, or when remaining trades survive past `afterMoreThan`).
   */
  readonly afterDrop: Dec | null;
  /** True when the cut closes every open trade in this pool (nothing left open in it). */
  readonly closedAllInPool: boolean;
  /** True when remaining open longs survive even a 100% drop to $0. */
  readonly afterSurvivesFull: boolean;
  /** Verified lower bound when remaining trades (e.g. low-leverage shorts) still survive beyond the max tested ray multiple. */
  readonly afterMoreThan: Dec | null;
  /**
   * Non-null ONLY when exactly one trade remains open in the pool AND the scenario's per-coin moves were non-uniform,
   * in which case `afterDrop` is that single remaining coin's exact own liquidation move (matching the review's liquidation price).
   */
  readonly singleRemainingSymbol: MarketId | null;
}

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

function divFloor(a: bigint, b: bigint): bigint {
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

function divCeil(a: bigint, b: bigint): bigint {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

function absBig(v: bigint): bigint {
  return v < 0n ? -v : v;
}

function resolveSnapShare(raw: Dec | null | undefined): bigint | null {
  if (raw === null) return null;
  const parsed = parseDec(raw === undefined ? DEFAULT_FULL_CLOSE_SNAP_SHARE : raw);
  if (parsed === null || parsed <= 0n || parsed >= SCALE) return null;
  return parsed;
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

/**
 * Largest integer partial step `k <= effectiveMaxPartial` that leaves a meaningful position behind:
 *   1. `k * lotSize * SCALE < absSize * snapShareScaled` (strictly below the snap share, e.g. < 85%), AND
 *   2. if `minOrderNotional > 0`: `((absSize - k * lotSize) * mark) / SCALE >= minOrderNotional` (no untradeable dust).
 */
export function cleanMaxPartialStepOf(
  absSize: bigint,
  lotSize: bigint,
  mark: bigint | null,
  minOrderNotional: bigint | null,
  effectiveMaxPartial: bigint,
  snapShareScaled: bigint,
): bigint {
  if (absSize <= 0n || lotSize <= 0n || effectiveMaxPartial <= 0n) return 0n;
  // Strictly less than absSize * snapShareScaled / SCALE => max q = floor((absSize * snapShareScaled - 1) / SCALE).
  const maxQByShare = (absSize * snapShareScaled - 1n) / SCALE;
  let maxStep = maxQByShare > 0n ? maxQByShare / lotSize : 0n;
  if (maxStep > effectiveMaxPartial) maxStep = effectiveMaxPartial;

  if (mark !== null && mark > 0n && minOrderNotional !== null && minOrderNotional > 0n) {
    // Remaining q_rem = absSize - k * lotSize must satisfy (q_rem * mark) / SCALE >= minOrderNotional,
    // i.e. q_rem >= ceil(minOrderNotional * SCALE / mark) => k * lotSize <= absSize - minRemQty.
    const minRemQty = divCeil(minOrderNotional * SCALE, mark);
    if (absSize <= minRemQty) return 0n;
    const maxStepByDust = (absSize - minRemQty) / lotSize;
    if (maxStepByDust < maxStep) maxStep = maxStepByDust;
  }
  return maxStep > 0n ? maxStep : 0n;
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
 * Find the EXACT optimal surviving cut `q*` on a single position `symbol` inside `poolKey`.
 * Guaranteed identical to clean-room exhaustive enumeration with the same near-full-close snap rule.
 */
function searchSinglePosition(
  ctx: CutContext,
  poolKey: string,
  symbol: MarketId,
  side: 'long' | 'short',
  directScanMaxSteps: bigint,
  snapShareScaled: bigint | null,
): PositionSearchResult {
  const bp = cutBreakpointsForPosition(ctx, poolKey, symbol);
  if (!bp.valid) {
    return {
      is: 'unknown',
      reason: bp.reason ?? `Cannot price close for ${symbol}.`,
      bookDepthExceeded: bp.maxBookPartialStep === 0n && !bp.bookCoversFull,
    };
  }

  const pool = ctx.pools.get(poolKey);
  const member = pool?.members.find((m) => m.symbol === symbol);
  const effectiveMaxPartial =
    bp.maxBookPartialStep !== null && bp.maxBookPartialStep < bp.maxPartialStep ? bp.maxBookPartialStep : bp.maxPartialStep;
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
  const binaryLeftmost = (loFail: bigint, hiPass: bigint, minAllowed: bigint): bigint => {
    let lo = loFail;
    let hi = hiPass;
    while (lo + 1n < hi) {
      const mid = (lo + hi) / 2n;
      if (evalStep(mid).survives) hi = mid;
      else lo = mid;
    }
    while (hi > minAllowed && evalStep(hi - 1n).survives) hi -= 1n;
    return hi;
  };

  /** Exact leftmost surviving step inside `[rangeLo, rangeHi]`, or `null` if none survives. */
  const searchPartialRange = (rangeLo: bigint, rangeHi: bigint): bigint | null => {
    if (rangeLo > rangeHi) return null;
    const span = rangeHi - rangeLo + 1n;
    if (span <= directScanMaxSteps) {
      for (let k = rangeLo; k <= rangeHi; k += 1n) {
        if (evalStep(k).survives) return k;
      }
      return null;
    }
    if (bp.isProvablyMonotone) {
      if (evalStep(rangeLo).survives) return rangeLo;
      if (evalStep(rangeHi).survives) return binaryLeftmost(rangeLo, rangeHi, rangeLo);
      return null;
    }

    // Clip sorted knots to [rangeLo, rangeHi], preserving exact piecewise-concave segments.
    const knots: bigint[] = [rangeLo];
    for (const k of bp.partialKnots) {
      if (k > rangeLo && k < rangeHi && knots[knots.length - 1] !== k) knots.push(k);
    }
    if (knots[knots.length - 1] !== rangeHi) knots.push(rangeHi);

    for (let i = 0; i < knots.length; i += 1) {
      const a = knots[i]!;
      if (evalStep(a).survives) return a;
      if (i + 1 >= knots.length) break;
      const b = knots[i + 1]!;
      if (b <= a) continue;
      if (evalStep(b).survives) return binaryLeftmost(a, b, rangeLo);
      if (b - a <= TERNARY_SCAN_WIDTH * 2n) {
        for (let k = a + 1n; k < b; k += 1n) {
          if (evalStep(k).survives) return k;
        }
        continue;
      }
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
      if (hitSurviving !== null) return binaryLeftmost(a, hitSurviving, rangeLo);
      for (let k = lo + 1n; k < hi; k += 1n) {
        if (evalStep(k).survives) return binaryLeftmost(a, k, rangeLo);
      }
    }
    return null;
  };

  let winningStep: bigint | null = null;

  if (snapShareScaled !== null) {
    const cleanMax = cleanMaxPartialStepOf(
      bp.absSize,
      bp.lotSize,
      member?.mark ?? null,
      member?.minOrderNotional ?? null,
      effectiveMaxPartial,
      snapShareScaled,
    );
    // Phase 1: search clean partials that leave a meaningful remaining position.
    if (bp.minPartialStep <= cleanMax) {
      winningStep = searchPartialRange(bp.minPartialStep, cleanMax);
    }
    // Phase 2: if surviving requires selling >= snapShare or leaving untradeable dust, prefer full close ("Close SOL?").
    if (winningStep === null && bp.bookCoversFull && evalStep(FULL_SENTINEL).survives) {
      winningStep = FULL_SENTINEL;
    }
    // Phase 3: fallback to residual near-full partials ONLY if full close itself failed (e.g. thin book or broken hedge).
    if (winningStep === null) {
      const residualLo = cleanMax + 1n > bp.minPartialStep ? cleanMax + 1n : bp.minPartialStep;
      if (residualLo <= effectiveMaxPartial) {
        winningStep = searchPartialRange(residualLo, effectiveMaxPartial);
      }
    }
  } else {
    // Unsnapped exact mode: all partials first, then full close.
    if (bp.minPartialStep <= effectiveMaxPartial) {
      winningStep = searchPartialRange(bp.minPartialStep, effectiveMaxPartial);
    }
    if (winningStep === null && bp.bookCoversFull && evalStep(FULL_SENTINEL).survives) {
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
 * find the exact smallest uniform `share` in 0.01% steps (`1..10_000` bps) for `{ do: 'close all', only, share }`
 * (snapping >= `fullCloseSnapShare` to full close-all when full close-all survives).
 */
function searchUniformPoolCut(
  ctx: CutContext,
  pool: CutPoolBaseline,
  tradeableSymbols: readonly MarketId[],
  stake: Dec,
  savesSymbols: readonly MarketId[],
  snapShareScaled: bigint | null,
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

  // Near-full uniform snap: if surviving requires closing >= snapShare of every trade, say "Close both trades?" honestly.
  if (snapShareScaled !== null && bestBps < SHARE_BPS_FULL) {
    const snapBps = divCeil(snapShareScaled * SHARE_BPS_FULL, SCALE);
    if (bestBps >= snapBps) {
      const fullCheck = cachedEval(SHARE_BPS_FULL);
      if (fullCheck.res.survives) {
        bestBps = SHARE_BPS_FULL;
        bestEval = fullCheck;
      }
    }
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
  snapShareScaled: bigint | null,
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
    const res = searchSinglePosition(ctx, pool.key, m.symbol, m.side, directScanMaxSteps, snapShareScaled);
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

  const uniform = searchUniformPoolCut(
    ctx,
    pool,
    tradeable.map((m) => m.symbol),
    stake,
    savesSymbols,
    snapShareScaled,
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
 * Compute exact before-cut and after-cut liquidation drop thresholds along the real co-movement ray of `scenario`
 * for an arbitrary cut map `cuts` (symbol -> exact base quantity closed), reusing `prepareCutContext` + `evaluatePoolCut`
 * directly (zero duplicate liquidation math).
 */
export function poolLiquidationDropForCuts(
  account: ImpactAccount,
  scenario: CrashScenario,
  poolKey: string,
  cutMap: ReadonlyMap<MarketId, bigint>,
): PoolDropBenefit | null {
  const baseCtx = prepareCutContext(account, scenario);
  const pool = baseCtx.pools.get(poolKey);
  if (!baseCtx.modeSupported || !pool || pool.unknownEquity || pool.equity === null) return null;

  const markBySymbol = new Map<MarketId, bigint>();
  for (const m of account.markets) {
    const mk = parseDec(m.mark);
    if (mk !== null && mk > 0n) markBySymbol.set(m.symbol, mk);
  }
  for (const p of account.positions) {
    const mk = parseDec(p.markPrice);
    if (mk !== null && mk > 0n) markBySymbol.set(p.symbol, mk);
  }

  const targetBySymbol = new Map<MarketId, bigint>();
  for (const [sym, rawPx] of Object.entries(scenario.prices)) {
    const px = parseDec(rawPx);
    if (px === null || px < 0n) return null;
    targetBySymbol.set(sym, px);
  }

  // Classify ray direction, uniformity, and remaining pool positions after the cut.
  let allDown = true;
  let anyDown = false;
  let allUp = true;
  let anyUp = false;
  let firstRelMove: bigint | null = null;
  let isUniform = true;

  const origMembers: { symbol: MarketId; signedSize: bigint; absSize: bigint; mark: bigint; delta: bigint }[] = [];
  const remMembers: { symbol: MarketId; signedSize: bigint; absSize: bigint; mark: bigint; delta: bigint }[] = [];

  for (const m of pool.members) {
    const mk = m.mark;
    if (mk === null || mk <= 0n) return null;
    const to = targetBySymbol.get(m.symbol) ?? mk;
    const delta = to - mk;
    if (delta < 0n) {
      anyDown = true;
      allUp = false;
    } else if (delta > 0n) {
      anyUp = true;
      allDown = false;
    }
    const rel = divFloor(delta * SCALE, mk);
    if (firstRelMove === null) firstRelMove = rel;
    else if (absBig(rel - firstRelMove) > SCALE / 10_000n) isUniform = false;

    const signed = m.side === 'long' ? m.absSize : -m.absSize;
    origMembers.push({ symbol: m.symbol, signedSize: signed, absSize: m.absSize, mark: mk, delta });

    const cutQ = cutMap.get(m.symbol) ?? 0n;
    const remAbs = m.absSize > cutQ ? m.absSize - cutQ : 0n;
    if (remAbs > 0n) {
      remMembers.push({
        symbol: m.symbol,
        signedSize: m.side === 'long' ? remAbs : -remAbs,
        absSize: remAbs,
        mark: mk,
        delta,
      });
    }
  }

  const direction: 'drop' | 'rise' | 'move' = allDown && anyDown ? 'drop' : allUp && anyUp ? 'rise' : 'move';

  const scenarioAt = (lambda: bigint): CrashScenario => {
    const prices: Record<MarketId, Dec> = {};
    for (const [sym, to] of targetBySymbol) {
      const mk = markBySymbol.get(sym);
      if (mk === undefined) {
        prices[sym] = formatDec(to);
        continue;
      }
      const delta = to - mk;
      let px: bigint;
      if (delta < 0n) {
        px = mk + divFloor(delta * lambda, SCALE);
        if (px < 0n) px = 0n;
      } else if (delta > 0n) {
        px = mk + divCeil(delta * lambda, SCALE);
      } else {
        px = mk;
      }
      prices[sym] = formatDec(px);
    }
    return {
      prices,
      horizonDays: scenario.horizonDays,
      includeCarry: scenario.includeCarry === true,
    };
  };

  /** Exact portfolio headline move at scalar `lambda` along the original ray (linear in `lambda`, capped at 100% on drops). */
  const rayHeadlineAt = (lambda: bigint, roundUp: boolean): bigint => {
    let totalNotional = 0n;
    let totalLoss = 0n;
    for (const m of origMembers) {
      const move = m.delta < 0n ? -divFloor(-m.delta * lambda, SCALE) : m.delta > 0n ? divCeil(m.delta * lambda, SCALE) : 0n;
      const clampedPx = m.mark + move < 0n ? 0n : m.mark + move;
      totalLoss -= divFloor(m.signedSize * (clampedPx - m.mark), SCALE);
      totalNotional += divCeil(m.absSize * m.mark, SCALE);
    }
    if (totalNotional <= 0n || totalLoss <= 0n) return 0n;
    const share = roundUp ? divCeil(totalLoss * SCALE, totalNotional) : divFloor(totalLoss * SCALE, totalNotional);
    return direction === 'drop' && share > SCALE ? SCALE : share;
  };

  const singleCoinDropAt = (member: (typeof remMembers)[number], lambda: bigint): bigint => {
    const move =
      member.delta < 0n ? -divFloor(-member.delta * lambda, SCALE) : member.delta > 0n ? divCeil(member.delta * lambda, SCALE) : 0n;
    const px = member.mark + move < 0n ? 0n : member.mark + move;
    const diff = absBig(px - member.mark);
    return divFloor(diff * SCALE, member.mark);
  };

  const survivesAt = (lambda: bigint, cuts: ReadonlyMap<MarketId, bigint>): boolean => {
    const trialCtx = prepareCutContext(account, scenarioAt(lambda));
    const ev = evaluatePoolCut(trialCtx, poolKey, cuts);
    return ev.ok && !ev.unknown && ev.survives;
  };

  // 1. Exact before-cut liquidation drop threshold (binary search lambda in [0, SCALE]).
  const emptyCuts = new Map<MarketId, bigint>();
  if (survivesAt(SCALE, emptyCuts)) return null;
  const alreadyAtLiquidation = !survivesAt(0n, emptyCuts);
  let beforeDropBig = 0n;
  if (!alreadyAtLiquidation) {
    let lo = 0n;
    let hi = SCALE;
    for (let i = 0; i < 24 && hi - lo > 1n; i += 1) {
      const mid = (lo + hi) / 2n;
      if (survivesAt(mid, emptyCuts)) lo = mid;
      else hi = mid;
    }
    beforeDropBig = rayHeadlineAt(hi, true);
    // If the pool survives at mark (lambda=0) yet net ray loss is <= 0 (e.g. liquidation came from carry/orders on a hedged ray),
    // a single "% drop" cannot describe the trigger honestly — return null rather than claiming "at forced close right now".
    if (beforeDropBig <= 0n) return null;
  }

  // 2. Exact after-cut liquidation drop threshold.
  if (remMembers.length === 0) {
    return {
      poolKey,
      direction,
      beforeDrop: formatDec(beforeDropBig),
      afterDrop: null,
      closedAllInPool: true,
      afterSurvivesFull: false,
      afterMoreThan: null,
      singleRemainingSymbol: null,
    };
  }

  const singleRemaining = remMembers.length === 1 && !isUniform ? remMembers[0]! : null;

  // Handle drafts that survive below lambda=SCALE (e.g. live mark ticked slightly adversely after button click, or manual smaller cut).
  if (!survivesAt(SCALE, cutMap)) {
    if (!survivesAt(0n, cutMap)) {
      return {
        poolKey,
        direction,
        beforeDrop: formatDec(beforeDropBig),
        afterDrop: null,
        closedAllInPool: false,
        afterSurvivesFull: false,
        afterMoreThan: null,
        singleRemainingSymbol: singleRemaining?.symbol ?? null,
      };
    }
    let lo = 0n;
    let hi = SCALE;
    for (let i = 0; i < 24 && hi - lo > 1n; i += 1) {
      const mid = (lo + hi) / 2n;
      if (survivesAt(mid, cutMap)) lo = mid;
      else hi = mid;
    }
    const afterDropBig = singleRemaining ? singleCoinDropAt(singleRemaining, lo) : rayHeadlineAt(lo, false);
    return {
      poolKey,
      direction,
      beforeDrop: formatDec(beforeDropBig),
      afterDrop: afterDropBig > 0n ? formatDec(afterDropBig) : null,
      closedAllInPool: false,
      afterSurvivesFull: false,
      afterMoreThan: null,
      singleRemainingSymbol: singleRemaining?.symbol ?? null,
    };
  }

  // Check if every remaining member is a downward-moving long that hits $0 at a finite lambda.
  const allRemLongsMovingDown = remMembers.every((m) => m.signedSize > 0n && m.delta < 0n);
  let zeroLambda = 0n;
  if (allRemLongsMovingDown) {
    for (const m of remMembers) {
      const need = divCeil(m.mark * SCALE, -m.delta);
      if (need > zeroLambda) zeroLambda = need;
    }
    if (zeroLambda < SCALE) zeroLambda = SCALE;
    if (survivesAt(zeroLambda, cutMap)) {
      return {
        poolKey,
        direction,
        beforeDrop: formatDec(beforeDropBig),
        afterDrop: null,
        closedAllInPool: false,
        afterSurvivesFull: true,
        afterMoreThan: null,
        singleRemainingSymbol: singleRemaining?.symbol ?? null,
      };
    }
  }

  let lo = SCALE;
  let hi = allRemLongsMovingDown ? zeroLambda : 2n * SCALE;
  if (!allRemLongsMovingDown) {
    while (hi < MAX_RAY_LAMBDA && survivesAt(hi, cutMap)) {
      lo = hi;
      hi *= 2n;
      if (hi > MAX_RAY_LAMBDA) hi = MAX_RAY_LAMBDA;
    }
    if (survivesAt(hi, cutMap)) {
      const bound = singleRemaining ? singleCoinDropAt(singleRemaining, hi) : rayHeadlineAt(hi, false);
      return {
        poolKey,
        direction,
        beforeDrop: formatDec(beforeDropBig),
        afterDrop: null,
        closedAllInPool: false,
        afterSurvivesFull: false,
        afterMoreThan: bound > 0n ? formatDec(bound) : null,
        singleRemainingSymbol: singleRemaining?.symbol ?? null,
      };
    }
  }

  for (let i = 0; i < 28 && hi - lo > 1n; i += 1) {
    const mid = (lo + hi) / 2n;
    if (survivesAt(mid, cutMap)) lo = mid;
    else hi = mid;
  }

  const afterDropBig = singleRemaining ? singleCoinDropAt(singleRemaining, lo) : rayHeadlineAt(lo, false);
  return {
    poolKey,
    direction,
    beforeDrop: formatDec(beforeDropBig),
    afterDrop: afterDropBig > 0n ? formatDec(afterDropBig) : null,
    closedAllInPool: false,
    afterSurvivesFull: false,
    afterMoreThan: null,
    singleRemainingSymbol: singleRemaining?.symbol ?? null,
  };
}

/**
 * Compute exact before-cut and after-cut liquidation drop thresholds for a solved `PoolCutPlan`.
 */
export function poolLiquidationDrop(account: ImpactAccount, scenario: CrashScenario, plan: PoolCutPlan): PoolDropBenefit | null {
  const cutMap = new Map<MarketId, bigint>();
  if (plan.kind === 'single') {
    const q = parseDec(plan.cutBase);
    if (q === null || q <= 0n) return null;
    cutMap.set(plan.symbol, q);
  } else {
    for (const leg of plan.legs) {
      const q = parseDec(leg.cutBase);
      if (q === null || q <= 0n) return null;
      cutMap.set(leg.symbol, q);
    }
  }
  return poolLiquidationDropForCuts(account, scenario, plan.poolKey, cutMap);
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
  const snapShareScaled = resolveSnapShare(options.fullCloseSnapShare);
  const poolResults: PoolCutResult[] = [];
  for (const pool of ctx.pools.values()) {
    poolResults.push(solvePool(ctx, pool, blocked, directScanMaxSteps, snapShareScaled));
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
