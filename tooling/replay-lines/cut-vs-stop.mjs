/**
 * Exact same-account, same-moment paired empirical comparison of:
 *   - "Which trade to shrink" (BEST CUT, all 3 bases: `ordinary-week`, `worst-day`, `worst-week`)
 *   against
 *   - "Add a stop" (app default `proposeStop` 3% via `shieldStopAway`, plus wider 5% and 8% stops),
 *   BOTH followed when they first speak on an open-trade episode!
 *
 * Computes BOTH:
 *   1. Full-Account Carry-Forward (exact account-level Helped/Hurt/Neutral, Cautious & Generous $,
 *      and direct paired `CUT minus STOP` wins/losses across all 3 bases + gated candidate rules).
 *   2. Exact Same-Moment Episode-Level Head-to-Head across 13 real-time observable regimes
 *      (`single_room_ge5`, `single_room_lt5`, `multi_same_way`, `multi_hedged`, `multi_any`,
 *      `multi_pool_cut`, `near_liq_lt5`, `high_lev_ge10x`, `at_open`, `intraday_drift`,
 *      `snap_full_close`, `stop_unplaceable`) starting from the 100% IDENTICAL portfolio snapshot
 *      at the exact moment each episode first speaks — isolating exactly when (if ever) cutting
 *      clearly beats adding a stop.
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
  nearestCorrelatedLiqMove,
  ONE,
  parseDec,
  portfolioMarginState,
  shieldStopAway,
  singleMarketLiqMove,
  sub,
  ZERO,
} from './money.mjs';
import { collectWindowBars, expandBarSubPoints, inferClippedEntry, resolveFundingCash, seedInitialPositions } from './reconstruct.mjs';
import { applyFinalMarks, simulatePath } from './guardian.mjs';
import { buildDailyIndex, causalHistoricalScenario, solveBestCutExact } from './beta-two.mjs';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const RESCUE_HORIZON_MS = 24 * HOUR_MS;
const MIN_EQUITY_FOR_TRADE = parseDec('1');
const USUAL_FALLBACK = parseDec('0.03');
const FIVE_PCT = parseDec('0.05');
const EIGHT_PCT = parseDec('0.08');
const MIN_STOP_AWAY = parseDec('0.0015');
const DEFAULT_SNAP_BPS = 8500;
const MAX_EPISODES_PER_BASIS = 120;

const MAJOR_COINS = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);
const slipBpsFor = (coin) => (MAJOR_COINS.has(coin) ? 25 : 50);

export const CUT_BASES = Object.freeze(['ordinary-week', 'worst-day', 'worst-week']);

export const REGIME_KEYS = Object.freeze([
  'all_episodes',
  // Mutually exclusive 4-way book-shape partition (sums to 100% of episodes!)
  'single_room_ge5',
  'single_room_lt5',
  'multi_same_way',
  'multi_hedged',
  // Orthogonal observable real-time tags
  'multi_any',
  'multi_pool_cut',
  'near_liq_lt5',
  'high_lev_ge10x',
  'at_open',
  'intraday_drift',
  'snap_full_close',
  'stop_unplaceable',
]);

/** Compute exact safe stop price for one open position under `stopKind` (`app3` | `5pct` | `8pct`). Returns null if no safe stop fits before liquidation. */
export function computeSafeStopPrice(open, coin, equity, marketMap, stopKind) {
  const target = open.find((o) => o.coin === coin);
  if (!target || target.size === ZERO || target.mark <= ZERO) return null;
  const side = target.size > ZERO ? 'long' : 'short';
  const bareValue = mul(abs(target.size), target.mark, 'ceil');
  const single = singleMarketLiqMove(open, coin, equity, marketMap);
  const room = single ? single.move : null;

  let away;
  if (stopKind === 'app3') {
    away = shieldStopAway(USUAL_FALLBACK, { value: bareValue, equity: equity > ZERO ? equity : null, room });
  } else {
    const desired = stopKind === '8pct' ? EIGHT_PCT : FIVE_PCT;
    away = room !== null && room > ZERO ? min(desired, div(room, parseDec('2'), 'floor')) : desired;
    if (away < MIN_STOP_AWAY) away = MIN_STOP_AWAY;
  }

  const stopPx = side === 'long' ? mul(target.mark, sub(ONE, away), 'ceil') : mul(target.mark, add(ONE, away), 'floor');
  if (stopPx <= ZERO) return null;
  if (single && single.liqPrice > ZERO) {
    const pastLiq = side === 'long' ? stopPx <= single.liqPrice : stopPx >= single.liqPrice;
    if (pastLiq) return null;
  }
  return stopPx;
}

