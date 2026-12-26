/**
 * Final settling empirical replay engine for the three code-audited items (`project-state#5691` / `#5690`):
 *
 *   1. Exact S7 ("Add a stop") button vs wider coin-scaled stops & 8% entry stop:
 *      - Exact `leave.ts` -> `danger.fix` (`dangers.ts` `shield`) AND `leave.ts:46` `proposeStop`,
 *        speaking as soon as a trade has no stop (ungated), plus gated (`#18903` `wouldWorstDayForceClose`).
 *      - Beside it: `0.5x` and `1.0x` the coin's strictly causal past-year worst day, plus `8%` entry stop
 *        (both pre-liquidation safe and raw `guardian.mjs` formula).
 *   2. Promise check ("one bad day can't ruin you") on EVERY arm & baseline:
 *      - Tracks forced closes (liquidations) AND single-UTC-day >50% trading equity losses (excluding
 *        withdrawals, requiring >= $10 starting/deposited day capital), both settled (UTC day-end or
 *        realized close/liq) and intraday (including unrealized candle dips), on the IDENTICAL candle
 *        timeline for baseline and every strategy.
 *      - Records exact cost paid by every hurt account (USD and % of account capital) for global median/p90.
 *   3. Exact account-level carry-forward for `Next Clip` and `Stop Ratchet`:
 *      - `Next Clip`: event-by-event lot-accurate accounting with true live open size, true pre-add entry
 *        price (never `behind * t.result`), atomic `orderId` blocking, full cash/funding/liq carry-forward.
 *      - `Stop Ratchet`: event-by-event live open size `abs(p.size)` (never `t.peak`), full carry-forward,
 *        mathematically adversarial cautious intra-bar bound (zero coarse-candle peak guessing), plus
 *        strict `5m`/`15m`-only honesty controls and exact fine-vs-coarse/ambiguous-bar telemetry.
 *
 * Pure exact 18-decimal BigInt money math, strict causality (zero look-ahead), zero network calls.
 */
import {
  abs,
  add,
  div,
  formatDec,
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
  ZERO,
} from './money.mjs';
import { collectWindowBars, expandBarSubPoints, inferClippedEntry, resolveFundingCash, seedInitialPositions } from './reconstruct.mjs';
import { applyFinalMarks } from './guardian.mjs';
import { causalWorstDayMove } from './beta-two.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const RESCUE_HORIZON_MS = 24 * HOUR_MS;
const MIN_EQUITY_FOR_TRADE = parseDec('1');
const MIN_DAY_CAPITAL_FOR_RUIN = parseDec('10');
const TWO = parseDec('2');
const USUAL_FALLBACK = parseDec('0.03');
const MIN_STOP_AWAY = parseDec('0.0015');
const MAX_LONG_STOP_AWAY = parseDec('0.95');
const ROOM_SAFETY_CAP = parseDec('0.85');
const HALF = parseDec('0.5');
const EIGHT_PCT = parseDec('0.08');
const FINE_RESOLUTIONS = new Set(['1m', '5m', '15m']);

const MAJOR_COINS = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);
const slipBpsFor = (coin) => (MAJOR_COINS.has(coin) ? 25 : 50);

/** Pre-registered fixed grid of 19 arms (locked before run, selected ONLY on train, read ONCE on holdout). */
export const SETTLE_THREE_ARMS = Object.freeze([
  // Point 1 & 2 — S7 ungated (speaks immediately as soon as any trade has no stop)
  { id: 's7_app_danger_fix', group: 's7_ungated', kind: 's7', stopMode: 'danger_fix', gate: 'always' },
  { id: 's7_app_propose_stop', group: 's7_ungated', kind: 's7', stopMode: 'propose_stop', gate: 'always' },
  { id: 's7_half_worst_day', group: 's7_ungated', kind: 's7', stopMode: 'half_worst_day', gate: 'always' },
  { id: 's7_full_worst_day', group: 's7_ungated', kind: 's7', stopMode: 'full_worst_day', gate: 'always' },
  { id: 's7_entry_8pct_safe', group: 's7_ungated', kind: 's7', stopMode: 'entry_8pct_safe', gate: 'always' },
  { id: 's7_entry_8pct_raw', group: 's7_ungated', kind: 's7', stopMode: 'entry_8pct_raw', gate: 'always' },

  // Point 1 & 2 — S7 gated by `#18903` (`wouldWorstDayForceClose`: worst day >= room to liquidation)
  { id: 's7_wd_liq__danger_fix', group: 's7_wd_liq', kind: 's7', stopMode: 'danger_fix', gate: 'wd_liq' },
  { id: 's7_wd_liq__propose_stop', group: 's7_wd_liq', kind: 's7', stopMode: 'propose_stop', gate: 'wd_liq' },
  { id: 's7_wd_liq__half_wd', group: 's7_wd_liq', kind: 's7', stopMode: 'half_worst_day', gate: 'wd_liq' },
  { id: 's7_wd_liq__full_wd', group: 's7_wd_liq', kind: 's7', stopMode: 'full_worst_day', gate: 'wd_liq' },
  { id: 's7_wd_liq__8pct_safe', group: 's7_wd_liq', kind: 's7', stopMode: 'entry_8pct_safe', gate: 'wd_liq' },

  // Point 3A — Next Clip (exact account-level carry-forward, true live size & pre-add entry)
  { id: 'next_clip_03pct', group: 'next_clip', kind: 'next_clip', behindThresh: parseDec('0.003') },
  { id: 'next_clip_1pct', group: 'next_clip', kind: 'next_clip', behindThresh: parseDec('0.01') },
  { id: 'next_clip_3pct', group: 'next_clip', kind: 'next_clip', behindThresh: parseDec('0.03') },

  // Point 3B — Stop Ratchet (exact account-level carry-forward, live open size, adversarial cautious bound + fine-only control)
  {
    id: 'stop_ratchet_6_3',
    group: 'stop_ratchet',
    kind: 'stop_ratchet',
    armPct: parseDec('0.06'),
    trailPct: parseDec('0.03'),
    fineOnly: false,
  },
  {
    id: 'stop_ratchet_8_4',
    group: 'stop_ratchet',
    kind: 'stop_ratchet',
    armPct: parseDec('0.08'),
    trailPct: parseDec('0.04'),
    fineOnly: false,
  },
  {
    id: 'stop_ratchet_10_5',
    group: 'stop_ratchet',
    kind: 'stop_ratchet',
    armPct: parseDec('0.10'),
    trailPct: parseDec('0.05'),
    fineOnly: false,
  },
  {
    id: 'stop_ratchet_fine_6_3',
    group: 'stop_ratchet_fine',
    kind: 'stop_ratchet',
    armPct: parseDec('0.06'),
    trailPct: parseDec('0.03'),
    fineOnly: true,
  },
  {
    id: 'stop_ratchet_fine_8_4',
    group: 'stop_ratchet_fine',
    kind: 'stop_ratchet',
    armPct: parseDec('0.08'),
    trailPct: parseDec('0.04'),
    fineOnly: true,
  },
]);

