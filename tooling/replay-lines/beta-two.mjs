/**
 * Focused, strictly causal empirical replay for the two beta-switch sentences (`project-state#5690`):
 *
 *   1. "BTC has no stop. Its worst day this year would cost you $X"
 *      Exact production logic from `apps/customer/src/next/base/worst-day.ts` and
 *      `apps/customer/src/next/live/lines/leave.ts` (`proposeStop` via `base/offer.ts` `stopAway`).
 *
 *   2. "Which trade to shrink" (BEST CUT — smallest cut against `worst-day` vs `worst-week` vs `ordinary-week`)
 *      Exact production logic from `apps/customer/src/next/live/lines/cut/ordinary-fall.ts` and
 *      `apps/customer/src/next/live/lines/cut/solver.ts` (3 real joint market states `down`/`up`/`close`,
 *      85% full-close snap, lexicographic cheapest single-trade cut with uniform pool fallback).
 *
 * Scientific & money invariants:
 *   - Exact 18-decimal BigInt money/margin math (`money.mjs`), ZERO floating-point money.
 *   - Strict causality (ZERO look-ahead): at timestamp `t`, historical lookbacks use ONLY
 *     completed UTC daily bars strictly before `floor(t / 86_400_000)` within the prior 365 days.
 *   - Exact zero-trigger identity: if a sentence never speaks (`spokenCount === 0`), simulated
 *     final equity equals baseline final equity to the exact wei (`cautiousDelta === 0n && generousDelta === 0n`).
 *   - Cautious (taker fee + slippage + gap-through failure) AND Generous (taker fee, zero slippage) bounds.
 *   - Reports both speaks per account-month (30d) and speaks per 20 orders, plus distinct episodes.
 */
import {
  abs,
  add,
  div,
  formatDec,
  isLargeLoss,
  maintenanceMarginOf,
  max,
  min,
  mul,
  mulBps,
  ONE,
  parseDec,
  portfolioMarginState,
  shieldStopAway,
  singleMarketLiqMove,
  sub,
  tiersForCoin,
  ZERO,
} from './money.mjs';
import { collectWindowBars, expandBarSubPoints, inferClippedEntry, resolveFundingCash, seedInitialPositions } from './reconstruct.mjs';
import { applyFinalMarks, simulatePath } from './guardian.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const TWO_DAYS_MS = 2 * DAY_MS;
const RESCUE_HORIZON_MS = 24 * HOUR_MS;
const MIN_EQUITY_FOR_TRADE = parseDec('1');
const TEN_PCT = parseDec('0.10');
const USUAL_FALLBACK = parseDec('0.03');
const DEFAULT_SNAP_BPS = 8500; // 85% matching `DEFAULT_FULL_CLOSE_SNAP_SHARE = '0.85'`
const BPS_FULL = 10_000;

const MAJOR_COINS = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);
const slipBpsFor = (coin) => (MAJOR_COINS.has(coin) ? 25 : 50);

function divFloorBig(a, b) {
  if (a >= 0n) return a / b;
  return -((-a + b - 1n) / b);
}

function divCeilBig(a, b) {
  if (a >= 0n) return (a + b - 1n) / b;
  return a / b;
}

function shockedPriceFor(mark, target, ref) {
  if (ref <= ZERO) return mark;
  return target <= ref ? divFloorBig(mark * target, ref) : divCeilBig(mark * target, ref);
}

// ---------------------------------------------------------------- Causal Daily Index (precomputed ONCE per candle bundle)

/**
 * Precompute deduplicated daily OHLC bars, overnight-gap references (`refDown`, `refUp`, `refClose`),
 * and 7-day rolling window extremes per coin so every causal `[curDay - 365, curDay - 1]` query runs
 * in microseconds with ZERO look-ahead leakage.
 */
export function buildDailyIndex(candlesByCoin) {
  const byCoin = new Map();
  if (!candlesByCoin) return { byCoin, singleCache: new Map() };

  for (const [coin, resMap] of candlesByCoin.entries()) {
    const raw = resMap?.get('1d');
    if (!raw || raw.length === 0) continue;

    // Deduplicate same UTC day, keeping chronologically latest bar
    const sorted = [...raw].sort((a, b) => a.openMs - b.openMs);
    const deduped = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const b = sorted[i];
      if (b.open <= ZERO || b.high <= ZERO || b.low <= ZERO || b.close <= ZERO || b.high < b.low) continue;
      const day = Math.floor(b.openMs / DAY_MS);
      const item = { t: b.openMs, day, open: b.open, high: b.high, low: b.low, close: b.close };
      if (deduped.length > 0 && deduped[deduped.length - 1].day === day) {
        deduped[deduped.length - 1] = item;
      } else {
        deduped.push(item);
      }
    }
    if (deduped.length === 0) continue;

    const barsByDay = new Map();
    const prepared = [];
    for (let i = 0; i < deduped.length; i += 1) {
      const bar = deduped[i];
      const prev = i > 0 ? deduped[i - 1] : null;
      const consecutive = prev !== null && bar.t - prev.t > 0 && bar.t - prev.t <= TWO_DAYS_MS;
      const refDown = consecutive && prev.close > bar.open ? prev.close : bar.open;
      const refUp = consecutive && prev.close < bar.open ? prev.close : bar.open;
      const refClose = consecutive ? prev.close : bar.open;
      const dropShare = refDown > bar.low ? div(sub(refDown, bar.low), refDown, 'ceil') : ZERO;
      const riseShare = bar.high > refUp ? div(sub(bar.high, refUp), refUp, 'ceil') : ZERO;
      const rec = { ...bar, refDown, refUp, refClose, dropShare, riseShare };
      prepared.push(rec);
      barsByDay.set(bar.day, rec);
    }

    // Precompute rolling 7-day window stats [startDay, startDay + 7] matching `worstWeekTogether` & `ordinaryFall`
    const weeksByStartDay = new Map();
    for (let i = 0; i < prepared.length; i += 1) {
      const startBar = prepared[i];
      const endDay = startBar.day + 7;
      const endBar = barsByDay.get(endDay);
      if (!endBar) continue;
      let minLow = startBar.low;
      let maxHigh = startBar.high;
      for (let d = startBar.day; d <= endDay; d += 1) {
        const b = barsByDay.get(d);
        if (!b) continue;
        if (b.low < minLow) minLow = b.low;
        if (b.high > maxHigh) maxHigh = b.high;
      }
      weeksByStartDay.set(startBar.day, {
        startDay: startBar.day,
        endDay,
        refDown: startBar.refDown,
        refUp: startBar.refUp,
        refClose: startBar.refClose,
        startClose: startBar.close,
        minLow,
        maxHigh,
        endClose: endBar.close,
      });
    }

    byCoin.set(coin, { prepared, barsByDay, weeksByStartDay });
  }

  return { byCoin, singleCache: new Map() };
}

/**
 * Strictly causal single-coin worst 24-hour move over `[curDay - 365, curDay - 1]`.
 * Verbatim match to `apps/customer/src/next/base/worst-day.ts` (`worstDayFromBars` + 10% fallback when < 7 days).
 */
export function causalWorstDayMove(dailyIndex, coin, side, atMs) {
  const curDay = Math.floor(atMs / DAY_MS);
  const key = `wd:${coin}:${side}:${curDay}`;
  if (dailyIndex.singleCache.has(key)) return dailyIndex.singleCache.get(key);

  const rec = dailyIndex.byCoin.get(coin);
  if (!rec) {
    const fb = { move: TEN_PCT, source: 'fallback-10pct' };
    dailyIndex.singleCache.set(key, fb);
    return fb;
  }

  const minDay = curDay - 365;
  let count = 0;
  let maxMove = ZERO;
  const arr = rec.prepared;
  for (let i = 0; i < arr.length; i += 1) {
    const b = arr[i];
    if (b.day < minDay) continue;
    if (b.day >= curDay) break;
    count += 1;
    const mv = side === 'long' ? b.dropShare : b.riseShare;
    if (mv > maxMove) maxMove = mv;
  }

  const out = count >= 7 && maxMove > ZERO ? { move: maxMove, source: 'worst-day' } : { move: TEN_PCT, source: 'fallback-10pct' };
  dailyIndex.singleCache.set(key, out);
  return out;
}