/** Classify an exact first-speak portfolio snapshot into observable real-time regime tags. */
export function classifyFirstSpeakRegimes(open, equity, plan, marketMap, isAtOpen) {
  const tags = ['all_episodes'];
  const isMulti = open.length >= 2;
  let hasLong = false;
  let hasShort = false;
  let totalNotional = ZERO;
  let minRoom = null;
  let anyStopUnplaceable = false;

  for (let i = 0; i < open.length; i += 1) {
    const o = open[i];
    if (o.size > ZERO) hasLong = true;
    else if (o.size < ZERO) hasShort = true;
    totalNotional = add(totalNotional, mul(abs(o.size), o.mark, 'ceil'));
    const s = singleMarketLiqMove(open, o.coin, equity, marketMap);
    if (s && (minRoom === null || s.move < minRoom)) minRoom = s.move;
    if (computeSafeStopPrice(open, o.coin, equity, marketMap, 'app3') === null) {
      anyStopUnplaceable = true;
    }
  }

  const corr = nearestCorrelatedLiqMove(open, equity, marketMap);
  const nearestLiq = corr && minRoom !== null ? min(corr.move, minRoom) : corr ? corr.move : minRoom;

  // Mutually exclusive 4-way book partition
  if (!isMulti) {
    if (minRoom !== null && minRoom < FIVE_PCT) tags.push('single_room_lt5');
    else tags.push('single_room_ge5');
  } else if (hasLong && hasShort) {
    tags.push('multi_hedged');
  } else {
    tags.push('multi_same_way');
  }

  if (isMulti) tags.push('multi_any');
  if (plan.kind === 'pool') tags.push('multi_pool_cut');
  if (nearestLiq !== null && nearestLiq < FIVE_PCT) tags.push('near_liq_lt5');
  if (equity > ZERO && totalNotional >= equity * 10n) tags.push('high_lev_ge10x');
  if (isAtOpen) tags.push('at_open');
  else tags.push('intraday_drift');
  if (plan.snappedFull) tags.push('snap_full_close');
  if (anyStopUnplaceable) tags.push('stop_unplaceable');

  return tags;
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

function accountSpanInfo(account) {
  const firstMs = account.firstEventMs ?? 0;
  const lastMs = account.lastEventMs ?? firstMs;
  const spanDays = Math.max(1, lastMs > firstMs ? (lastMs - firstMs) / DAY_MS : 1);
  return { spanDays, spanMonths: spanDays / 30, totalOrders: Math.max(1, account.totalOrders ?? 1) };
}

// ---------------------------------------------------------------- 1. Full-Account Carry-Forward First-Speak Paired Engine

/**
 * Evaluate ONE full-account carry-forward arm (`cut`, `stop_app3`, `stop_5pct`, `stop_8pct`, `stop_app3_single`)
 * triggered on the FIRST speak of each open/add/flip episode under `basis` (`ordinary-week` | `worst-day` | `worst-week`),
 * optionally filtered by an observable real-time `regimeFilter`.
 */
export function evaluateFirstSpeakArm(
  account,
  dailyIndex,
  { id, basis = 'worst-day', arm = 'cut', regimeFilter = null, baseEq = null } = {},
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
      trims: 0,
      rescuedUntilMs: null,
    }));

    let spoken = 0;
    let stopUnplaceableCount = 0;
    let stopsHit = 0;
    let trueLiqRescues = 0;
    let episodeActed = false;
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
        p.stopPrice = null;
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

    const checkStopsAndLiqAt = (atMs, prevMarks, withinCandle) => {
      settleRescues(atMs);
      if (arm !== 'cut') {
        for (const [coin, p] of positions) {
          if (p.size === ZERO || p.stopPrice === null) continue;
          const m = marks.get(coin) ?? p.lastMark;
          const long = p.size > ZERO;
          if (long ? m <= p.stopPrice : m >= p.stopPrice) {
            const pm = prevMarks.get(coin) ?? p.lastMark;
            const gapped = !withinCandle && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
            closePart(coin, abs(p.size), cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(coin) : 0);
            stopsHit += 1;
          }
        }
      }
      if (spoken > 0) {
        const open = openArr();
        if (open.length > 0) {
          const eq = curEq();
          const pm = portfolioMarginState(open, eq, marketMap);
          if (eq <= pm.totalMM) {
            for (const o of open) closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
            cash = max(ZERO, cautious ? ZERO : cash);
          }
        }
      }
    };

    const checkFirstSpeakAt = (atMs, isAtOpen) => {
      if (episodeActed) return;
      const open = openArr();
      if (open.length === 0) return;
      const eq = curEq();
      if (eq <= ZERO) return;

      const sc = causalHistoricalScenario(dailyIndex, open, atMs, basis);
      if (sc.status !== 'fall') return;

      const solved = solveBestCutExact(open, eq, sc.prices, marketMap, medianTakerBps, cautious ? slipBpsFor : null, {
        snapBps: DEFAULT_SNAP_BPS,
      });
      if (solved.status !== 'cut') return;

      const plan = solved.plan;
      if (regimeFilter !== null) {
        const tags = classifyFirstSpeakRegimes(open, eq, plan, marketMap, isAtOpen);
        if (!tags.includes(regimeFilter)) return;
      }

      episodeActed = true;

      if (arm === 'cut') {
        for (const [coin, cutQ] of plan.cuts.entries()) {
          if (cutQ <= ZERO) continue;
          const p = positions.get(coin);
          if (!p || p.size === ZERO) continue;
          closePart(coin, cutQ, marks.get(coin) ?? p.lastMark, cautious ? slipBpsFor(coin) : 0);
          p.trims += 1;
        }
        spoken += 1;
        return;
      }

      // Stop arm: place stop on all open coins in endangered pool (or target coin only for `stop_app3_single`)
      const stopKind = arm === 'stop_8pct' ? '8pct' : arm === 'stop_5pct' ? '5pct' : 'app3';
      const targetCoins = arm === 'stop_app3_single' && plan.kind === 'single' ? [plan.coin] : open.map((o) => o.coin);
      let armedAny = false;
      for (let k = 0; k < targetCoins.length; k += 1) {
        const coin = targetCoins[k];
        const p = positions.get(coin);
        if (!p || p.size === ZERO || p.stoppedOut) continue;
        // If already has a stop from an earlier episode in the same position, keep it
        if (p.stopPrice !== null) {
          armedAny = true;
          continue;
        }
        const stopPx = computeSafeStopPrice(open, coin, eq, marketMap, stopKind);
        if (stopPx !== null) {
          p.stopPrice = stopPx;
          armedAny = true;
        } else {
          stopUnplaceableCount += 1;
        }
      }
      if (armedAny) spoken += 1;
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
              const prevMarks = new Map(marks);
              for (const [c, bar] of slot.byCoin) {
                const pts = expandBarSubPoints(bar);
                marks.set(c, pts[phase].price);
                const p = positions.get(c);
                if (p) p.lastMark = pts[phase].price;
              }
              const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
              if (subAt <= prevMs || subAt >= ev.atMs) continue;
              checkStopsAndLiqAt(subAt, prevMarks, phase > 0);
              const hourKey = Math.floor(subAt / HOUR_MS);
              if (hourKey !== lastCheckedHour) {
                lastCheckedHour = hourKey;
                checkFirstSpeakAt(subAt, false);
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
          stopPrice: null,
          trims: 0,
          rescuedUntilMs: null,
        });
        episodeActed = false;
        if (canOpen) checkFirstSpeakAt(f.atMs, true);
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
          trims: 0,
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
          episodeActed = false;
          checkFirstSpeakAt(f.atMs, true);
        }
        continue;
      }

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
          trims: 0,
          rescuedUntilMs: null,
        });
        episodeActed = false;
        if (canOpen) checkFirstSpeakAt(f.atMs, true);
      } else {
        p.origSize = after;
        if (after === ZERO) {
          p.size = ZERO;
          p.scale = ONE;
          p.stoppedOut = false;
          p.stopPrice = null;
          p.trims = 0;
          p.rescuedUntilMs = null;
          if (openArr().length === 0) episodeActed = false;
        }
      }
    }

    // Settle rescued positions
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
            if (subAt > prevMs && subAt <= maxUntil) checkStopsAndLiqAt(subAt, prevMarks, phase > 0);
          }
        }
      }
      settleRescues(maxUntil + 1);
    }

    applyFinalMarks(account, marks, positions);
    return { finalEquity: curEq(), spoken, stopUnplaceableCount, stopsHit, trueLiqRescues };
  };

  const c = run(true);
  const g = run(false);
  const cDelta = sub(c.finalEquity, baselineEq);
  const gDelta = sub(g.finalEquity, baselineEq);

  return {
    id,
    basis,
    arm,
    regimeFilter,
    spokenCount: c.spoken,
    stopUnplaceableCount: c.stopUnplaceableCount,
    stopsHit: c.stopsHit,
    trueLiqRescues: c.trueLiqRescues,
    spanDays,
    spanMonths,
    firesPerOrder: c.spoken / totalOrders,
    firesPerMonth: c.spoken / spanMonths,
    cautiousDelta: formatDec(cDelta),
    generousDelta: formatDec(gDelta),
    cautiousDeltaBig: cDelta,
    generousDeltaBig: gDelta,
    helpedCautious: cDelta > ZERO,
    hurtCautious: cDelta < ZERO,
    helpedGenerous: gDelta > ZERO,
    hurtGenerous: gDelta < ZERO,
  };
}