/**
 * Exact stop price calculation matching the live customer app (`leave.ts:46` `proposeStop`,
 * `dangers.ts:77` `shield`), plus wider coin-scaled stops (`0.5x` and `1.0x` causal worst day)
 * and `8%` entry stops.
 *
 * Returns `{ stopPrice, away } | null` (`null` when no safe stop fits strictly before liquidation).
 */
export function computeS7StopPrice(open, coin, equity, marketMap, dailyIndex, atMs, stopMode) {
  const target = open.find((o) => o.coin === coin);
  if (!target || target.size === ZERO || target.mark <= ZERO) return null;
  const side = target.size > ZERO ? 'long' : 'short';
  const bareValue = mul(abs(target.size), target.mark, 'ceil');
  const single = singleMarketLiqMove(open, coin, equity, marketMap);
  const room = single ? single.move : null;

  // Raw 8% entry stop matching `guardian.mjs` (`entry_stop_8pct`) directly — does not clamp to room.
  if (stopMode === 'entry_8pct_raw') {
    const away = EIGHT_PCT;
    const stopPrice = side === 'long' ? mul(target.mark, sub(ONE, away), 'ceil') : mul(target.mark, add(ONE, away), 'floor');
    return stopPrice > ZERO ? { stopPrice, away } : null;
  }

  let away = null;
  if (stopMode === 'danger_fix') {
    // Exact `apps/customer/src/next/live/risk/dangers.ts:77` (`shield`) + `hurt.ts:823` (`stopToOffer`):
    // tighter (closer to mark) of `min(0.03, room/2)` and `stopAway('0.03', { value, equity })`.
    if (room !== null && room <= ZERO) return null;
    const stopToOfferAway = room === null ? USUAL_FALLBACK : min(USUAL_FALLBACK, div(room, TWO, 'floor'));
    const leastAway = shieldStopAway(USUAL_FALLBACK, { value: bareValue, equity: equity > ZERO ? equity : null, room: null });
    away = min(stopToOfferAway, leastAway);
  } else if (stopMode === 'propose_stop') {
    // Exact `apps/customer/src/next/live/lines/leave.ts:46` (`proposeStop`):
    // `stopAway('0.03', { value, equity, room })`.
    if (room !== null && room <= ZERO) return null;
    away = shieldStopAway(USUAL_FALLBACK, { value: bareValue, equity: equity > ZERO ? equity : null, room });
  } else if (stopMode === 'half_worst_day' || stopMode === 'full_worst_day') {
    if (room !== null && room <= ZERO) return null;
    const wd = causalWorstDayMove(dailyIndex, coin, side, atMs).move;
    let desired = stopMode === 'half_worst_day' ? mul(wd, HALF, 'half-up') : wd;
    if (side === 'long' && desired > MAX_LONG_STOP_AWAY) desired = MAX_LONG_STOP_AWAY;
    if (room !== null) {
      const cap = mul(room, ROOM_SAFETY_CAP, 'floor');
      if (desired > cap) desired = cap;
    }
    away = max(MIN_STOP_AWAY, desired);
  } else if (stopMode === 'entry_8pct_safe') {
    if (room !== null && room <= ZERO) return null;
    let desired = EIGHT_PCT;
    if (room !== null) {
      const cap = mul(room, ROOM_SAFETY_CAP, 'floor');
      if (desired > cap) desired = cap;
    }
    away = max(MIN_STOP_AWAY, desired);
  } else {
    throw new Error(`Unknown stopMode: ${stopMode}`);
  }

  if (away === null || away <= ZERO) return null;
  if (side === 'long' && away >= ONE) return null;
  const stopPrice = side === 'long' ? mul(target.mark, sub(ONE, away), 'ceil') : mul(target.mark, add(ONE, away), 'floor');
  if (stopPrice <= ZERO) return null;

  // Exact `stopIsSafe` check from `leave.ts:34` & `dangers.ts:88`: losing side of mark AND strictly before liquidation.
  const wrongSide = side === 'long' ? stopPrice >= target.mark : stopPrice <= target.mark;
  if (wrongSide) return null;
  if (single && single.liqPrice > ZERO) {
    const pastLiq = side === 'long' ? stopPrice <= single.liqPrice : stopPrice >= single.liqPrice;
    if (pastLiq) return null;
  }
  return { stopPrice, away };
}

/** Exact `#18903` `wouldWorstDayForceClose` gate: true iff causal worst day move >= room to liquidation. */
export function wouldWorstDayClosePosition(open, coin, equity, marketMap, dailyIndex, atMs) {
  const target = open.find((o) => o.coin === coin);
  if (!target || target.size === ZERO || target.mark <= ZERO) return false;
  const single = singleMarketLiqMove(open, coin, equity, marketMap);
  if (!single) return false; // unliquidatable (e.g. <= 1x long)
  if (single.move <= ZERO) return true;
  const side = target.size > ZERO ? 'long' : 'short';
  const wd = causalWorstDayMove(dailyIndex, coin, side, atMs).move;
  return wd >= single.move;
}

/**
 * Exact UTC-day >50% trading drawdown tracker.
 * Completely invariant to external deposits and withdrawals:
 *   - Deposits increase `dayBaseEq` (fresh capital at risk today).
 *   - Withdrawals never count as trading loss, and never shrink `dayBaseEq` once the day is already negative.
 *   - Dust guard: requires `dayBaseEq >= $10` so leftover pennies never trigger false ruin.
 */