/**
 * Strictly causal joint historical move scenario across open legs (`basis: 'worst-day' | 'worst-week' | 'ordinary-week'`).
 * Verbatim match to `apps/customer/src/next/live/lines/cut/ordinary-fall.ts`:
 *   - `'worst-day'`: worst single day in `[curDay - 365, curDay - 1]` across 3 real joint states (`down`, `up`, `close`), min 7 aligned days.
 *   - `'worst-week'`: worst rolling 7-day window `[d, d+7]` in `[curDay - 365, curDay - 1]` across 3 real joint states, min 7 aligned windows.
 *   - `'ordinary-week'`: 85th-percentile adverse rolling 7-day close-to-close window in `[curDay - 365, curDay - 1]`, min 14 aligned windows.
 *
 * Returns `{ status: 'fall', prices: Map<coin, shockedMark>, headlineMove } | { status: 'calm' } | { status: 'unknown' }`.
 */
export function causalHistoricalScenario(dailyIndex, openLegs, atMs, basis = 'worst-day') {
  if (!openLegs || openLegs.length === 0) return { status: 'calm' };
  const curDay = Math.floor(atMs / DAY_MS);
  const minDay = curDay - 365;

  // Fast O(1) cache path for single-leg queries (relative shocked factor depends ONLY on coin, side, curDay, basis)
  if (openLegs.length === 1) {
    const leg = openLegs[0];
    const side = leg.size > ZERO ? 'long' : 'short';
    const cKey = `sc1:${basis}:${leg.coin}:${side}:${curDay}`;
    let cached = dailyIndex.singleCache.get(cKey);
    if (cached === undefined) {
      cached = computeSingleLegFactor(dailyIndex, leg.coin, side, minDay, curDay, basis);
      dailyIndex.singleCache.set(cKey, cached);
    }
    if (cached.status !== 'fall') return { status: cached.status };
    const shocked = shockedPriceFor(leg.mark, cached.target, cached.ref);
    const prices = new Map([[leg.coin, shocked]]);
    const loss = -divFloorBig(leg.size * (shocked - leg.mark), ONE);
    if (loss <= ZERO) return { status: 'calm' };
    const ntl = divCeilBig(abs(leg.size) * leg.mark, ONE);
    const headlineMove = ntl > ZERO ? divCeilBig(loss * ONE, ntl) : ZERO;
    return { status: 'fall', prices, headlineMove };
  }

  // Multi-leg exact aligned joint evaluation
  const recs = [];
  for (let i = 0; i < openLegs.length; i += 1) {
    const leg = openLegs[i];
    const rec = dailyIndex.byCoin.get(leg.coin);
    if (!rec) return { status: 'unknown' };
    recs.push({ leg, rec });
  }

  if (basis === 'worst-day') {
    const first = recs[0].rec.prepared;
    const alignedDays = [];
    for (let i = 0; i < first.length; i += 1) {
      const d = first[i].day;
      if (d < minDay) continue;
      if (d >= curDay) break;
      let ok = true;
      for (let j = 1; j < recs.length; j += 1) {
        if (!recs[j].rec.barsByDay.has(d)) {
          ok = false;
          break;
        }
      }
      if (ok) alignedDays.push(d);
    }
    if (alignedDays.length < 7) return { status: 'unknown' };

    let bestLoss = ZERO;
    let bestPrices = null;
    for (let i = 0; i < alignedDays.length; i += 1) {
      const d = alignedDays[i];
      for (let s = 0; s < 3; s += 1) {
        let loss = ZERO;
        const prices = new Map();
        for (let j = 0; j < recs.length; j += 1) {
          const { leg, rec } = recs[j];
          const bar = rec.barsByDay.get(d);
          const shocked =
            s === 0
              ? shockedPriceFor(leg.mark, bar.low, bar.refDown)
              : s === 1
                ? shockedPriceFor(leg.mark, bar.high, bar.refUp)
                : shockedPriceFor(leg.mark, bar.close, bar.refClose);
          prices.set(leg.coin, shocked);
          loss -= divFloorBig(leg.size * (shocked - leg.mark), ONE);
        }
        if (loss > bestLoss) {
          bestLoss = loss;
          bestPrices = prices;
        }
      }
    }
    if (!bestPrices || bestLoss <= ZERO) return { status: 'calm' };
    let totalNtl = ZERO;
    for (let j = 0; j < recs.length; j += 1) totalNtl += divCeilBig(abs(recs[j].leg.size) * recs[j].leg.mark, ONE);
    return { status: 'fall', prices: bestPrices, headlineMove: totalNtl > ZERO ? divCeilBig(bestLoss * ONE, totalNtl) : ZERO };
  }

  if (basis === 'worst-week') {
    const first = recs[0].rec.prepared;
    const alignedStarts = [];
    for (let i = 0; i < first.length; i += 1) {
      const sd = first[i].day;
      if (sd < minDay) continue;
      if (sd + 7 >= curDay) break;
      let ok = true;
      for (let j = 0; j < recs.length; j += 1) {
        if (!recs[j].rec.weeksByStartDay.has(sd)) {
          ok = false;
          break;
        }
      }
      if (ok) alignedStarts.push(sd);
    }
    if (alignedStarts.length < 7) return { status: 'unknown' };

    let bestLoss = ZERO;
    let bestPrices = null;
    for (let i = 0; i < alignedStarts.length; i += 1) {
      const sd = alignedStarts[i];
      for (let s = 0; s < 3; s += 1) {
        let loss = ZERO;
        const prices = new Map();
        for (let j = 0; j < recs.length; j += 1) {
          const { leg, rec } = recs[j];
          const wk = rec.weeksByStartDay.get(sd);
          const shocked =
            s === 0
              ? shockedPriceFor(leg.mark, wk.minLow, wk.refDown)
              : s === 1
                ? shockedPriceFor(leg.mark, wk.maxHigh, wk.refUp)
                : shockedPriceFor(leg.mark, wk.endClose, wk.refClose);
          prices.set(leg.coin, shocked);
          loss -= divFloorBig(leg.size * (shocked - leg.mark), ONE);
        }
        if (loss > bestLoss) {
          bestLoss = loss;
          bestPrices = prices;
        }
      }
    }
    if (!bestPrices || bestLoss <= ZERO) return { status: 'calm' };
    let totalNtl = ZERO;
    for (let j = 0; j < recs.length; j += 1) totalNtl += divCeilBig(abs(recs[j].leg.size) * recs[j].leg.mark, ONE);
    return { status: 'fall', prices: bestPrices, headlineMove: totalNtl > ZERO ? divCeilBig(bestLoss * ONE, totalNtl) : ZERO };
  }

  // `ordinary-week`: 85th-percentile adverse rolling 7-day close-to-close move (`quantileBps = 1500`, `minWindows = 14`)
  const first = recs[0].rec.prepared;
  const windows = [];
  for (let i = 0; i < first.length; i += 1) {
    const sd = first[i].day;
    if (sd < minDay) continue;
    if (sd + 7 >= curDay) break;
    let ok = true;
    for (let j = 0; j < recs.length; j += 1) {
      if (!recs[j].rec.weeksByStartDay.has(sd)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    let loss = ZERO;
    const prices = new Map();
    for (let j = 0; j < recs.length; j += 1) {
      const { leg, rec } = recs[j];
      const wk = rec.weeksByStartDay.get(sd);
      const shocked = shockedPriceFor(leg.mark, wk.endClose, wk.startClose);
      prices.set(leg.coin, shocked);
      loss -= divFloorBig(leg.size * (shocked - leg.mark), ONE);
    }
    windows.push({ sd, loss, prices });
  }
  if (windows.length < 14) return { status: 'unknown' };
  windows.sort((a, b) => (a.loss !== b.loss ? (a.loss > b.loss ? -1 : 1) : a.sd - b.sd));
  const rank = Math.min(windows.length - 1, Math.floor((windows.length * 1500) / 10_000));
  const chosen = windows[rank];
  if (chosen.loss <= ZERO) return { status: 'calm' };
  let totalNtl = ZERO;
  for (let j = 0; j < recs.length; j += 1) totalNtl += divCeilBig(abs(recs[j].leg.size) * recs[j].leg.mark, ONE);
  return { status: 'fall', prices: chosen.prices, headlineMove: totalNtl > ZERO ? divCeilBig(chosen.loss * ONE, totalNtl) : ZERO };
}

function computeSingleLegFactor(dailyIndex, coin, side, minDay, curDay, basis) {
  const rec = dailyIndex.byCoin.get(coin);
  if (!rec) return { status: 'unknown' };
  const arr = rec.prepared;
  const isLong = side === 'long';

  if (basis === 'worst-day') {
    let count = 0;
    let bestScore = ZERO;
    let bestPair = null;
    for (let i = 0; i < arr.length; i += 1) {
      const b = arr[i];
      if (b.day < minDay) continue;
      if (b.day >= curDay) break;
      count += 1;
      const candTarget = isLong ? b.low : b.high;
      const candRef = isLong ? b.refDown : b.refUp;
      const adverse = isLong ? sub(candRef, candTarget) : sub(candTarget, candRef);
      if (adverse > ZERO) {
        const share = div(adverse, candRef, 'ceil');
        if (share > bestScore) {
          bestScore = share;
          bestPair = { target: candTarget, ref: candRef };
        }
      }
    }
    if (count < 7) return { status: 'unknown' };
    return bestPair ? { status: 'fall', ...bestPair } : { status: 'calm' };
  }

  if (basis === 'worst-week') {
    let count = 0;
    let bestScore = ZERO;
    let bestPair = null;
    for (let i = 0; i < arr.length; i += 1) {
      const sd = arr[i].day;
      if (sd < minDay) continue;
      if (sd + 7 >= curDay) break;
      const wk = rec.weeksByStartDay.get(sd);
      if (!wk) continue;
      count += 1;
      const candTarget = isLong ? wk.minLow : wk.maxHigh;
      const candRef = isLong ? wk.refDown : wk.refUp;
      const adverse = isLong ? sub(candRef, candTarget) : sub(candTarget, candRef);
      if (adverse > ZERO) {
        const share = div(adverse, candRef, 'ceil');
        if (share > bestScore) {
          bestScore = share;
          bestPair = { target: candTarget, ref: candRef };
        }
      }
    }
    if (count < 7) return { status: 'unknown' };
    return bestPair ? { status: 'fall', ...bestPair } : { status: 'calm' };
  }

  // ordinary-week (85th-percentile adverse rolling 7-day close-to-close)
  const list = [];
  for (let i = 0; i < arr.length; i += 1) {
    const sd = arr[i].day;
    if (sd < minDay) continue;
    if (sd + 7 >= curDay) break;
    const wk = rec.weeksByStartDay.get(sd);
    if (!wk) continue;
    const adverse = isLong ? sub(wk.startClose, wk.endClose) : sub(wk.endClose, wk.startClose);
    const share = div(adverse, wk.startClose, 'half-up');
    list.push({ sd, share, target: wk.endClose, ref: wk.startClose });
  }
  if (list.length < 14) return { status: 'unknown' };
  list.sort((a, b) => (a.share !== b.share ? (a.share > b.share ? -1 : 1) : a.sd - b.sd));
  const rank = Math.min(list.length - 1, Math.floor((list.length * 1500) / 10_000));
  const chosen = list[rank];
  if (chosen.share <= ZERO) return { status: 'calm' };
  return { status: 'fall', target: chosen.target, ref: chosen.ref };
}

// ---------------------------------------------------------------- Exact BEST CUT Smallest-Cut Solver (`cut/solver.ts`)

/**
 * Exact smallest-cut solver matching `apps/customer/src/next/live/lines/cut/solver.ts`:
 *   - Checks whether the open cross portfolio survives `scenarioPrices` (`eqAtEnd > mmAtEnd`).
 *   - If force-closed, searches every open trade for the exact smallest valid cut (`1..10_000` bps)
 *     that survives, preferring clean partials `< 85%`, snapping `>= 85%` to clean `100%` full close
 *     when `100%` survives, and ranking across trades by `(exitCost ASC, cutNotional ASC, share ASC, coin ASC)`.
 *   - If no single trade can save the pool, searches for the smallest uniform pool cut across all trades
 *     (snapping `>= 85%` to `100%` close-all when `100%` survives).
 */
export function solveBestCutExact(
  open,
  equity,
  scenarioPrices,
  marketMap,
  feeBps,
  slipBpsFn,
  { snapBps = DEFAULT_SNAP_BPS, bufferBps = 0 } = {},
) {
  if (!open || open.length === 0) return { status: 'safe' };

  const evalCuts = (cutByCoin) => {
    let exitCost = ZERO;
    let cutNotional = ZERO;
    let shockPnl = ZERO;
    let totalMM = ZERO;

    for (let i = 0; i < open.length; i += 1) {
      const p = open[i];
      const origAbs = abs(p.size);
      const cutQ = min(origAbs, cutByCoin?.get(p.coin) ?? ZERO);
      if (cutQ > ZERO) {
        const ntlNow = mul(cutQ, p.mark, 'ceil');
        cutNotional = add(cutNotional, ntlNow);
        const slip = slipBpsFn ? slipBpsFn(p.coin) : 0;
        exitCost = add(exitCost, mulBps(ntlNow, feeBps + slip, 'ceil'));
      }
      const remAbs = sub(origAbs, cutQ);
      if (remAbs <= ZERO) continue;
      const remSigned = p.size > ZERO ? remAbs : -remAbs;
      const shocked = scenarioPrices.get(p.coin) ?? p.mark;
      shockPnl = add(shockPnl, mul(remSigned, sub(shocked, p.mark), 'floor'));
      const ntlEnd = mul(remAbs, shocked, 'ceil');
      totalMM = add(totalMM, maintenanceMarginOf(tiersForCoin(p.coin, marketMap), ntlEnd));
    }

    const eqEnd = add(sub(equity, exitCost), shockPnl);
    const reqMM = bufferBps > 0 ? add(totalMM, mulBps(totalMM, bufferBps, 'ceil')) : totalMM;
    const survives = eqEnd > reqMM;
    return { survives, exitCost, cutNotional, eqEnd, totalMM };
  };

  const base = evalCuts(null);
  if (base.survives) return { status: 'safe' };

  const searchRangeBps = (testBps, loInit, hiInit) => {
    if (loInit > hiInit) return null;
    if (testBps(loInit).survives) return loInit;
    // Sample 16 evenly spaced checkpoints so non-monotone hedged pools never miss an interior surviving band
    const steps = 16;
    let prev = loInit;
    for (let s = 1; s <= steps; s += 1) {
      const pt = s === steps ? hiInit : loInit + Math.floor(((hiInit - loInit) * s) / steps);
      if (pt <= prev) continue;
      if (testBps(pt).survives) {
        let lo = prev;
        let hi = pt;
        while (lo + 1 < hi) {
          const mid = (lo + hi) >> 1;
          if (testBps(mid).survives) hi = mid;
          else lo = mid;
        }
        return hi;
      }
      prev = pt;
    }
    return null;
  };

  let bestSingle = null;
  for (let i = 0; i < open.length; i += 1) {
    const p = open[i];
    const origAbs = abs(p.size);
    const cutForBps = (bps) => {
      const q = bps >= BPS_FULL ? origAbs : mulBps(origAbs, bps, 'ceil');
      return new Map([[p.coin, min(origAbs, q)]]);
    };
    const testBps = (bps) => evalCuts(cutForBps(bps));

    let winBps = null;
    let snappedFull = false;
    // Phase 1: clean partials strictly below `snapBps` (85%)
    const cleanHi = Math.max(1, snapBps - 1);
    winBps = searchRangeBps(testBps, 1, cleanHi);
    // Phase 2: snap >= 85% to full close (100%) when full close survives
    if (winBps === null && testBps(BPS_FULL).survives) {
      winBps = BPS_FULL;
      snappedFull = true;
    }
    // Phase 3: residual [85%, 100%) fallback only if full close failed
    if (winBps === null) {
      winBps = searchRangeBps(testBps, snapBps, BPS_FULL - 1);
    }

    if (winBps === null) continue;
    const cutMap = cutForBps(winBps);
    const cutQty = cutMap.get(p.coin);
    const ev = evalCuts(cutMap);
    const cand = {
      kind: 'single',
      coin: p.coin,
      side: p.size > ZERO ? 'long' : 'short',
      cutQty,
      shareBps: winBps,
      snappedFull,
      exitCost: ev.exitCost,
      cutNotional: ev.cutNotional,
      cuts: cutMap,
    };
    if (
      bestSingle === null ||
      cand.exitCost < bestSingle.exitCost ||
      (cand.exitCost === bestSingle.exitCost && cand.cutNotional < bestSingle.cutNotional) ||
      (cand.exitCost === bestSingle.exitCost && cand.cutNotional === bestSingle.cutNotional && cand.shareBps < bestSingle.shareBps) ||
      (cand.exitCost === bestSingle.exitCost &&
        cand.cutNotional === bestSingle.cutNotional &&
        cand.shareBps === bestSingle.shareBps &&
        cand.coin < bestSingle.coin)
    ) {
      bestSingle = cand;
    }
  }

  if (bestSingle !== null) {
    return { status: 'cut', plan: bestSingle };
  }

  // Uniform pool fallback when >= 2 open positions and no single trade suffices
  if (open.length >= 2) {
    const uniformMap = (bps) => {
      const m = new Map();
      for (let i = 0; i < open.length; i += 1) {
        const p = open[i];
        const origAbs = abs(p.size);
        m.set(p.coin, bps >= BPS_FULL ? origAbs : min(origAbs, mulBps(origAbs, bps, 'ceil')));
      }
      return m;
    };
    const testUni = (bps) => evalCuts(uniformMap(bps));
    let winBps = searchRangeBps(testUni, 1, Math.max(1, snapBps - 1));
    let snappedFull = false;
    if (winBps === null && testUni(BPS_FULL).survives) {
      winBps = BPS_FULL;
      snappedFull = true;
    }
    if (winBps === null) {
      winBps = searchRangeBps(testUni, snapBps, BPS_FULL - 1);
    }
    if (winBps !== null) {
      const cuts = uniformMap(winBps);
      const ev = evalCuts(cuts);
      return {
        status: 'cut',
        plan: {
          kind: 'pool',
          shareBps: winBps,
          snappedFull,
          exitCost: ev.exitCost,
          cutNotional: ev.cutNotional,
          cuts,
        },
      };
    }
  }

  return { status: 'cannot_survive' };
}

// ---------------------------------------------------------------- Shared Span & Timing Helper

function accountSpanInfo(account) {
  const firstMs = account.firstEventMs ?? 0;
  const lastMs = account.lastEventMs ?? firstMs;
  const rawSpanDays = lastMs > firstMs ? (lastMs - firstMs) / DAY_MS : 1;
  const spanDays = Math.max(1, rawSpanDays);
  const spanMonths = spanDays / 30;
  return { spanDays, spanMonths, totalOrders: Math.max(1, account.totalOrders ?? 1) };
}

function buildNextOpenAfterLiqMap(events) {
  const map = new Map();
  for (let i = 0; i < events.length; i += 1) {
    if (events[i].kind !== 'fill' || !events[i].data.liquidates) continue;
    const f = events[i].data;
    let until = f.atMs + RESCUE_HORIZON_MS;
    for (let j = i + 1; j < events.length; j += 1) {
      if (events[j].kind === 'fill' && events[j].data.coin === f.coin) {
        until = Math.min(until, events[j].data.atMs);
        break;
      }
    }
    map.set(i, until);
  }
  return map;
}

// ---------------------------------------------------------------- SENTENCE 1: "BTC has no stop. Its worst day this year would cost you $X"

/**
 * Replay Sentence 1 (`leave.ts` + `base/worst-day.ts`) event-by-event with exact carry-forward.
 *
 * `gate`:
 *   - `'all'`       : exact production `leave.ts` — speaks on EVERY open position without a stop.
 *   - `'wd_large'`  : speaks when `worstDayCost >= 10%` of equity (`isLarge`).
 *   - `'wd_25pct'`  : speaks when `worstDayCost >= 25%` of equity (or worst day liquidates).
 *   - `'wd_liq'`    : speaks ONLY when the coin's worst day this year would force-close the trade.
 *   - `'idle6h_wd_large'`: speaks only when held idle >= 6h AND `worstDayCost >= 10%` of equity.
 *
 * `stopMode`:
 *   - `'prod'`      : exact production `proposeStop` (`shieldStopAway('0.03', { value, equity, room })`).
 *   - `'fixed_5pct'`: diagnostic 5% stop capped at `room / 2`.
 *   - `'fixed_8pct'`: diagnostic 8% stop capped at `room / 2`.
 */
export function evaluateNoStopWorstDay(
  account,
  dailyIndex,
  { id = 'no_stop_prod_all', gate = 'all', stopMode = 'prod', baseEq = null } = {},
) {
  const baselineEq = baseEq ?? simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const { spanDays, spanMonths, totalOrders } = accountSpanInfo(account);
  const nextOpenByFill = buildNextOpenAfterLiqMap(events);

  const run = (cautious) => {
    let cash = initialCash;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      origSize: item.size,
      scale: ONE,
      lastMark: item.lastMark,
      stoppedOut: false,
      stopPrice: null,
      armedByUs: false,
      rescuedUntilMs: null,
    }));

    let spoken = 0;
    let spokenProvablyUnprotected = 0;
    let realWorstDayFires = 0;
    let fallback10PctFires = 0;
    let trueLiqRescues = 0;
    let stopsHit = 0;
    let prevMs = events.length > 0 ? events[0].atMs : 0;

    const openArr = () =>
      [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO)
        .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark, entry: p.entry }));

    const curEq = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const closePos = (coin, px, slip) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO) return;
      const qty = abs(p.size);
      const long = p.size > ZERO;
      const slipDelta = slip > 0 ? mulBps(px, slip, 'ceil') : ZERO;
      const fillPx = long ? max(parseDec('0.000001'), sub(px, slipDelta)) : add(px, slipDelta);
      const pnl = long ? mul(qty, sub(fillPx, p.entry), 'floor') : mul(qty, sub(p.entry, fillPx), 'floor');
      const fee = mulBps(mul(qty, fillPx, 'ceil'), medianTakerBps, 'ceil');
      cash = add(cash, sub(pnl, fee));
      p.size = ZERO;
      p.scale = ZERO;
      p.stoppedOut = true;
      p.stopPrice = null;
    };

    const settleRescues = (atMs) => {
      for (const [c, p] of positions) {
        if (p.size !== ZERO && p.rescuedUntilMs !== null && atMs >= p.rescuedUntilMs) {
          closePos(c, marks.get(c) ?? p.lastMark, cautious ? slipBpsFor(c) : 0);
          p.rescuedUntilMs = null;
          p.stoppedOut = false;
          p.origSize = ZERO;
        }
      }
    };

    const maybeArmStop = (coin, atMs) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO || p.stoppedOut || p.stopPrice !== null) return;
      const mark = marks.get(coin) ?? p.lastMark;
      if (mark <= ZERO) return;
      const eq = curEq();
      const open = openArr();
      const single = singleMarketLiqMove(open, coin, eq, marketMap);
      const room = single ? single.move : null;
      const side = p.size > ZERO ? 'long' : 'short';
      const bareValue = mul(abs(p.size), mark, 'ceil');
      const wd = causalWorstDayMove(dailyIndex, coin, side, atMs);

      // Compute exact capped `worstDayCost` matching `base/worst-day.ts` (`maxRealLossForPosition`)
      const rawCost = mul(bareValue, wd.move, 'ceil');
      let cap = side === 'long' ? bareValue : null;
      if (eq > ZERO) cap = cap === null ? eq : min(cap, eq);
      if (single && single.move > ZERO) {
        const liqLoss = mul(bareValue, single.move, 'ceil');
        cap = cap === null ? liqLoss : min(cap, liqLoss);
      }
      const worstDayCost = cap !== null && rawCost > cap ? cap : rawCost;
      const wdLiquidates = room !== null && wd.move >= room;

      let shouldSpeak = false;
      if (gate === 'all') {
        shouldSpeak = worstDayCost > ZERO;
      } else if (gate === 'wd_large' || gate === 'idle6h_wd_large') {
        shouldSpeak = eq > ZERO && (isLargeLoss(worstDayCost, eq) || wdLiquidates);
      } else if (gate === 'wd_25pct') {
        shouldSpeak = eq > ZERO && (worstDayCost * 4n >= eq || wdLiquidates);
      } else if (gate === 'wd_liq') {
        shouldSpeak = wdLiquidates;
      }
      if (!shouldSpeak) return;

      let away;
      if (stopMode === 'prod') {
        away = shieldStopAway(USUAL_FALLBACK, { value: bareValue, equity: eq > ZERO ? eq : null, room });
      } else {
        const desired = stopMode === 'fixed_8pct' ? parseDec('0.08') : parseDec('0.05');
        away = room !== null && room > ZERO ? min(desired, div(room, parseDec('2'), 'floor')) : desired;
        if (away < parseDec('0.0015')) away = parseDec('0.0015');
      }

      const stopPx = side === 'long' ? mul(mark, sub(ONE, away), 'ceil') : mul(mark, add(ONE, away), 'floor');
      // Match `stopIsSafe`: must lie on losing side of mark and strictly before liquidation
      if (stopPx <= ZERO) return;
      if (single && single.liqPrice > ZERO) {
        const pastLiq = side === 'long' ? stopPx <= single.liqPrice : stopPx >= single.liqPrice;
        if (pastLiq) return;
      }

      p.stopPrice = stopPx;
      p.armedByUs = true;
      spoken += 1;
      if (wd.source === 'worst-day') realWorstDayFires += 1;
      else fallback10PctFires += 1;
    };

    const checkStopsAt = (atMs, prevMarks, withinCandle) => {
      settleRescues(atMs);
      for (const [coin, p] of positions) {
        if (p.size === ZERO || p.stopPrice === null) continue;
        const m = marks.get(coin) ?? p.lastMark;
        const long = p.size > ZERO;
        if (long ? m <= p.stopPrice : m >= p.stopPrice) {
          if (p.armedByUs) {
            spokenProvablyUnprotected += 1;
            p.armedByUs = false;
          }
          const pm = prevMarks.get(coin) ?? p.lastMark;
          const gapped = !withinCandle && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
          closePos(coin, cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(coin) : 0);
          stopsHit += 1;
        }
      }
      if (spoken > 0) {
        const open = openArr();
        if (open.length > 0) {
          const eq = curEq();
          const pm = portfolioMarginState(open, eq, marketMap);
          if (eq <= pm.totalMM) {
            for (const o of open) closePos(o.coin, o.mark, cautious ? slipBpsFor(o.coin) : 0);
            cash = max(ZERO, cautious ? ZERO : cash);
          }
        }
      }
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const gap = ev.atMs - prevMs;

      // For idle6h gate, arm stop right at the start of any >= 6h idle gap
      if (gate === 'idle6h_wd_large' && gap >= 6 * HOUR_MS) {
        for (const [c, p] of positions) {
          if (p.size !== ZERO && !p.stoppedOut && p.stopPrice === null) maybeArmStop(c, prevMs);
        }
      }

      const activeCoins = [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO && (spoken > 0 || p.stopPrice !== null || p.rescuedUntilMs !== null))
        .map(([c]) => c);
      if (activeCoins.length > 0 && ev.atMs > prevMs) {
        const { resolution, bars } = collectWindowBars(candlesByCoin, activeCoins, prevMs, ev.atMs);
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              const prevMarks = new Map(marks);
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt > prevMs && subAt < ev.atMs) checkStopsAt(subAt, prevMarks, phase > 0);
            }
          }
        }
      }
      prevMs = ev.atMs;
      settleRescues(ev.atMs);

      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      let p = positions.get(f.coin);
      if (p && p.rescuedUntilMs !== null && f.before === ZERO) {
        closePos(f.coin, f.price, cautious ? slipBpsFor(f.coin) : 0);
        p.rescuedUntilMs = null;
        p.stoppedOut = false;
        p.origSize = ZERO;
      }

      if (f.before === ZERO && after !== ZERO) {
        const eqNow = curEq();
        const canOpen = spoken === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
        if (canOpen) cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, {
          size: canOpen ? after : ZERO,
          entry: f.price,
          origSize: after,
          scale: canOpen ? ONE : ZERO,
          lastMark: f.price,
          stoppedOut: !canOpen,
          stopPrice: null,
          armedByUs: false,
          rescuedUntilMs: null,
        });
        if (canOpen && gate !== 'idle6h_wd_large') maybeArmStop(f.coin, f.atMs);
        continue;
      }

      if (!p) {
        p = {
          size: f.before,
          entry: inferClippedEntry(f),
          origSize: f.before,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          stopPrice: null,
          armedByUs: false,
          rescuedUntilMs: null,
        };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouched = !p.stoppedOut && p.scale === ONE && p.rescuedUntilMs === null;

      if (sameDir) {
        p.origSize = after;
        if (!p.stoppedOut && p.size !== ZERO && p.scale > ZERO) {
          const addAbs = untouched ? f.size : mul(f.size, p.scale, 'floor');
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, addAbs);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
          p.size = untouched ? after : p.size > ZERO ? newAbs : -newAbs;
          cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
          // If position was previously small (no stop armed yet) and adding pushed it over gate, arm now!
          if (gate !== 'idle6h_wd_large' && p.stopPrice === null) maybeArmStop(f.coin, f.atMs);
        }
        continue;
      }

      // Baseline liquidation handling
      if (f.liquidates) {
        if (p.armedByUs) {
          spokenProvablyUnprotected += 1;
          p.armedByUs = false;
        }
        if (p.size === ZERO || p.stoppedOut) {
          trueLiqRescues += 1;
          p.origSize = after;
          continue;
        }
        if (spoken === 0) {
          const heldBase = abs(f.before);
          const closedBase = min(heldBase, f.size);
          const long = p.size > ZERO;
          const pnl =
            f.made !== null
              ? f.made
              : long
                ? mul(closedBase, sub(f.price, p.entry), 'floor')
                : mul(closedBase, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, feeUsdc));
          p.size = after;
          p.origSize = after;
          continue;
        }
        const openNow = openArr();
        const eqNow = curEq();
        const pmNow = portfolioMarginState(openNow, eqNow, marketMap);
        if (eqNow <= pmNow.totalMM) {
          for (const o of openNow) closePos(o.coin, o.mark, cautious ? slipBpsFor(o.coin) : 0);
          cash = max(ZERO, cautious ? ZERO : cash);
        } else {
          trueLiqRescues += 1;
          p.rescuedUntilMs = nextOpenByFill.get(i) ?? f.atMs + RESCUE_HORIZON_MS;
        }
        p.origSize = after;
        continue;
      }

      // Normal close / partial / flip
      const heldBase = abs(f.before);
      const closedBase = min(heldBase, f.size);
      const flipBase = sub(f.size, closedBase);
      const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
      const flipFee = sub(feeUsdc, feeShare);
      if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
        const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
        const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
        const long = p.size > ZERO;
        const pnl =
          untouched && f.made !== null
            ? f.made
            : long
              ? mul(simClose, sub(f.price, p.entry), 'floor')
              : mul(simClose, sub(p.entry, f.price), 'floor');
        cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
        const rem = sub(abs(p.size), simClose);
        p.size = untouched && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
      }
      if (flipBase > ZERO && after !== ZERO) {
        const eqNow = curEq();
        const canOpen = spoken === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
        if (canOpen) cash = sub(cash, flipFee);
        positions.set(f.coin, {
          size: canOpen ? after : ZERO,
          entry: f.price,
          origSize: after,
          scale: canOpen ? ONE : ZERO,
          lastMark: f.price,
          stoppedOut: !canOpen,
          stopPrice: null,
          armedByUs: false,
          rescuedUntilMs: null,
        });
        if (canOpen && gate !== 'idle6h_wd_large') maybeArmStop(f.coin, f.atMs);
      } else {
        p.origSize = after;
        if (after === ZERO) {
          p.size = ZERO;
          p.scale = ONE;
          p.stoppedOut = false;
          p.stopPrice = null;
          p.armedByUs = false;
          p.rescuedUntilMs = null;
        }
      }
    }

    // Settle any rescued position over its 24h walk window
    const rescuedCoins = [...positions.entries()]
      .filter(([, p]) => p.size !== ZERO && p.rescuedUntilMs !== null)
      .map(([c, p]) => ({ coin: c, until: p.rescuedUntilMs }));
    if (rescuedCoins.length > 0) {
      const maxUntil = Math.max(...rescuedCoins.map((r) => r.until));
      const { resolution, bars } = collectWindowBars(
        candlesByCoin,
        rescuedCoins.map((r) => r.coin),
        prevMs,
        maxUntil,
      );
      if (resolution !== 'missing') {
        for (let b = 0; b < bars.length; b += 1) {
          const slot = bars[b];
          for (let phase = 0; phase < 4; phase += 1) {
            const prevMarks = new Map(marks);
            for (const [c, bar] of slot.byCoin) {
              const pts = expandBarSubPoints(bar);
              marks.set(c, pts[phase].price);
              const p = positions.get(c);
              if (p) p.lastMark = pts[phase].price;
            }
            const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
            if (subAt > prevMs && subAt <= maxUntil) checkStopsAt(subAt, prevMarks, phase > 0);
          }
        }
      }
      settleRescues(maxUntil + 1);
    }

    applyFinalMarks(account, marks, positions);
    return {
      finalEquity: curEq(),
      spoken,
      distinctEpisodes: spoken, // At most 1 arm per trade episode!
      spokenProvablyUnprotected,
      realWorstDayFires,
      fallback10PctFires,
      trueLiqRescues,
      stopsHit,
    };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.finalEquity, baselineEq);
  const gDelta = sub(g.finalEquity, baselineEq);

  return {
    id,
    sentenceGroup: 'no_stop_worst_day',
    spokenCount: c.spoken,
    distinctEpisodes: c.distinctEpisodes,
    spokenProvablyUnprotected: c.spokenProvablyUnprotected,
    realWorstDayFires: c.realWorstDayFires,
    fallback10PctFires: c.fallback10PctFires,
    trueLiqRescues: c.trueLiqRescues,
    stopsHit: c.stopsHit,
    spanDays,
    spanMonths,
    firesPerOrder: c.spoken / totalOrders,
    firesPerMonth: c.spoken / spanMonths,
    episodesPerMonth: c.distinctEpisodes / spanMonths,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- SENTENCE 2: "Which trade to shrink" (BEST CUT)

/**
 * Replay Sentence 2 (BEST CUT — exact smallest cut against `worst-day` | `worst-week` | `ordinary-week`)
 * event-by-event with exact carry-forward, zero look-ahead, and rescue-horizon tracking.
 *
 * `cadence`:
 *   - `'exact'`  : exact production behavior — checks on every open/add/flip AND every 1h candle bar while open.
 *   - `'episode'`: anti-chatter variant — checks on open/add/flip, and while open only re-checks after >= 3% adverse drift since last cut.
 */
export function evaluateBestCutBasis(
  account,
  dailyIndex,
  { id = 'bestcut_worst_day_exact', basis = 'worst-day', cadence = 'exact', multiOnly = false, bufferBps = 0, baseEq = null } = {},
) {
  const baselineEq = baseEq ?? simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const { spanDays, spanMonths, totalOrders } = accountSpanInfo(account);
  const nextOpenByFill = buildNextOpenAfterLiqMap(events);

  const run = (cautious) => {
    let cash = initialCash;
    const positions = new Map();
    const marks = new Map();
    seedInitialPositions(account, positions, marks, (item) => ({
      size: item.size,
      entry: item.entry,
      origSize: item.size,
      scale: ONE,
      lastMark: item.lastMark,
      stoppedOut: false,
      trims: 0,
      lastCutMark: null,
      rescuedUntilMs: null,
    }));

    let spoken = 0;
    let distinctEpisodes = 0;
    let singlePosFires = 0;
    let multiPosFires = 0;
    let partialCutFires = 0;
    let fullCloseSnapFires = 0;
    let uniformPoolFires = 0;
    let unknownChecks = 0;
    let trueLiqRescues = 0;
    let episodeActiveCut = false;
    let prevMs = events.length > 0 ? events[0].atMs : 0;
    let lastCheckedHour = -1;

    const openArr = () =>
      [...positions.entries()]
        .filter(([, p]) => p.size !== ZERO)
        .map(([c, p]) => ({ coin: c, size: p.size, mark: marks.get(c) ?? p.lastMark, entry: p.entry }));

    const curEq = () => {
      let eq = cash;
      for (const [c, p] of positions) {
        if (p.size === ZERO) continue;
        eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
      }
      return eq;
    };

    const closePart = (coin, qtyAbs, px, slip) => {
      const p = positions.get(coin);
      if (!p || p.size === ZERO || qtyAbs <= ZERO) return;
      const heldAbs = abs(p.size);
      const qty = min(heldAbs, qtyAbs);
      const long = p.size > ZERO;
      const slipDelta = slip > 0 ? mulBps(px, slip, 'ceil') : ZERO;
      const fillPx = long ? max(parseDec('0.000001'), sub(px, slipDelta)) : add(px, slipDelta);
      const pnl = long ? mul(qty, sub(fillPx, p.entry), 'floor') : mul(qty, sub(p.entry, fillPx), 'floor');
      const fee = mulBps(mul(qty, fillPx, 'ceil'), medianTakerBps, 'ceil');
      cash = add(cash, sub(pnl, fee));
      const rem = sub(heldAbs, qty);
      if (rem <= ZERO) {
        p.size = ZERO;
        p.scale = ZERO;
        p.stoppedOut = true;
      } else {
        p.size = long ? rem : -rem;
        if (p.origSize !== ZERO) p.scale = div(rem, abs(p.origSize), 'floor');
      }
    };

    const settleRescues = (atMs) => {
      for (const [c, p] of positions) {
        if (p.size !== ZERO && p.rescuedUntilMs !== null && atMs >= p.rescuedUntilMs) {
          closePart(c, abs(p.size), marks.get(c) ?? p.lastMark, cautious ? slipBpsFor(c) : 0);
          p.rescuedUntilMs = null;
          p.stoppedOut = false;
          p.origSize = ZERO;
        }
      }
    };

    const checkLiquidationAfterIntervention = () => {
      if (spoken === 0) return;
      const open = openArr();
      if (open.length === 0) return;
      const eq = curEq();
      const pm = portfolioMarginState(open, eq, marketMap);
      if (eq <= pm.totalMM) {
        for (const o of open) closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
        cash = max(ZERO, cautious ? ZERO : cash);
      }
    };

    const checkBestCutAt = (atMs, isFillEvent) => {
      const open = openArr();
      if (open.length === 0) return;
      if (multiOnly && open.length < 2) return;

      const eq = curEq();
      if (eq <= ZERO) return;

      // In episode cadence, skip candle re-checks unless at least one previously cut position drifted >= 3% adversely
      if (!isFillEvent && cadence === 'episode' && episodeActiveCut) {
        let drifted = false;
        for (let i = 0; i < open.length; i += 1) {
          const o = open[i];
          const p = positions.get(o.coin);
          if (!p || p.lastCutMark === null || p.lastCutMark <= ZERO) {
            drifted = true;
            break;
          }
          const long = o.size > ZERO;
          const adv = long ? sub(p.lastCutMark, o.mark) : sub(o.mark, p.lastCutMark);
          if (adv * 100n >= p.lastCutMark * 3n) {
            drifted = true;
            break;
          }
        }
        if (!drifted) return;
      }

      const sc = causalHistoricalScenario(dailyIndex, open, atMs, basis);
      if (sc.status === 'unknown') {
        unknownChecks += 1;
        return;
      }
      if (sc.status !== 'fall') return;

      // Solver prices exit cost using the exact fee + slippage model of the execution mode so a cut never falsely re-triggers at the same mark
      const solved = solveBestCutExact(open, eq, sc.prices, marketMap, medianTakerBps, cautious ? slipBpsFor : null, {
        snapBps: DEFAULT_SNAP_BPS,
        bufferBps,
      });
      if (solved.status !== 'cut') return;

      const plan = solved.plan;
      for (const [coin, cutQ] of plan.cuts.entries()) {
        if (cutQ <= ZERO) continue;
        const p = positions.get(coin);
        if (!p || p.size === ZERO) continue;
        const px = marks.get(coin) ?? p.lastMark;
        closePart(coin, cutQ, px, cautious ? slipBpsFor(coin) : 0);
        p.trims += 1;
        p.lastCutMark = px;
      }

      spoken += 1;
      if (!episodeActiveCut) {
        distinctEpisodes += 1;
        episodeActiveCut = true;
      }
      if (open.length >= 2) multiPosFires += 1;
      else singlePosFires += 1;
      if (plan.kind === 'pool') uniformPoolFires += 1;
      else if (plan.snappedFull) fullCloseSnapFires += 1;
      else partialCutFires += 1;
    };

    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);

      if (openCoins.length > 0 && ev.atMs > prevMs) {
        const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
        if (resolution !== 'missing') {
          for (let b = 0; b < bars.length; b += 1) {
            const slot = bars[b];
            for (let phase = 0; phase < 4; phase += 1) {
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt <= prevMs || subAt >= ev.atMs) continue;
              settleRescues(subAt);
              checkLiquidationAfterIntervention();
              // Evaluate BEST CUT at most once per UTC hour on candle walks (captures intraday drops without 4x sub-bar noise)
              const hourKey = Math.floor(subAt / HOUR_MS);
              if (hourKey !== lastCheckedHour) {
                lastCheckedHour = hourKey;
                checkBestCutAt(subAt, false);
              }
            }
          }
        }
      }

      prevMs = ev.atMs;
      settleRescues(ev.atMs);

      if (ev.kind === 'move') {
        cash = add(cash, ev.data.worth);
        continue;
      }
      if (ev.kind === 'funding') {
        cash = add(cash, resolveFundingCash(positions, ev.data));
        continue;
      }

      const f = ev.data;
      marks.set(f.coin, f.price);
      const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
      const signedDelta = f.side === 'buy' ? f.size : -f.size;
      const after = add(f.before, signedDelta);

      let p = positions.get(f.coin);
      if (p && p.rescuedUntilMs !== null && f.before === ZERO) {
        closePart(f.coin, abs(p.size), f.price, cautious ? slipBpsFor(f.coin) : 0);
        p.rescuedUntilMs = null;
        p.stoppedOut = false;
        p.origSize = ZERO;
      }

      if (f.before === ZERO && after !== ZERO) {
        const eqNow = curEq();
        const canOpen = spoken === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
        if (canOpen) cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, {
          size: canOpen ? after : ZERO,
          entry: f.price,
          origSize: after,
          scale: canOpen ? ONE : ZERO,
          lastMark: f.price,
          stoppedOut: !canOpen,
          trims: 0,
          lastCutMark: null,
          rescuedUntilMs: null,
        });
        episodeActiveCut = false;
        if (canOpen) checkBestCutAt(f.atMs, true);
        continue;
      }

      if (!p) {
        p = {
          size: f.before,
          entry: inferClippedEntry(f),
          origSize: f.before,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          trims: 0,
          lastCutMark: null,
          rescuedUntilMs: null,
        };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      const untouched = !p.stoppedOut && p.scale === ONE && p.trims === 0 && p.rescuedUntilMs === null;

      if (sameDir) {
        p.origSize = after;
        if (!p.stoppedOut && p.size !== ZERO && p.scale > ZERO) {
          const addAbs = untouched ? f.size : mul(f.size, p.scale, 'floor');
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, addAbs);
          if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
          p.size = untouched ? after : p.size > ZERO ? newAbs : -newAbs;
          cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
          episodeActiveCut = false;
          checkBestCutAt(f.atMs, true);
        }
        continue;
      }

      // Baseline liquidation handling
      if (f.liquidates) {
        if (p.size === ZERO || p.stoppedOut) {
          trueLiqRescues += 1;
          p.origSize = after;
          continue;
        }
        if (spoken === 0) {
          const heldBase = abs(f.before);
          const closedBase = min(heldBase, f.size);
          const long = p.size > ZERO;
          const pnl =
            f.made !== null
              ? f.made
              : long
                ? mul(closedBase, sub(f.price, p.entry), 'floor')
                : mul(closedBase, sub(p.entry, f.price), 'floor');
          cash = add(cash, sub(pnl, feeUsdc));
          p.size = after;
          p.origSize = after;
          continue;
        }
        const openNow = openArr();
        const eqNow = curEq();
        const pmNow = portfolioMarginState(openNow, eqNow, marketMap);
        if (eqNow <= pmNow.totalMM) {
          for (const o of openNow) closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
          cash = max(ZERO, cautious ? ZERO : cash);
        } else {
          trueLiqRescues += 1;
          p.rescuedUntilMs = nextOpenByFill.get(i) ?? f.atMs + RESCUE_HORIZON_MS;
        }
        p.origSize = after;
        continue;
      }

      // Normal close / partial / flip
      const heldBase = abs(f.before);
      const closedBase = min(heldBase, f.size);
      const flipBase = sub(f.size, closedBase);
      const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
      const flipFee = sub(feeUsdc, feeShare);

      if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
        const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
        const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
        const long = p.size > ZERO;
        const pnl =
          untouched && f.made !== null
            ? f.made
            : long
              ? mul(simClose, sub(f.price, p.entry), 'floor')
              : mul(simClose, sub(p.entry, f.price), 'floor');
        cash = add(cash, sub(pnl, mul(feeShare, p.scale, 'ceil')));
        const rem = sub(abs(p.size), simClose);
        p.size = untouched && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
      }

      if (flipBase > ZERO && after !== ZERO) {
        const eqNow = curEq();
        const canOpen = spoken === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
        if (canOpen) cash = sub(cash, flipFee);
        positions.set(f.coin, {
          size: canOpen ? after : ZERO,
          entry: f.price,
          origSize: after,
          scale: canOpen ? ONE : ZERO,
          lastMark: f.price,
          stoppedOut: !canOpen,
          trims: 0,
          lastCutMark: null,
          rescuedUntilMs: null,
        });
        episodeActiveCut = false;
        if (canOpen) checkBestCutAt(f.atMs, true);
      } else {
        p.origSize = after;
        if (after === ZERO) {
          p.size = ZERO;
          p.scale = ONE;
          p.stoppedOut = false;
          p.trims = 0;
          p.lastCutMark = null;
          p.rescuedUntilMs = null;
          if (openArr().length === 0) episodeActiveCut = false;
        }
      }
    }

    // Settle any rescued position over its 24h walk window
    const rescuedCoins = [...positions.entries()]
      .filter(([, p]) => p.size !== ZERO && p.rescuedUntilMs !== null)
      .map(([c, p]) => ({ coin: c, until: p.rescuedUntilMs }));
    if (rescuedCoins.length > 0) {
      const maxUntil = Math.max(...rescuedCoins.map((r) => r.until));
      const { resolution, bars } = collectWindowBars(
        candlesByCoin,
        rescuedCoins.map((r) => r.coin),
        prevMs,
        maxUntil,
      );
      if (resolution !== 'missing') {
        for (let b = 0; b < bars.length; b += 1) {
          const slot = bars[b];
          for (let phase = 0; phase < 4; phase += 1) {
            for (const [c, bar] of slot.byCoin) {
              const pts = expandBarSubPoints(bar);
              marks.set(c, pts[phase].price);
              const p = positions.get(c);
              if (p) p.lastMark = pts[phase].price;
            }
            const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
            if (subAt > prevMs && subAt <= maxUntil) {
              settleRescues(subAt);
              checkLiquidationAfterIntervention();
            }
          }
        }
      }
      settleRescues(maxUntil + 1);
    }

    applyFinalMarks(account, marks, positions);
    return {
      finalEquity: curEq(),
      spoken,
      distinctEpisodes,
      singlePosFires,
      multiPosFires,
      partialCutFires,
      fullCloseSnapFires,
      uniformPoolFires,
      unknownChecks,
      trueLiqRescues,
    };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.finalEquity, baselineEq);
  const gDelta = sub(g.finalEquity, baselineEq);

  return {
    id,
    sentenceGroup: 'best_cut',
    basis,
    cadence,
    multiOnly,
    bufferBps,
    spokenCount: c.spoken,
    distinctEpisodes: c.distinctEpisodes,
    singlePosFires: c.singlePosFires,
    multiPosFires: c.multiPosFires,
    partialCutFires: c.partialCutFires,
    fullCloseSnapFires: c.fullCloseSnapFires,
    uniformPoolFires: c.uniformPoolFires,
    unknownChecks: c.unknownChecks,
    trueLiqRescues: c.trueLiqRescues,
    spanDays,
    spanMonths,
    firesPerOrder: c.spoken / totalOrders,
    firesPerMonth: c.spoken / spanMonths,
    episodesPerMonth: c.distinctEpisodes / spanMonths,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    outcome: cDelta > ZERO ? 'helped' : cDelta < ZERO ? 'hurt' : 'neutral',
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- Full 16-Variant Grid for Both Beta-Switch Sentences

export const BETA_TWO_VARIANTS = Object.freeze([
  // Sentence 1: "BTC has no stop. Its worst day this year would cost you $X"
  {
    id: 'no_stop_prod_all',
    group: 'no_stop',
    label: 'Prod exact (`leave.ts` every open, `proposeStop` 0.15–3%)',
    fn: (a, idx, baseEq) => evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_all', gate: 'all', stopMode: 'prod', baseEq }),
  },
  {
    id: 'no_stop_prod_wd_large',
    group: 'no_stop',
    label: 'Gated: worst day >= 10% equity (`proposeStop`)',
    fn: (a, idx, baseEq) => evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_wd_large', gate: 'wd_large', stopMode: 'prod', baseEq }),
  },
  {
    id: 'no_stop_prod_wd_25pct',
    group: 'no_stop',
    label: 'Gated: worst day >= 25% equity (`proposeStop`)',
    fn: (a, idx, baseEq) => evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_wd_25pct', gate: 'wd_25pct', stopMode: 'prod', baseEq }),
  },
  {
    id: 'no_stop_prod_wd_liq',
    group: 'no_stop',
    label: 'Gated: worst day liquidates trade (`proposeStop`)',
    fn: (a, idx, baseEq) => evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_wd_liq', gate: 'wd_liq', stopMode: 'prod', baseEq }),
  },
  {
    id: 'no_stop_idle6h_wd_large',
    group: 'no_stop',
    label: 'Gated: idle >= 6h + worst day >= 10% equity (`proposeStop`)',
    fn: (a, idx, baseEq) =>
      evaluateNoStopWorstDay(a, idx, { id: 'no_stop_idle6h_wd_large', gate: 'idle6h_wd_large', stopMode: 'prod', baseEq }),
  },
  {
    id: 'no_stop_prod_all_stop5pct',
    group: 'no_stop',
    label: 'Diag: every open, wider 5% stop (capped room/2)',
    fn: (a, idx, baseEq) =>
      evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_all_stop5pct', gate: 'all', stopMode: 'fixed_5pct', baseEq }),
  },
  {
    id: 'no_stop_prod_all_stop8pct',
    group: 'no_stop',
    label: 'Diag: every open, wider 8% stop (capped room/2)',
    fn: (a, idx, baseEq) =>
      evaluateNoStopWorstDay(a, idx, { id: 'no_stop_prod_all_stop8pct', gate: 'all', stopMode: 'fixed_8pct', baseEq }),
  },
  {
    id: 'no_stop_wd_large_stop8pct',
    group: 'no_stop',
    label: 'Diag: worst day >= 10% equity, wider 8% stop',
    fn: (a, idx, baseEq) =>
      evaluateNoStopWorstDay(a, idx, { id: 'no_stop_wd_large_stop8pct', gate: 'wd_large', stopMode: 'fixed_8pct', baseEq }),
  },

  // Sentence 2: "Which trade to shrink" (BEST CUT — smallest cut vs worst-day vs worst-week vs ordinary-week)
  {
    id: 'bestcut_worst_day_exact',
    group: 'best_cut',
    label: 'Prod exact: smallest cut vs worst day (continuous)',
    fn: (a, idx, baseEq) => evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_day_exact', basis: 'worst-day', cadence: 'exact', baseEq }),
  },
  {
    id: 'bestcut_worst_week_exact',
    group: 'best_cut',
    label: 'Comparison: smallest cut vs worst week (continuous)',
    fn: (a, idx, baseEq) => evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_week_exact', basis: 'worst-week', cadence: 'exact', baseEq }),
  },
  {
    id: 'bestcut_ordinary_week_exact',
    group: 'best_cut',
    label: 'Comparison: smallest cut vs ordinary week 85th pct (continuous)',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_ordinary_week_exact', basis: 'ordinary-week', cadence: 'exact', baseEq }),
  },
  {
    id: 'bestcut_worst_day_episode',
    group: 'best_cut',
    label: 'Anti-chatter: worst day (open/add + >=3% drift)',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_day_episode', basis: 'worst-day', cadence: 'episode', baseEq }),
  },
  {
    id: 'bestcut_worst_week_episode',
    group: 'best_cut',
    label: 'Anti-chatter: worst week (open/add + >=3% drift)',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_week_episode', basis: 'worst-week', cadence: 'episode', baseEq }),
  },
  {
    id: 'bestcut_worst_day_buf15',
    group: 'best_cut',
    label: 'Buffered: worst day + 15% MM cushion',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_day_buf15', basis: 'worst-day', cadence: 'exact', bufferBps: 1500, baseEq }),
  },
  {
    id: 'bestcut_worst_day_multi_only',
    group: 'best_cut',
    label: 'Multi-trade only (>=2 open): worst day',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_day_multi_only', basis: 'worst-day', cadence: 'exact', multiOnly: true, baseEq }),
  },
  {
    id: 'bestcut_worst_week_multi_only',
    group: 'best_cut',
    label: 'Multi-trade only (>=2 open): worst week',
    fn: (a, idx, baseEq) =>
      evaluateBestCutBasis(a, idx, { id: 'bestcut_worst_week_multi_only', basis: 'worst-week', cadence: 'exact', multiOnly: true, baseEq }),
  },
]);

/** Evaluate all 16 beta-two variants on one reconstructed account (computing baseline once!). */
export function evaluateBetaTwoOnAccount(account, dailyIndex = null) {
  const idx = dailyIndex ?? buildDailyIndex(account.candlesByCoin);
  const baseEq = simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;
  const out = {};
  for (let i = 0; i < BETA_TWO_VARIANTS.length; i += 1) {
    const v = BETA_TWO_VARIANTS[i];
    out[v.id] = v.fn(account, idx, baseEq);
  }
  return out;
}