// ---------------------------------------------------------------- 2. Exact Same-Moment Isolated Episode Head-to-Head (13 Regimes)

/**
 * Forward-simulate ONE isolated episode from exact starting snapshot `(startIdx, startMs, startCash, startPositions, startMarks)`
 * until every coin open at `startMs` closes/liquidates in baseline (plus 24h rescue walk if baseline liquidated while arm survived).
 * Returns exact final equity for that isolated episode.
 */
function forwardSimulateEpisode(account, snapshot, arm, { cautious = true } = {}) {
  const { events, marketMap, candlesByCoin, medianTakerBps } = account;
  const trackedCoins = new Set(snapshot.open.map((o) => o.coin));
  let cash = snapshot.cash;
  const marks = new Map(snapshot.marks);
  const positions = new Map();

  for (let i = 0; i < snapshot.open.length; i += 1) {
    const o = snapshot.open[i];
    positions.set(o.coin, {
      size: o.size,
      entry: o.entry,
      origSize: o.size,
      scale: ONE,
      lastMark: o.mark,
      stoppedOut: false,
      stopPrice: null,
      rescuedUntilMs: null,
      baseClosed: false,
    });
  }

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
      p.stopPrice = null;
    } else {
      p.size = long ? rem : -rem;
      if (p.origSize !== ZERO) p.scale = div(rem, abs(p.origSize), 'floor');
    }
  };

  let armIntervened = false;

  // Apply the exact action right at `snapshot.startMs`
  if (arm === 'cut') {
    for (const [coin, cutQ] of snapshot.plan.cuts.entries()) {
      if (cutQ <= ZERO) continue;
      const p = positions.get(coin);
      if (!p || p.size === ZERO) continue;
      closePart(coin, cutQ, marks.get(coin) ?? p.lastMark, cautious ? slipBpsFor(coin) : 0);
      armIntervened = true;
    }
  } else if (arm !== 'base') {
    const stopKind = arm === 'stop_8pct' ? '8pct' : arm === 'stop_5pct' ? '5pct' : 'app3';
    const targetCoins =
      arm === 'stop_app3_single' && snapshot.plan.kind === 'single' ? [snapshot.plan.coin] : snapshot.open.map((o) => o.coin);
    for (let k = 0; k < targetCoins.length; k += 1) {
      const coin = targetCoins[k];
      const p = positions.get(coin);
      if (!p || p.size === ZERO) continue;
      const stopPx = computeSafeStopPrice(snapshot.open, coin, snapshot.equity, marketMap, stopKind);
      if (stopPx !== null) {
        p.stopPrice = stopPx;
        armIntervened = true;
      }
    }
  }

  const settleRescues = (atMs) => {
    for (const [c, p] of positions) {
      if (p.size !== ZERO && p.rescuedUntilMs !== null && atMs >= p.rescuedUntilMs) {
        closePart(c, abs(p.size), marks.get(c) ?? p.lastMark, cautious ? slipBpsFor(c) : 0);
        p.rescuedUntilMs = null;
      }
    }
  };

  const checkStopsAndLiq = (atMs, prevMarks, withinCandle) => {
    settleRescues(atMs);
    if (arm !== 'base' && arm !== 'cut') {
      for (const [coin, p] of positions) {
        if (p.size === ZERO || p.stopPrice === null) continue;
        const m = marks.get(coin) ?? p.lastMark;
        const long = p.size > ZERO;
        if (long ? m <= p.stopPrice : m >= p.stopPrice) {
          const pm = prevMarks.get(coin) ?? p.lastMark;
          const gapped = !withinCandle && (long ? m < p.stopPrice && pm > p.stopPrice : m > p.stopPrice && pm < p.stopPrice);
          closePart(coin, abs(p.size), cautious && gapped ? m : p.stopPrice, cautious ? slipBpsFor(coin) : 0);
        }
      }
    }
    if (armIntervened) {
      const open = openArr();
      if (open.length > 0) {
        const eq = curEq();
        const pm = portfolioMarginState(open, eq, marketMap);
        if (eq <= pm.totalMM) {
          for (const o of open) closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
          cash = max(ZERO, cautious ? ZERO : cash);
        }
      }
    }
  };

  const allBaselineClosed = () => {
    for (const p of positions.values()) {
      if (!p.baseClosed) return false;
    }
    return true;
  };

  let prevMs = snapshot.startMs;
  let lastProcessedMs = snapshot.startMs;

  for (let i = snapshot.nextEventIdx; i < events.length; i += 1) {
    if (allBaselineClosed()) break;
    const ev = events[i];

    // Walk candles only for still-open tracked coins
    const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);
    if (arm !== 'base' && openCoins.length > 0 && ev.atMs > prevMs) {
      const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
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
            if (subAt > prevMs && subAt < ev.atMs) checkStopsAndLiq(subAt, prevMarks, phase > 0);
          }
        }
      }
    }

    prevMs = ev.atMs;
    lastProcessedMs = ev.atMs;
    settleRescues(ev.atMs);

    if (ev.kind === 'move') continue;
    if (ev.kind === 'funding') {
      if (!trackedCoins.has(ev.data.coin)) continue;
      const p = positions.get(ev.data.coin);
      if (!p || p.baseClosed) continue;
      cash = add(cash, arm === 'base' ? ev.data.amount : resolveFundingCash(positions, ev.data));
      continue;
    }

    const f = ev.data;
    if (!trackedCoins.has(f.coin)) continue;
    const p = positions.get(f.coin);
    if (!p || p.baseClosed) continue;

    marks.set(f.coin, f.price);
    p.lastMark = f.price;
    const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
    const signedDelta = f.side === 'buy' ? f.size : -f.size;
    const after = add(f.before, signedDelta);
    const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
    const untouched = arm === 'base' || (!p.stoppedOut && p.scale === ONE && p.rescuedUntilMs === null);

    if (sameDir) {
      p.origSize = after;
      if (!p.stoppedOut && p.size !== ZERO && p.scale > ZERO) {
        const addAbs = untouched ? f.size : mul(f.size, p.scale, 'floor');
        const oldAbs = abs(p.size);
        const newAbs = add(oldAbs, addAbs);
        if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
        p.size = untouched ? after : p.size > ZERO ? newAbs : -newAbs;
        cash = sub(cash, mul(feeUsdc, p.scale, 'ceil'));
      }
      continue;
    }

    if (f.liquidates) {
      p.baseClosed = true;
      if (arm === 'base' || !armIntervened) {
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
        p.size = ZERO;
        continue;
      }
      if (p.size === ZERO || p.stoppedOut) continue;
      const openNow = openArr();
      const eqNow = curEq();
      const pmNow = portfolioMarginState(openNow, eqNow, marketMap);
      if (eqNow <= pmNow.totalMM) {
        for (const o of openNow) closePart(o.coin, abs(o.size), o.mark, cautious ? slipBpsFor(o.coin) : 0);
        cash = max(ZERO, cautious ? ZERO : cash);
      } else {
        // Survived baseline liquidation! Walk up to 24h rescue horizon
        p.rescuedUntilMs = f.atMs + RESCUE_HORIZON_MS;
      }
      continue;
    }

    // Normal close / partial / flip
    const heldBase = abs(f.before);
    const closedBase = min(heldBase, f.size);
    const flipBase = sub(f.size, closedBase);
    const feeShare = f.size > ZERO ? div(mul(feeUsdc, closedBase, 'half-up'), f.size, 'half-up') : feeUsdc;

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

    if (after === ZERO || flipBase > ZERO) {
      p.baseClosed = true;
      p.size = ZERO;
    } else {
      p.origSize = after;
    }
  }

  // Walk any rescued positions up to their 24h horizon
  if (arm !== 'base') {
    const rescued = [...positions.entries()]
      .filter(([, p]) => p.size !== ZERO && p.rescuedUntilMs !== null)
      .map(([c, p]) => ({ coin: c, until: p.rescuedUntilMs }));
    if (rescued.length > 0) {
      const maxUntil = Math.max(...rescued.map((r) => r.until));
      const { resolution, bars } = collectWindowBars(
        candlesByCoin,
        rescued.map((r) => r.coin),
        lastProcessedMs,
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
            if (subAt > lastProcessedMs && subAt <= maxUntil) checkStopsAndLiq(subAt, prevMarks, phase > 0);
          }
        }
      }
      settleRescues(maxUntil + 1);
    }
  }

  // Any position still open at end of history gets identical final mark
  applyFinalMarks(account, marks, positions);
  return curEq();
}