function createDayRuinTracker(startMs, startEq) {
  const tracker = {
    curDay: Math.floor(startMs / DAY_MS),
    dayStartEq: startEq,
    dayBaseEq: max(ZERO, startEq),
    dayNetTransfers: ZERO,
    lostHalfSettled: false,
    lostHalfIntraday: false,
    worstDayLossPctBps: 0, // max single-day settled trading loss in bps (0..10000+)
  };

  const evaluate = (eq, settled) => {
    const dayPnl = sub(sub(eq, tracker.dayNetTransfers), tracker.dayStartEq);
    if (tracker.dayBaseEq >= MIN_DAY_CAPITAL_FOR_RUIN && dayPnl < ZERO) {
      const lossAbs = abs(dayPnl);
      const isHalf = lossAbs * 2n > tracker.dayBaseEq;
      if (isHalf) {
        tracker.lostHalfIntraday = true;
        if (settled) tracker.lostHalfSettled = true;
      }
      if (settled) {
        const bps = Number((lossAbs * 10_000n) / tracker.dayBaseEq);
        if (Number.isFinite(bps) && bps > tracker.worstDayLossPctBps) {
          tracker.worstDayLossPctBps = Math.min(100_000, Math.round(bps));
        }
      }
    }
    return dayPnl;
  };

  return {
    tracker,
    advanceDayIfNeeded(atMs, prevEq) {
      const d = Math.floor(atMs / DAY_MS);
      if (d > tracker.curDay) {
        evaluate(prevEq, true);
        tracker.curDay = d;
        tracker.dayStartEq = prevEq;
        tracker.dayBaseEq = max(ZERO, prevEq);
        tracker.dayNetTransfers = ZERO;
      }
    },
    onMove(atMs, eqBeforeMove, worth) {
      this.advanceDayIfNeeded(atMs, eqBeforeMove);
      const pnlBefore = evaluate(eqBeforeMove, false);
      tracker.dayNetTransfers = add(tracker.dayNetTransfers, worth);
      if (worth > ZERO) {
        tracker.dayBaseEq = add(tracker.dayBaseEq, worth);
      } else if (worth < ZERO && pnlBefore >= ZERO) {
        tracker.dayBaseEq = max(ZERO, add(tracker.dayBaseEq, worth));
      }
    },
    checkIntraday(atMs, eq) {
      this.advanceDayIfNeeded(atMs, eq);
      evaluate(eq, false);
    },
    checkSettled(atMs, eq) {
      this.advanceDayIfNeeded(atMs, eq);
      evaluate(eq, true);
    },
    finalize(eq) {
      evaluate(eq, true);
    },
  };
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

/** Total capital put into the account during the window (`max(initialCash + positive deposits, $10)`). */
export function computeAccountCapital(account) {
  let cap = max(ZERO, account.initialCash);
  const events = account.events ?? [];
  for (let i = 0; i < events.length; i += 1) {
    if (events[i].kind === 'move' && events[i].data.worth > ZERO) {
      cap = add(cap, events[i].data.worth);
    }
  }
  return max(MIN_DAY_CAPITAL_FOR_RUIN, cap);
}

/**
 * Unified account-level carry-forward simulator for Baseline, S7, Next Clip, and Stop Ratchet.
 * Walks the IDENTICAL chronological event + multi-resolution candle timeline for every mode so:
 *   - Baseline and every strategy share identical UTC-day ruin measurement.
 *   - Zero-trigger identity (`spoken === 0 => finalEquity === baseline.finalEquity` and identical ruin flags)
 *     holds to the exact wei.
 */
export function simulateSettleArm(account, dailyIndex, spec, { cautious = true } = {}) {
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const nextOpenByFill = buildNextOpenAfterLiqMap(events);
  const kind = spec.kind; // 'baseline' | 's7' | 'next_clip' | 'stop_ratchet'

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
    modified: false,
    stopPrice: null,
    openOrderId: null,
    seenOrderIds: new Set(),
    blockedOrderIds: new Set(),
    // Stop Ratchet live state
    ratchetArmed: false,
    peakFav: item.lastMark,
    ratchetStop: null,
    rescuedUntilMs: null,
  }));

  const openArr = () => {
    const out = [];
    for (const [c, p] of positions) {
      if (p.size === ZERO) continue;
      const m = marks.get(c) ?? p.lastMark;
      if (m <= ZERO) continue;
      out.push({ coin: c, size: p.size, mark: m, entry: p.entry });
    }
    return out;
  };

  const curEq = () => {
    let eq = cash;
    for (const [c, p] of positions) {
      if (p.size === ZERO) continue;
      eq = add(eq, mul(p.size, sub(marks.get(c) ?? p.lastMark, p.entry), 'floor'));
    }
    return eq;
  };

  let spoken = 0;
  let stopsHit = 0;
  let stopUnplaceable = 0;
  let liquidations = 0;
  let trueLiqRescues = 0;
  let blockedAdds = 0;
  // Stop Ratchet resolution telemetry
  let ratchetTriggersTotal = 0;
  let ratchetTriggersFine = 0;
  let ratchetTriggersCoarse = 0;
  let ratchetTriggersAmbiguous = 0;
  let ratchetTriggersOnFill = 0;
  let ratchetFineBarsSeen = 0;
  let ratchetCoarseBarsSeen = 0;
  let lastCheckedHour = -1;

  const startMs = events.length > 0 ? events[0].atMs : (account.firstEventMs ?? 0);
  const dayRuin = createDayRuinTracker(startMs, curEq());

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
    p.modified = true;
    const rem = sub(heldAbs, qty);
    if (rem <= ZERO) {
      p.size = ZERO;
      p.scale = ZERO;
      p.stoppedOut = true;
      p.stopPrice = null;
      p.ratchetArmed = false;
      p.ratchetStop = null;
    } else {
      p.size = long ? rem : -rem;
      p.scale = p.origSize !== ZERO ? div(rem, abs(p.origSize), 'floor') : ONE;
    }
  };

  const liquidateSim = (atMs) => {
    const open = openArr();
    if (open.length === 0) return;
    for (let i = 0; i < open.length; i += 1) {
      const o = open[i];
      closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
    }
    cash = max(ZERO, cautious ? ZERO : cash);
    liquidations += 1;
    dayRuin.checkSettled(atMs, curEq());
  };

  const settleRescues = (atMs) => {
    let anyClosed = false;
    for (const [c, p] of positions) {
      if (p.size !== ZERO && p.rescuedUntilMs !== null && atMs >= p.rescuedUntilMs) {
        closePart(c, abs(p.size), marks.get(c) ?? p.lastMark, cautious ? slipBpsFor(c) : 0);
        p.rescuedUntilMs = null;
        p.stoppedOut = false;
        p.origSize = ZERO;
        anyClosed = true;
      }
    }
    if (anyClosed) dayRuin.checkSettled(atMs, curEq());
  };

  /** S7: arm stop on a coin if it has no stop yet and satisfies the gate (`always` or `wd_liq`). */
  const tryArmS7OnCoin = (coin, atMs, { recountOnSameOrder = false } = {}) => {
    if (kind !== 's7') return;
    const p = positions.get(coin);
    if (!p || p.size === ZERO || p.stoppedOut) return;
    if (p.stopPrice !== null && !recountOnSameOrder) return;
    const open = openArr();
    const eq = curEq();
    if (eq <= ZERO) return;
    if (spec.gate === 'wd_liq' && !wouldWorstDayClosePosition(open, coin, eq, marketMap, dailyIndex, atMs)) {
      return;
    }
    const proposal = computeS7StopPrice(open, coin, eq, marketMap, dailyIndex, atMs, spec.stopMode);
    if (!proposal) {
      if (!recountOnSameOrder) stopUnplaceable += 1;
      return;
    }
    const wasNull = p.stopPrice === null;
    p.stopPrice = proposal.stopPrice;
    if (wasNull) spoken += 1;
  };

  /** Check S7 hard stops and synthetic liquidations at a sub-bar point. */
  const checkS7AndLiqAtPoint = (atMs, prevMarks, withinCandle) => {
    settleRescues(atMs);
    if (kind === 's7') {
      let hitAny = false;
      for (const [coin, p] of positions) {
        if (p.size === ZERO || p.stopPrice === null) continue;
        const m = marks.get(coin) ?? p.lastMark;
        const long = p.size > ZERO;
        if (long ? m <= p.stopPrice : m >= p.stopPrice) {
          const pm = prevMarks.get(coin) ?? p.lastMark;
          const gapped = !withinCandle && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
          closePart(coin, abs(p.size), cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(coin) : 0);
          stopsHit += 1;
          hitAny = true;
        }
      }
      if (hitAny) dayRuin.checkSettled(atMs, curEq());
    }
    // Synthetic cross-margin liquidation check once strategy has intervened
    if (kind !== 'baseline' && spoken > 0) {
      const open = openArr();
      if (open.length > 0) {
        const eq = curEq();
        const pm = portfolioMarginState(open, eq, marketMap);
        if (eq <= pm.totalMM) {
          liquidateSim(atMs);
        }
      }
    }
  };

  /**
   * Stop Ratchet: process ONE atomic candle bar in Cautious mode using strictly causal
   * bar-level rules (never credits bar.high to escape bar.low hitting an existing stop,
   * caps same-bar arm+pullback exits conservatively at `bar.close` / `armStop`, and tracks
   * every bar whose range >= trailPct as coarse/ambiguous).
   */
  const processRatchetBarCautious = (coin, p, bar, resolution, atMs) => {
    const isFine = FINE_RESOLUTIONS.has(resolution);
    if (isFine) ratchetFineBarsSeen += 1;
    else ratchetCoarseBarsSeen += 1;
    if (spec.fineOnly && !isFine) return;

    const long = p.size > ZERO;
    const armPct = spec.armPct;
    const trailPct = spec.trailPct;
    const barRangePct = bar.high > ZERO ? div(sub(bar.high, bar.low), bar.high, 'ceil') : ZERO;
    const barIsAmbiguous = barRangePct >= trailPct;

    const fireRatchet = (execPx) => {
      closePart(coin, abs(p.size), execPx, slipBpsFor(coin));
      spoken += 1;
      stopsHit += 1;
      ratchetTriggersTotal += 1;
      if (isFine) ratchetTriggersFine += 1;
      else ratchetTriggersCoarse += 1;
      if (barIsAmbiguous) ratchetTriggersAmbiguous += 1;
      dayRuin.checkSettled(atMs, curEq());
    };

    if (long) {
      const armPx = mul(p.entry, add(ONE, armPct), 'ceil');
      if (p.ratchetArmed && p.ratchetStop !== null) {
        if (bar.open <= p.ratchetStop) {
          fireRatchet(bar.open);
          return;
        }
        if (bar.low <= p.ratchetStop) {
          // Never let bar.high raise the stop before bar.low hits existing stop
          fireRatchet(p.ratchetStop);
          return;
        }
        const candPeak = max(p.peakFav, bar.high);
        const candStop = mul(candPeak, sub(ONE, trailPct), 'floor');
        if (bar.close <= candStop) {
          // Guaranteed peak-before-close pullback: conservative exit bounded by bar.close
          fireRatchet(min(candStop, max(p.ratchetStop, bar.close)));
          return;
        }
        p.peakFav = candPeak;
        p.ratchetStop = candStop;
      } else if (bar.high >= armPx) {
        const armStop = mul(armPx, sub(ONE, trailPct), 'floor');
        const candStop = mul(bar.high, sub(ONE, trailPct), 'floor');
        if (bar.close <= candStop) {
          // Guaranteed arm + pullback before close: conservative exit never above bar.close (floored at armStop)
          fireRatchet(min(candStop, max(armStop, bar.close)));
          return;
        }
        p.ratchetArmed = true;
        p.peakFav = bar.high;
        p.ratchetStop = candStop;
      }
    } else {
      const armPx = mul(p.entry, sub(ONE, armPct), 'floor');
      if (p.ratchetArmed && p.ratchetStop !== null) {
        if (bar.open >= p.ratchetStop) {
          fireRatchet(bar.open);
          return;
        }
        if (bar.high >= p.ratchetStop) {
          fireRatchet(p.ratchetStop);
          return;
        }
        const candPeak = min(p.peakFav, bar.low);
        const candStop = mul(candPeak, add(ONE, trailPct), 'ceil');
        if (bar.close >= candStop) {
          fireRatchet(max(candStop, min(p.ratchetStop, bar.close)));
          return;
        }
        p.peakFav = candPeak;
        p.ratchetStop = candStop;
      } else if (bar.low <= armPx) {
        const armStop = mul(armPx, add(ONE, trailPct), 'ceil');
        const candStop = mul(bar.low, add(ONE, trailPct), 'ceil');
        if (bar.close >= candStop) {
          fireRatchet(max(candStop, min(armStop, bar.close)));
          return;
        }
        p.ratchetArmed = true;
        p.peakFav = bar.low;
        p.ratchetStop = candStop;
      }
    }
  };

  /** Stop Ratchet: check a single price point (used in Generous sub-bar walk and on fills). */
  const processRatchetPoint = (coin, p, price, prevPrice, withinCandle, resolution, atMs, onFill = false) => {
    const isFine = onFill || FINE_RESOLUTIONS.has(resolution);
    if (spec.fineOnly && !onFill && !isFine) return;

    const long = p.size > ZERO;
    const armPct = spec.armPct;
    const trailPct = spec.trailPct;

    if (long) {
      const armPx = mul(p.entry, add(ONE, armPct), 'ceil');
      if (p.ratchetArmed && p.ratchetStop !== null) {
        if (price <= p.ratchetStop) {
          const gapped = !withinCandle && prevPrice > p.ratchetStop && price < p.ratchetStop;
          closePart(coin, abs(p.size), cautious && gapped ? price : p.ratchetStop, cautious ? slipBpsFor(coin) : 0);
          spoken += 1;
          stopsHit += 1;
          ratchetTriggersTotal += 1;
          if (onFill) ratchetTriggersOnFill += 1;
          else if (isFine) ratchetTriggersFine += 1;
          else ratchetTriggersCoarse += 1;
          dayRuin.checkSettled(atMs, curEq());
          return;
        }
        if (price > p.peakFav) {
          p.peakFav = price;
          p.ratchetStop = mul(p.peakFav, sub(ONE, trailPct), 'floor');
        }
      } else if (price >= armPx) {
        p.ratchetArmed = true;
        p.peakFav = max(p.peakFav, price);
        p.ratchetStop = mul(p.peakFav, sub(ONE, trailPct), 'floor');
      }
    } else {
      const armPx = mul(p.entry, sub(ONE, armPct), 'floor');
      if (p.ratchetArmed && p.ratchetStop !== null) {
        if (price >= p.ratchetStop) {
          const gapped = !withinCandle && prevPrice < p.ratchetStop && price > p.ratchetStop;
          closePart(coin, abs(p.size), cautious && gapped ? price : p.ratchetStop, cautious ? slipBpsFor(coin) : 0);
          spoken += 1;
          stopsHit += 1;
          ratchetTriggersTotal += 1;
          if (onFill) ratchetTriggersOnFill += 1;
          else if (isFine) ratchetTriggersFine += 1;
          else ratchetTriggersCoarse += 1;
          dayRuin.checkSettled(atMs, curEq());
          return;
        }
        if (price < p.peakFav) {
          p.peakFav = price;
          p.ratchetStop = mul(p.peakFav, add(ONE, trailPct), 'ceil');
        }
      } else if (price <= armPx) {
        p.ratchetArmed = true;
        p.peakFav = p.peakFav > ZERO ? min(p.peakFav, price) : price;
        p.ratchetStop = mul(p.peakFav, add(ONE, trailPct), 'ceil');
      }
    }
  };

  /** Walk multi-resolution candles across (fromMs, toMs) identically for baseline and every strategy. */
  const walkCandles = (fromMs, toMs) => {
    const openCoins = [];
    for (const [c, p] of positions) {
      if (p.size !== ZERO) openCoins.push(c);
    }
    if (openCoins.length === 0 || toMs <= fromMs) return;

    const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, fromMs, toMs);
    if (resolution === 'missing' || bars.length === 0) return;

    for (let b = 0; b < bars.length; b += 1) {
      const slot = bars[b];
      const barRes = slot.resolution ?? resolution;

      // For Stop Ratchet in Cautious mode, evaluate each bar atomically with adversarial intra-bar bound!
      if (kind === 'stop_ratchet' && cautious) {
        // First advance day boundary at bar open if needed
        const openAtMs = Math.max(fromMs + 1, slot.openMs);
        if (openAtMs < toMs) {
          dayRuin.advanceDayIfNeeded(openAtMs, curEq());
          for (const [coin, bar] of slot.byCoin) {
            const p = positions.get(coin);
            if (!p || p.size === ZERO || p.stoppedOut) continue;
            processRatchetBarCautious(coin, p, bar, barRes, openAtMs);
          }
          // Update marks across the bar's 4 sub-points for intraday ruin + synthetic liq checks
          for (let phase = 0; phase < 4; phase += 1) {
            for (const [coin, bar] of slot.byCoin) {
              const pts = expandBarSubPoints(bar);
              marks.set(coin, pts[phase].price);
              const p = positions.get(coin);
              if (p) p.lastMark = pts[phase].price;
            }
            const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
            if (subAt > fromMs && subAt < toMs) {
              settleRescues(subAt);
              dayRuin.checkIntraday(subAt, curEq());
              if (spoken > 0) {
                const open = openArr();
                if (open.length > 0) {
                  const eq = curEq();
                  if (eq <= portfolioMarginState(open, eq, marketMap).totalMM) liquidateSim(subAt);
                }
              }
            }
          }
        }
        continue;
      }

      // Standard 4-phase OHLC walk (used identically by baseline, S7, Next Clip, and Stop Ratchet Generous)
      if (kind === 'stop_ratchet' && !cautious) {
        if (FINE_RESOLUTIONS.has(barRes)) ratchetFineBarsSeen += slot.byCoin.size;
        else ratchetCoarseBarsSeen += slot.byCoin.size;
      }
      for (let phase = 0; phase < 4; phase += 1) {
        const prevMarks = new Map(marks);
        for (const [coin, bar] of slot.byCoin) {
          const pts = expandBarSubPoints(bar);
          marks.set(coin, pts[phase].price);
          const p = positions.get(coin);
          if (p) p.lastMark = pts[phase].price;
        }
        const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
        if (subAt <= fromMs || subAt >= toMs) continue;

        if (kind === 'baseline') {
          dayRuin.checkIntraday(subAt, curEq());
          continue;
        }

        if (kind === 'stop_ratchet') {
          settleRescues(subAt);
          for (const [coin] of slot.byCoin) {
            const p = positions.get(coin);
            if (!p || p.size === ZERO || p.stoppedOut) continue;
            processRatchetPoint(coin, p, marks.get(coin) ?? p.lastMark, prevMarks.get(coin) ?? p.lastMark, phase > 0, barRes, subAt, false);
          }
        }

        checkS7AndLiqAtPoint(subAt, prevMarks, phase > 0);
        dayRuin.checkIntraday(subAt, curEq());

        // For gated S7 (`wd_liq`), check hourly if intraday price drift pushes an unprotected trade into worst-day liq!
        if (kind === 's7' && spec.gate === 'wd_liq') {
          const hourKey = Math.floor(subAt / HOUR_MS);
          if (hourKey !== lastCheckedHour) {
            lastCheckedHour = hourKey;
            for (const [coin, p] of positions) {
              if (p.size !== ZERO && !p.stoppedOut && p.stopPrice === null) {
                tryArmS7OnCoin(coin, subAt);
              }
            }
          }
        }
      }
    }
  };

  // Arm S7 on any pre-held positions right at startMs if ungated or already inside wd_liq
  if (kind === 's7') {
    for (const [coin, p] of positions) {
      if (p.size !== ZERO) tryArmS7OnCoin(coin, startMs);
    }
  }

  let prevMs = startMs;

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];

    if (ev.atMs > prevMs) {
      walkCandles(prevMs, ev.atMs);
    }
    prevMs = ev.atMs;
    settleRescues(ev.atMs);

    if (ev.kind === 'move') {
      const eqBefore = curEq();
      dayRuin.onMove(ev.atMs, eqBefore, ev.data.worth);
      cash = add(cash, ev.data.worth);
      continue;
    }

    if (ev.kind === 'funding') {
      dayRuin.advanceDayIfNeeded(ev.atMs, curEq());
      if (kind === 'baseline') {
        cash = add(cash, ev.data.amount);
      } else {
        cash = add(cash, resolveFundingCash(positions, ev.data));
      }
      dayRuin.checkIntraday(ev.atMs, curEq());
      continue;
    }

    // Fill event
    const f = ev.data;
    dayRuin.advanceDayIfNeeded(f.atMs, curEq());
    const prevMarks = new Map(marks);
    marks.set(f.coin, f.price);
    const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
    const signedDelta = f.side === 'buy' ? f.size : -f.size;
    const after = add(f.before, signedDelta);

    // ---- BASELINE ----
    if (kind === 'baseline') {
      let p = positions.get(f.coin);
      if (f.before === ZERO && after !== ZERO) {
        cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
        positions.set(f.coin, {
          size: after,
          entry: f.price,
          origSize: after,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          modified: false,
          stopPrice: null,
          openOrderId: f.orderId,
          seenOrderIds: new Set([f.orderId]),
          blockedOrderIds: new Set(),
          ratchetArmed: false,
          peakFav: f.price,
          ratchetStop: null,
          rescuedUntilMs: null,
        });
        if (f.liquidates) {
          liquidations += 1;
          dayRuin.checkSettled(f.atMs, curEq());
        } else {
          dayRuin.checkIntraday(f.atMs, curEq());
        }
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
          modified: false,
          stopPrice: null,
          openOrderId: null,
          seenOrderIds: new Set(),
          blockedOrderIds: new Set(),
          ratchetArmed: false,
          peakFav: f.price,
          ratchetStop: null,
          rescuedUntilMs: null,
        };
        positions.set(f.coin, p);
      }
      p.lastMark = f.price;
      const sameDirBase = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      if (sameDirBase) {
        const oldAbs = abs(p.size);
        const newAbs = add(oldAbs, f.size);
        if (newAbs > ZERO) {
          p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
        }
        p.size = after;
        p.origSize = after;
        cash = sub(cash, feeUsdc);
        dayRuin.checkIntraday(f.atMs, curEq());
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const long = p.size > ZERO;
        const pnl =
          f.made !== null
            ? f.made
            : long
              ? mul(closedBase, sub(f.price, p.entry), 'floor')
              : mul(closedBase, sub(p.entry, f.price), 'floor');
        cash = add(cash, sub(pnl, feeUsdc));
        if (flipBase > ZERO && after !== ZERO) {
          p.entry = f.price;
        }
        p.size = after;
        p.origSize = after;
        if (f.liquidates) liquidations += 1;
        dayRuin.checkSettled(f.atMs, curEq());
      }
      continue;
    }

    // ---- STRATEGY FILL PROCESSING (S7, Next Clip, Stop Ratchet) ----
    let p = positions.get(f.coin);
    if (p && p.rescuedUntilMs !== null && f.before === ZERO) {
      closePart(f.coin, abs(p.size), f.price, cautious ? slipBpsFor(f.coin) : 0);
      p.rescuedUntilMs = null;
      p.stoppedOut = false;
      p.origSize = ZERO;
      dayRuin.checkSettled(f.atMs, curEq());
    }

    // Brand-new trade opening (baseline was flat)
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
        modified: !canOpen,
        stopPrice: null,
        openOrderId: f.orderId,
        seenOrderIds: new Set([f.orderId]),
        blockedOrderIds: new Set(),
        ratchetArmed: false,
        peakFav: f.price,
        ratchetStop: null,
        rescuedUntilMs: null,
      });
      if (canOpen && kind === 's7') {
        tryArmS7OnCoin(f.coin, f.atMs);
      }
      dayRuin.checkIntraday(f.atMs, curEq());
      continue;
    }

    // Position already open before history began (clipped open)
    if (!p) {
      p = {
        size: f.before,
        entry: inferClippedEntry(f),
        origSize: f.before,
        scale: ONE,
        lastMark: f.price,
        stoppedOut: false,
        modified: false,
        stopPrice: null,
        openOrderId: null,
        seenOrderIds: new Set(),
        blockedOrderIds: new Set(),
        ratchetArmed: false,
        peakFav: f.price,
        ratchetStop: null,
        rescuedUntilMs: null,
      };
      positions.set(f.coin, p);
    }

    p.lastMark = f.price;
    const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
    const untouched = !p.stoppedOut && !p.modified && p.scale === ONE && p.rescuedUntilMs === null;

    if (sameDir) {
      p.origSize = after;
      if (!p.stoppedOut && p.size !== ZERO) {
        // NEXT CLIP: check if this is a NEW order adding to a currently underwater live position!
        if (kind === 'next_clip') {
          const isSameAcceptedOrder = p.seenOrderIds.has(f.orderId);
          const isAlreadyBlockedOrder = p.blockedOrderIds.has(f.orderId);
          let shouldBlock = isAlreadyBlockedOrder;
          if (!isSameAcceptedOrder && !isAlreadyBlockedOrder && p.entry > ZERO) {
            const long = p.size > ZERO;
            const behindShare = long
              ? f.price < p.entry
                ? div(sub(p.entry, f.price), p.entry, 'floor')
                : ZERO
              : f.price > p.entry
                ? div(sub(f.price, p.entry), p.entry, 'floor')
                : ZERO;
            if (behindShare >= spec.behindThresh) {
              shouldBlock = true;
              p.blockedOrderIds.add(f.orderId);
              spoken += 1;
              blockedAdds += 1;
            }
          }
          if (shouldBlock) {
            // Exact lot-level skip: keep TRUE pre-add `p.size` and TRUE pre-add `p.entry`, pay $0 fee on skipped add!
            p.modified = true;
            p.scale = after !== ZERO ? div(abs(p.size), abs(after), 'floor') : ZERO;
            dayRuin.checkIntraday(f.atMs, curEq());
            continue;
          }
          // Accepted add (either same opening order or non-underwater add): add exact `f.size` at exact `f.price`!
          p.seenOrderIds.add(f.orderId);
          const oldAbs = abs(p.size);
          const newAbs = add(oldAbs, f.size);
          if (newAbs > ZERO) {
            p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
          }
          p.size = untouched ? after : p.size > ZERO ? newAbs : -newAbs;
          p.scale = after !== ZERO ? div(abs(p.size), abs(after), 'floor') : ONE;
          cash = sub(cash, feeUsdc);
          dayRuin.checkIntraday(f.atMs, curEq());
          continue;
        }

        // Standard add for S7 and Stop Ratchet
        const addAbs = untouched ? f.size : mul(f.size, p.scale, 'floor');
        const oldAbs = abs(p.size);
        const newAbs = add(oldAbs, addAbs);
        if (newAbs > ZERO) {
          p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
        }
        p.size = untouched ? after : p.size > ZERO ? newAbs : -newAbs;
        cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));

        if (kind === 's7') {
          // If this fill is a split fill of the opening order, update the stop on the full opening size without double-counting `spoken`
          if (f.orderId === p.openOrderId && p.stopPrice !== null) {
            tryArmS7OnCoin(f.coin, f.atMs, { recountOnSameOrder: true });
          } else if (p.stopPrice === null) {
            tryArmS7OnCoin(f.coin, f.atMs);
          }
        }
        if (kind === 'stop_ratchet') {
          processRatchetPoint(f.coin, p, f.price, prevMarks.get(f.coin) ?? f.price, true, 'fill', f.atMs, true);
        }
        checkS7AndLiqAtPoint(f.atMs, prevMarks, true);
      }
      dayRuin.checkIntraday(f.atMs, curEq());
      continue;
    }

    // Baseline LIQUIDATION fill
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
        liquidations += 1;
        dayRuin.checkSettled(f.atMs, curEq());
        continue;
      }
      // Check if our simulated (possibly smaller) portfolio survives baseline liquidation at f.price!
      const openNow = openArr();
      const eqNow = curEq();
      const pmNow = portfolioMarginState(openNow, eqNow, marketMap);
      if (eqNow <= pmNow.totalMM) {
        liquidateSim(f.atMs);
      } else {
        trueLiqRescues += 1;
        p.rescuedUntilMs = nextOpenByFill.get(i) ?? f.atMs + RESCUE_HORIZON_MS;
      }
      p.origSize = after;
      continue;
    }

    // Normal partial close / full close / flip
    const heldBase = abs(f.before);
    const closedBase = min(heldBase, f.size);
    const flipBase = sub(f.size, closedBase);
    const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;
    const flipFee = sub(feeUsdc, feeShare);

    if (!p.stoppedOut && p.size !== ZERO && heldBase > ZERO) {
      // Check if Stop Ratchet or S7 stop would already have triggered at `f.price` before the trader closed?
      // Only if a hard stop was already crossed before this fill's price; let the close itself execute cleanly if not already stopped out.
      const frac = closedBase >= heldBase ? ONE : div(closedBase, heldBase, 'half-up');
      const simClose = frac >= ONE ? abs(p.size) : mul(abs(p.size), frac, 'half-up');
      const simFee = untouched ? feeShare : div(mul(feeShare, simClose, 'ceil'), closedBase > ZERO ? closedBase : ONE, 'ceil');
      const long = p.size > ZERO;
      const pnl =
        untouched && f.made !== null
          ? f.made
          : long
            ? mul(simClose, sub(f.price, p.entry), 'floor')
            : mul(simClose, sub(p.entry, f.price), 'floor');
      cash = add(cash, sub(pnl, simFee));
      const rem = sub(abs(p.size), simClose);
      p.size = untouched && flipBase === ZERO ? after : rem <= ZERO ? ZERO : long ? rem : -rem;
      if (p.size !== ZERO && flipBase === ZERO && after !== ZERO) {
        p.scale = div(abs(p.size), abs(after), 'floor');
      }
      dayRuin.checkSettled(f.atMs, curEq());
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
        modified: !canOpen,
        stopPrice: null,
        openOrderId: f.orderId,
        seenOrderIds: new Set([f.orderId]),
        blockedOrderIds: new Set(),
        ratchetArmed: false,
        peakFav: f.price,
        ratchetStop: null,
        rescuedUntilMs: null,
      });
      if (canOpen && kind === 's7') {
        tryArmS7OnCoin(f.coin, f.atMs);
      }
      dayRuin.checkIntraday(f.atMs, curEq());
    } else {
      p.origSize = after;
      if (after === ZERO) {
        p.size = ZERO;
        p.scale = ONE;
        p.stoppedOut = false;
        p.modified = false;
        p.stopPrice = null;
        p.openOrderId = null;
        p.seenOrderIds.clear();
        p.blockedOrderIds.clear();
        p.ratchetArmed = false;
        p.peakFav = ZERO;
        p.ratchetStop = null;
        p.rescuedUntilMs = null;
      }
    }
  }

  // Walk any remaining rescued positions to the end of their 24h rescue horizon on real candles
  if (kind !== 'baseline') {
    const rescuedCoins = [...positions.entries()]
      .filter(([, p]) => p.size !== ZERO && p.rescuedUntilMs !== null)
      .map(([c, p]) => ({ coin: c, until: p.rescuedUntilMs }));
    if (rescuedCoins.length > 0) {
      const maxUntil = Math.max(...rescuedCoins.map((r) => r.until));
      walkCandles(prevMs, maxUntil + 1);
      settleRescues(maxUntil + 1);
    }
  }

  applyFinalMarks(account, marks, positions);
  const finalEquity = curEq();
  dayRuin.finalize(finalEquity);

  const hadForcedClose = liquidations > 0;
  const lostHalfSettled = dayRuin.tracker.lostHalfSettled;
  const lostHalfIntraday = dayRuin.tracker.lostHalfIntraday;

  return {
    finalEquity,
    spoken,
    stopsHit,
    stopUnplaceable,
    liquidations,
    trueLiqRescues,
    blockedAdds,
    hadForcedClose,
    lostHalfSettled,
    ruinedSettled: hadForcedClose || lostHalfSettled,
    lostHalfIntraday,
    ruinedIntraday: hadForcedClose || lostHalfIntraday,
    worstDayLossPctBps: dayRuin.tracker.worstDayLossPctBps,
    ratchetTriggersTotal,
    ratchetTriggersFine,
    ratchetTriggersCoarse,
    ratchetTriggersAmbiguous,
    ratchetTriggersOnFill,
    ratchetFineBarsSeen,
    ratchetCoarseBarsSeen,
  };
}