/**
 * Extract all baseline first-speak moments for `basis` and evaluate ALL 6 arms (`base`, `cut`,
 * `stop_app3`, `stop_5pct`, `stop_8pct`, `stop_app3_single`) from the EXACT SAME snapshot!
 */
export function evaluateSameMomentEpisodes(account, dailyIndex, basis = 'worst-day') {
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  let cash = initialCash;
  const positions = new Map();
  const marks = new Map();
  seedInitialPositions(account, positions, marks, (item) => ({
    size: item.size,
    entry: item.entry,
    lastMark: item.lastMark,
  }));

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

  const episodes = [];
  let episodeActed = false;
  let prevMs = events.length > 0 ? events[0].atMs : 0;
  let lastCheckedHour = -1;

  const tryCaptureMoment = (atMs, nextEventIdx, isAtOpen) => {
    if (episodeActed || episodes.length >= MAX_EPISODES_PER_BASIS) return;
    const open = openArr();
    if (open.length === 0) return;
    const eq = curEq();
    if (eq <= ZERO) return;

    const sc = causalHistoricalScenario(dailyIndex, open, atMs, basis);
    if (sc.status !== 'fall') return;

    const solvedCaut = solveBestCutExact(open, eq, sc.prices, marketMap, medianTakerBps, slipBpsFor, {
      snapBps: DEFAULT_SNAP_BPS,
    });
    if (solvedCaut.status !== 'cut') return;

    episodeActed = true;
    const plan = solvedCaut.plan;
    const regimes = classifyFirstSpeakRegimes(open, eq, plan, marketMap, isAtOpen);
    const snapshot = {
      startMs: atMs,
      nextEventIdx,
      cash,
      equity: eq,
      open: open.map((o) => ({ ...o })),
      marks: new Map(marks),
      plan,
    };

    const baseC = forwardSimulateEpisode(account, snapshot, 'base', { cautious: true });
    const cutC = forwardSimulateEpisode(account, snapshot, 'cut', { cautious: true });
    const s3C = forwardSimulateEpisode(account, snapshot, 'stop_app3', { cautious: true });
    const s5C = forwardSimulateEpisode(account, snapshot, 'stop_5pct', { cautious: true });
    const s8C = forwardSimulateEpisode(account, snapshot, 'stop_8pct', { cautious: true });
    const s3sC = forwardSimulateEpisode(account, snapshot, 'stop_app3_single', { cautious: true });

    const cutG = forwardSimulateEpisode(account, snapshot, 'cut', { cautious: false });
    const s3G = forwardSimulateEpisode(account, snapshot, 'stop_app3', { cautious: false });
    const s5G = forwardSimulateEpisode(account, snapshot, 'stop_5pct', { cautious: false });
    const s8G = forwardSimulateEpisode(account, snapshot, 'stop_8pct', { cautious: false });
    const s3sG = forwardSimulateEpisode(account, snapshot, 'stop_app3_single', { cautious: false });

    episodes.push({
      regimes,
      cutCaut: sub(cutC, baseC),
      cutGen: sub(cutG, baseC),
      s3Caut: sub(s3C, baseC),
      s3Gen: sub(s3G, baseC),
      s5Caut: sub(s5C, baseC),
      s5Gen: sub(s5G, baseC),
      s8Caut: sub(s8C, baseC),
      s8Gen: sub(s8G, baseC),
      s3sCaut: sub(s3sC, baseC),
      s3sGen: sub(s3sG, baseC),
    });
  };

  for (let i = 0; i < events.length; i += 1) {
    const ev = events[i];
    const openCoins = [...positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);

    if (openCoins.length > 0 && !episodeActed && episodes.length < MAX_EPISODES_PER_BASIS && ev.atMs > prevMs) {
      const { resolution, bars } = collectWindowBars(candlesByCoin, openCoins, prevMs, ev.atMs);
      if (resolution !== 'missing') {
        for (let b = 0; b < bars.length && !episodeActed; b += 1) {
          const slot = bars[b];
          for (let phase = 0; phase < 4 && !episodeActed; phase += 1) {
            for (const [c, bar] of slot.byCoin) {
              const pts = expandBarSubPoints(bar);
              marks.set(c, pts[phase].price);
              const p = positions.get(c);
              if (p) p.lastMark = pts[phase].price;
            }
            const subAt = slot.openMs + Math.floor(((slot.closeMs - slot.openMs) * phase) / 4);
            if (subAt <= prevMs || subAt >= ev.atMs) continue;
            const hourKey = Math.floor(subAt / HOUR_MS);
            if (hourKey !== lastCheckedHour) {
              lastCheckedHour = hourKey;
              tryCaptureMoment(subAt, i, false);
            }
          }
        }
      }
    }

    prevMs = ev.atMs;

    if (ev.kind === 'move') {
      cash = add(cash, ev.data.worth);
      continue;
    }
    if (ev.kind === 'funding') {
      cash = add(cash, ev.data.amount);
      continue;
    }

    const f = ev.data;
    marks.set(f.coin, f.price);
    const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
    const signedDelta = f.side === 'buy' ? f.size : -f.size;
    const after = add(f.before, signedDelta);

    if (f.before === ZERO && after !== ZERO) {
      cash = add(cash, sub(f.made ?? ZERO, feeUsdc));
      positions.set(f.coin, { size: after, entry: f.price, lastMark: f.price });
      episodeActed = false;
      tryCaptureMoment(f.atMs, i + 1, true);
      continue;
    }

    let p = positions.get(f.coin);
    if (!p) {
      p = { size: f.before, entry: inferClippedEntry(f), lastMark: f.price };
      positions.set(f.coin, p);
    }
    p.lastMark = f.price;
    const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
    if (sameDir) {
      const oldAbs = abs(p.size);
      const newAbs = add(oldAbs, f.size);
      if (newAbs > ZERO) p.entry = div(add(mul(oldAbs, p.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
      p.size = after;
      cash = sub(cash, feeUsdc);
      episodeActed = false;
      tryCaptureMoment(f.atMs, i + 1, true);
    } else {
      const heldBase = abs(f.before);
      const closedBase = min(heldBase, f.size);
      const flipBase = sub(f.size, closedBase);
      const long = p.size > ZERO;
      const pnl =
        f.made !== null ? f.made : long ? mul(closedBase, sub(f.price, p.entry), 'floor') : mul(closedBase, sub(p.entry, f.price), 'floor');
      cash = add(cash, sub(pnl, feeUsdc));
      if (flipBase > ZERO && after !== ZERO) {
        p.entry = f.price;
        p.size = after;
        episodeActed = false;
        tryCaptureMoment(f.atMs, i + 1, true);
      } else {
        p.size = after;
        if (after === ZERO && openArr().length === 0) episodeActed = false;
      }
    }
  }

  return episodes;
}

// ---------------------------------------------------------------- Full Account Entry Point

export const ACCOUNT_ARM_SPECS = Object.freeze([
  // All 3 bases: Cut vs Stop(App 3%) vs Stop(5%) vs Stop(8%), first-speak per episode
  ...CUT_BASES.flatMap((basis) => [
    { id: `${basis}__cut`, basis, arm: 'cut', regimeFilter: null },
    { id: `${basis}__stop_app3`, basis, arm: 'stop_app3', regimeFilter: null },
    { id: `${basis}__stop_5pct`, basis, arm: 'stop_5pct', regimeFilter: null },
    { id: `${basis}__stop_8pct`, basis, arm: 'stop_8pct', regimeFilter: null },
  ]),
  // Diagnostic: stop ONLY the single coin BEST CUT picked (on worst-day)
  { id: 'worst-day__stop_app3_single', basis: 'worst-day', arm: 'stop_app3_single', regimeFilter: null },

  // Candidate single-sentence gated rules on `worst-day`: Cut vs Stop(App 3% & 8%) on the exact gated moments!
  { id: 'gate_multi_same_way__cut', basis: 'worst-day', arm: 'cut', regimeFilter: 'multi_same_way' },
  { id: 'gate_multi_same_way__stop_app3', basis: 'worst-day', arm: 'stop_app3', regimeFilter: 'multi_same_way' },
  { id: 'gate_multi_same_way__stop_8pct', basis: 'worst-day', arm: 'stop_8pct', regimeFilter: 'multi_same_way' },

  { id: 'gate_multi_hedged__cut', basis: 'worst-day', arm: 'cut', regimeFilter: 'multi_hedged' },
  { id: 'gate_multi_hedged__stop_app3', basis: 'worst-day', arm: 'stop_app3', regimeFilter: 'multi_hedged' },
  { id: 'gate_multi_hedged__stop_8pct', basis: 'worst-day', arm: 'stop_8pct', regimeFilter: 'multi_hedged' },

  { id: 'gate_multi_any__cut', basis: 'worst-day', arm: 'cut', regimeFilter: 'multi_any' },
  { id: 'gate_multi_any__stop_app3', basis: 'worst-day', arm: 'stop_app3', regimeFilter: 'multi_any' },
  { id: 'gate_multi_any__stop_8pct', basis: 'worst-day', arm: 'stop_8pct', regimeFilter: 'multi_any' },

  { id: 'gate_near_liq_lt5__cut', basis: 'worst-day', arm: 'cut', regimeFilter: 'near_liq_lt5' },
  { id: 'gate_near_liq_lt5__stop_app3', basis: 'worst-day', arm: 'stop_app3', regimeFilter: 'near_liq_lt5' },
  { id: 'gate_near_liq_lt5__stop_8pct', basis: 'worst-day', arm: 'stop_8pct', regimeFilter: 'near_liq_lt5' },

  { id: 'gate_pool_cut__cut', basis: 'worst-day', arm: 'cut', regimeFilter: 'multi_pool_cut' },
  { id: 'gate_pool_cut__stop_app3', basis: 'worst-day', arm: 'stop_app3', regimeFilter: 'multi_pool_cut' },
  { id: 'gate_pool_cut__stop_8pct', basis: 'worst-day', arm: 'stop_8pct', regimeFilter: 'multi_pool_cut' },
]);

/** Run the complete paired Cut vs Stop (3%/5%/8%) comparison on one reconstructed account. */
export function evaluateCutVsStopOnAccount(account, dailyIndex = null) {
  const idx = dailyIndex ?? buildDailyIndex(account.candlesByCoin);
  const baseEq = simulatePath(account, { kind: 'baseline' }, { cautious: true }).finalEquity;

  const arms = {};
  for (let i = 0; i < ACCOUNT_ARM_SPECS.length; i += 1) {
    const spec = ACCOUNT_ARM_SPECS[i];
    arms[spec.id] = evaluateFirstSpeakArm(account, idx, { ...spec, baseEq });
  }

  const episodesByBasis = {};
  for (let i = 0; i < CUT_BASES.length; i += 1) {
    const b = CUT_BASES[i];
    episodesByBasis[b] = evaluateSameMomentEpisodes(account, idx, b);
  }

  return { arms, episodesByBasis };
}