/**
 * Evaluate baseline AND all 19 pre-registered settling arms on ONE reconstructed account.
 * Returns exact BigInt deltas, independent cautious/generous speak counts, ruin states,
 * and Stop Ratchet candle-resolution telemetry.
 */
export function evaluateSettleThreeOnAccount(account, dailyIndex) {
  const firstMs = account.firstEventMs ?? 0;
  const lastMs = account.lastEventMs ?? firstMs;
  const spanDays = Math.max(1, lastMs > firstMs ? (lastMs - firstMs) / DAY_MS : 1);
  const spanMonths = spanDays / 30;
  const totalOrders = Math.max(1, account.totalOrders ?? 1);
  const accountCapital = computeAccountCapital(account);

  const baseline = simulateSettleArm(account, dailyIndex, { id: 'baseline', kind: 'baseline' }, { cautious: true });

  const arms = {};
  for (let i = 0; i < SETTLE_THREE_ARMS.length; i += 1) {
    const spec = SETTLE_THREE_ARMS[i];
    const c = simulateSettleArm(account, dailyIndex, spec, { cautious: true });
    const g = simulateSettleArm(account, dailyIndex, spec, { cautious: false });
    const cDelta = sub(c.finalEquity, baseline.finalEquity);
    const gDelta = sub(g.finalEquity, baseline.finalEquity);

    arms[spec.id] = {
      id: spec.id,
      group: spec.group,
      kind: spec.kind,
      spokenCautious: c.spoken,
      spokenGenerous: g.spoken,
      stopsHitCautious: c.stopsHit,
      stopsHitGenerous: g.stopsHit,
      stopUnplaceable: c.stopUnplaceable,
      trueLiqRescuesCautious: c.trueLiqRescues,
      trueLiqRescuesGenerous: g.trueLiqRescues,
      blockedAddsCautious: c.blockedAdds,
      spanDays,
      spanMonths,
      firesPerOrderCautious: c.spoken / totalOrders,
      firesPerMonthCautious: c.spoken / spanMonths,
      cautiousDelta: formatDec(cDelta),
      generousDelta: formatDec(gDelta),
      cautiousDeltaBig: cDelta,
      generousDeltaBig: gDelta,
      cautious: {
        hadForcedClose: c.hadForcedClose,
        lostHalfSettled: c.lostHalfSettled,
        ruinedSettled: c.ruinedSettled,
        lostHalfIntraday: c.lostHalfIntraday,
        ruinedIntraday: c.ruinedIntraday,
        liquidations: c.liquidations,
      },
      generous: {
        hadForcedClose: g.hadForcedClose,
        lostHalfSettled: g.lostHalfSettled,
        ruinedSettled: g.ruinedSettled,
        lostHalfIntraday: g.lostHalfIntraday,
        ruinedIntraday: g.ruinedIntraday,
        liquidations: g.liquidations,
      },
      ratchet: {
        triggersTotal: c.ratchetTriggersTotal,
        triggersFine: c.ratchetTriggersFine,
        triggersCoarse: c.ratchetTriggersCoarse,
        triggersAmbiguous: c.ratchetTriggersAmbiguous,
        triggersOnFill: c.ratchetTriggersOnFill,
        fineBarsSeen: c.ratchetFineBarsSeen,
        coarseBarsSeen: c.ratchetCoarseBarsSeen,
        genTriggersTotal: g.ratchetTriggersTotal,
        genTriggersFine: g.ratchetTriggersFine,
        genTriggersCoarse: g.ratchetTriggersCoarse,
      },
    };
  }

  return {
    accountCapital: formatDec(accountCapital),
    accountCapitalBig: accountCapital,
    spanDays,
    spanMonths,
    totalOrders,
    baseline: {
      finalEquity: formatDec(baseline.finalEquity),
      finalEquityBig: baseline.finalEquity,
      hadForcedClose: baseline.hadForcedClose,
      lostHalfSettled: baseline.lostHalfSettled,
      ruinedSettled: baseline.ruinedSettled,
      lostHalfIntraday: baseline.lostHalfIntraday,
      ruinedIntraday: baseline.ruinedIntraday,
      liquidations: baseline.liquidations,
      worstDayLossPctBps: baseline.worstDayLossPctBps,
    },
    arms,
  };
}
