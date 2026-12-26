/**
 * THE GUARDIAN vs PLAIN STOP empirical replay engine.
 *
 * Measures on real event + candle timelines (with full carry-forward of equity and remaining
 * position sizes):
 *   1. Baseline: actual historical outcome (including forced liquidations).
 *   2. THE GUARDIAN: pre-authorized automatic shrinking of the single best trade shortly before
 *      a forced close (reduce-only, never opens), tested across trigger distances (2%, 3%, 5%)
 *      and cut fractions (1/3, 1/2, target-10%-buffer), with up to 2 staged trims.
 *   3. PLAIN STOP A (Pre-Liq 100% Close): closes 100% of open risk at the exact same pre-liq
 *      trigger threshold — pure test of "shrink best trade" vs "close everything before liq".
 *   4. PLAIN STOP B (Entry Stop-Loss): places a plain hard stop from entry (3%, 5%, 8%, or
 *      `shield` from `apps/customer/src/next/base/offer.ts`) on every opened position.
 *
 * Every strategy produces BOTH a Cautious figure (taker fee + slippage + gap-through failure)
 * and a Generous figure (taker fee + trigger fill, capturing backstop liquidation fee avoidance).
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
  pickBestCut,
  portfolioMarginState,
  shieldStopAway,
  singleMarketLiqMove,
  sub,
  ZERO,
} from './money.mjs';
import {
  collectWindowBars,
  expandBarSubPoints,
  inferClippedEntry,
  lookupPriceAt,
  resolveFundingCash,
  seedInitialPositions,
} from './reconstruct.mjs';

const MAJOR_COINS = new Set(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB']);
const RESCUE_HORIZON_MS = 24 * 3_600_000; // 24h candle walk for a position rescued past baseline liquidation
const MIN_EQUITY_FOR_TRADE = parseDec('1');

/** Slippage bps in cautious mode: 25 bps on major liquid perps, 50 bps on smaller altcoins. */
function cautiousSlippageBps(coin) {
  return MAJOR_COINS.has(coin) ? 25 : 50;
}

/** Compute simulated cross equity from cash + mark-to-market open positions. */
function markEquity(cash, simPositions, marks) {
  let eq = cash;
  for (const [coin, pos] of simPositions) {
    if (pos.size === ZERO) continue;
    const mark = marks.get(coin) ?? pos.lastMark;
    eq = add(eq, mul(pos.size, sub(mark, pos.entry), 'floor'));
  }
  return eq;
}

/** Snapshot open positions array for margin helper calls. */
function openList(simPositions, marks) {
  const out = [];
  for (const [coin, pos] of simPositions) {
    if (pos.size === ZERO) continue;
    const mark = marks.get(coin) ?? pos.lastMark;
    if (mark <= ZERO) continue;
    out.push({ coin, size: pos.size, mark, entry: pos.entry });
  }
  return out;
}

/** Close a fraction (or 100%) of a simulated position at `execPrice`, updating cash & position cleanly. */
function executeSimClose(state, coin, closeAbsSize, execPrice, feeBps, slipBps) {
  const pos = state.positions.get(coin);
  if (!pos || pos.size === ZERO || closeAbsSize <= ZERO) return ZERO;
  const heldAbs = abs(pos.size);
  const qty = min(heldAbs, closeAbsSize);
  const long = pos.size > ZERO;
  // Slippage moves execution price against us (lower for selling longs, higher for buying shorts)
  const slipDelta = slipBps > 0 ? mulBps(execPrice, slipBps, 'ceil') : ZERO;
  const fillPx = long ? max(parseDec('0.000001'), sub(execPrice, slipDelta)) : add(execPrice, slipDelta);
  const pnl = long ? mul(qty, sub(fillPx, pos.entry), 'floor') : mul(qty, sub(pos.entry, fillPx), 'floor');
  const notional = mul(qty, fillPx, 'ceil');
  const fee = mulBps(notional, feeBps, 'ceil');
  state.cash = add(state.cash, sub(pnl, fee));

  const remainingAbs = sub(heldAbs, qty);
  if (remainingAbs <= ZERO) {
    pos.size = ZERO;
    pos.scale = ZERO;
  } else {
    pos.size = long ? remainingAbs : -remainingAbs;
    if (pos.origSize !== ZERO) {
      pos.scale = div(remainingAbs, abs(pos.origSize), 'floor');
    }
  }
  return sub(pnl, fee);
}

/**
 * Liquidate the entire simulated cross portfolio at current marks.
 * In Cautious mode, Hyperliquid's backstop liquidation takes the remaining maintenance margin (equity -> max(0, eq - mm*0.5) or 0).
 * In Generous mode, realizes mark PnL + taker fee floored at 0.
 */
function liquidatePortfolio(state, marks, marketMap, cautious, feeBps) {
  let closedCount = 0;
  for (const [coin, pos] of state.positions) {
    if (pos.size === ZERO) continue;
    const mark = marks.get(coin) ?? pos.lastMark;
    executeSimClose(state, coin, abs(pos.size), mark, feeBps, cautious ? cautiousSlippageBps(coin) : 0);
    pos.stoppedOut = true;
    closedCount += 1;
  }
  if (cautious) {
    // Backstop liquidation leaves near-zero equity (conservative clamp)
    state.cash = max(ZERO, min(state.cash, ZERO));
  } else {
    state.cash = max(ZERO, state.cash);
  }
  state.liquidations += 1;
  return closedCount;
}

/**
 * Update every open coin's mark to a single deterministic final price at `account.lastEventMs`
 * (using the finest available candle at `lastEventMs`, falling back to last fill mark).
 * Applied identically to BOTH baseline and every strategy so untouched open positions never
 * create spurious savings or losses.
 */
export function applyFinalMarks(account, marks, positions) {
  const atMs = account.lastEventMs;
  if (!atMs) return;
  for (const [coin, pos] of positions) {
    if (pos.size === ZERO) continue;
    const looked = lookupPriceAt(account.candlesByCoin, coin, atMs, marks);
    if (looked && looked.price > ZERO) {
      marks.set(coin, looked.price);
      pos.lastMark = looked.price;
    }
  }
}

/**
 * Evaluate a single strategy on a reconstructed account under either `cautious` or `generous` execution.
 *
 * `strategy`:
 *   - `{ kind: 'baseline' }`
 *   - `{ kind: 'guardian', triggerDist, cutMode, maxTrims }`
 *   - `{ kind: 'pre_liq_stop', triggerDist }`
 *   - `{ kind: 'entry_stop', stopDist, useShield }`
 */
export function simulatePath(account, strategy, { cautious = true } = {}) {
  const { events, initialCash, marketMap, candlesByCoin, medianTakerBps } = account;
  const feeBps = medianTakerBps;

  const state = {
    cash: initialCash,
    positions: new Map(), // coin -> { size, entry, origSize, scale, lastMark, stoppedOut, trims, stopPrice, rescuedUntilMs }
    marks: new Map(),
    triggers: 0,
    trueLiqRescues: 0,
    nearMissTriggers: 0,
    gapThroughFailures: 0,
    liquidations: 0,
    barsChecked: 0,
    missingCandleWindows: 0,
    // Track per-trade episodes where Guardian/Stop acted so we can classify true rescue vs near-miss
    actedThisEpisode: new Map(), // coin -> { triggered: boolean, rescued: boolean }
  };

  // Seed pre-held positions identically for BOTH baseline and strategies so pre-history open exposure matches!
  seedInitialPositions(account, state.positions, state.marks, (item) => ({
    size: item.size,
    entry: item.entry,
    origSize: item.size,
    scale: ONE,
    lastMark: item.lastMark,
    stoppedOut: false,
    trims: 0,
    stopPrice: null,
    rescuedUntilMs: null,
  }));

  // Pre-index next opening fill timestamp per coin so rescued positions close before trader's next trade on same coin
  const nextOpenByFillIndex = new Map();
  for (let i = 0; i < events.length; i += 1) {
    if (events[i].kind !== 'fill') continue;
    const f = events[i].data;
    if (!f.liquidates) continue;
    let nextOpenMs = f.atMs + RESCUE_HORIZON_MS;
    for (let j = i + 1; j < events.length; j += 1) {
      if (events[j].kind === 'fill' && events[j].data.coin === f.coin) {
        nextOpenMs = min(BigInt(nextOpenMs), BigInt(events[j].data.atMs));
        break;
      }
    }
    nextOpenByFillIndex.set(i, Number(nextOpenMs));
  }

  /** Settle any rescued position whose 24h walk window has elapsed before `atMs`. */
  const settleExpiredRescues = (atMs) => {
    for (const [coin, pos] of state.positions) {
      if (pos.size !== ZERO && pos.rescuedUntilMs !== null && atMs >= pos.rescuedUntilMs) {
        const mark = state.marks.get(coin) ?? pos.lastMark;
        executeSimClose(state, coin, abs(pos.size), mark, feeBps, cautious ? cautiousSlippageBps(coin) : 0);
        pos.rescuedUntilMs = null;
        pos.origSize = ZERO;
        pos.stoppedOut = false;
      }
    }
  };

  /** Check Guardian / Pre-Liq Stop / Entry Stop / Liquidation at a price checkpoint. */
  const checkRiskAtPoint = (atMs, prevMarks, withinCandle, barId = null) => {
    settleExpiredRescues(atMs);
    const open = openList(state.positions, state.marks);
    if (open.length === 0) return;

    const eq = markEquity(state.cash, state.positions, state.marks);
    const pm = portfolioMarginState(open, eq, marketMap);

    // 1. Entry Stop-Loss check (Plain Stop B)
    if (strategy.kind === 'entry_stop') {
      for (let i = 0; i < open.length; i += 1) {
        const p = open[i];
        const pos = state.positions.get(p.coin);
        if (!pos || pos.stopPrice === null) continue;
        const long = pos.size > ZERO;
        const hit = long ? p.mark <= pos.stopPrice : p.mark >= pos.stopPrice;
        if (!hit) continue;
        const prevMark = prevMarks.get(p.coin) ?? pos.lastMark;
        const gapped =
          !withinCandle && (long ? p.mark < pos.stopPrice && prevMark > pos.stopPrice : p.mark > pos.stopPrice && prevMark < pos.stopPrice);
        // Cautious: if gapped past stop at bar open, fills at gapped open + slippage; else at stopPrice + slippage
        const fillPx = cautious && gapped ? p.mark : pos.stopPrice;
        executeSimClose(state, p.coin, abs(pos.size), fillPx, feeBps, cautious ? cautiousSlippageBps(p.coin) : 0);
        pos.stoppedOut = true;
        pos.stopPrice = null;
        state.triggers += 1;
        state.actedThisEpisode.set(p.coin, { triggered: true, rescued: false });
      }
      // After stops, check if remaining positions are still liquidated (only once strategy has intervened)
      const remOpen = openList(state.positions, state.marks);
      if (state.triggers > 0 && remOpen.length > 0) {
        const remEq = markEquity(state.cash, state.positions, state.marks);
        const remPm = portfolioMarginState(remOpen, remEq, marketMap);
        if (remEq <= remPm.totalMM) {
          liquidatePortfolio(state, state.marks, marketMap, cautious, feeBps);
        }
      }
      return;
    }

    // 2. Baseline: only follow actual historical liquidations on fills (do not invent synthetic liquidations in baseline)
    if (strategy.kind === 'baseline') return;

    // 3. Guardian or Pre-Liq 100% Plain Stop
    const triggerDist = strategy.triggerDist;
    // Check if the bar gapped straight into liquidation (eq <= totalMM)
    if (pm.crossEquity <= pm.totalMM) {
      // Check if previous checkpoint was strictly outside liquidation (possible intra-bar crossing vs true gap!)
      const prevOpen = open.map((p) => ({ ...p, mark: prevMarks.get(p.coin) ?? p.mark }));
      const prevEq = markEquity(state.cash, state.positions, prevMarks);
      const prevPm = portfolioMarginState(prevOpen, prevEq, marketMap);
      const wasAliveBefore = prevEq > prevPm.totalMM;

      if (cautious && !withinCandle) {
        // True opening gap straight past liquidation: Guardian/Pre-Liq stop CANNOT fire in time!
        state.gapThroughFailures += 1;
        if (state.triggers > 0) liquidatePortfolio(state, state.marks, marketMap, true, feeBps);
        return;
      }

      if (wasAliveBefore && withinCandle) {
        // Continuous intra-bar move crossed the trigger BEFORE hitting liquidation!
        // Compute execution marks at trigger distance above liquidation on the endangered coin(s)
        const triggerMarks = new Map(state.marks);
        let canExecuteBeforeLiq = false;
        for (let i = 0; i < prevOpen.length; i += 1) {
          const p = prevOpen[i];
          const single = singleMarketLiqMove(prevOpen, p.coin, prevEq, marketMap);
          if (!single || single.liqPrice <= ZERO) continue;
          const long = p.size > ZERO;
          const trigPx = long ? mul(single.liqPrice, add(ONE, triggerDist), 'ceil') : mul(single.liqPrice, sub(ONE, triggerDist), 'floor');
          const curMark = state.marks.get(p.coin) ?? p.mark;
          const crossed = long ? p.mark >= trigPx && curMark <= trigPx : p.mark <= trigPx && curMark >= trigPx;
          if (crossed) {
            triggerMarks.set(p.coin, trigPx);
            canExecuteBeforeLiq = true;
          }
        }
        if (canExecuteBeforeLiq) {
          const trigOpen = openList(state.positions, triggerMarks);
          const trigEq = markEquity(state.cash, state.positions, triggerMarks);
          if (strategy.kind === 'pre_liq_stop') {
            for (let i = 0; i < trigOpen.length; i += 1) {
              const p = trigOpen[i];
              executeSimClose(state, p.coin, abs(p.size), triggerMarks.get(p.coin), feeBps, cautious ? cautiousSlippageBps(p.coin) : 0);
              const pos = state.positions.get(p.coin);
              if (pos) pos.stoppedOut = true;
              state.actedThisEpisode.set(p.coin, { triggered: true, rescued: false });
            }
            state.triggers += 1;
            return;
          }
          // Guardian fires at trigger price before liquidation!
          const didTrim = applyGuardianTrim(state, trigOpen, trigEq, triggerMarks, marketMap, strategy, feeBps, cautious);
          if (didTrim) {
            // Re-check whether remaining position survives to the current bar extreme!
            const afterOpen = openList(state.positions, state.marks);
            const afterEq = markEquity(state.cash, state.positions, state.marks);
            const afterPm = portfolioMarginState(afterOpen, afterEq, marketMap);
            if (afterOpen.length > 0 && afterEq <= afterPm.totalMM) {
              liquidatePortfolio(state, state.marks, marketMap, cautious, feeBps);
            }
            return;
          }
        }
      }

      // Otherwise could not avoid liquidation: only liquidate if strategy already intervened
      // (never fabricate a phantom liquidation on an untouched survivor with approximate equity anchor!)
      if (state.triggers > 0) {
        state.gapThroughFailures += 1;
        liquidatePortfolio(state, state.marks, marketMap, cautious, feeBps);
      }
      return;
    }

    // Alive right now — check if nearest liquidation distance (single-market OR correlated) <= triggerDist!
    const corr = nearestCorrelatedLiqMove(open, eq, marketMap);
    let minSingle = null;
    for (let i = 0; i < open.length; i += 1) {
      const s = singleMarketLiqMove(open, open[i].coin, eq, marketMap);
      if (s && (minSingle === null || s.move < minSingle.move)) minSingle = s;
    }
    const worstDist = corr && minSingle ? min(corr.move, minSingle.move) : corr ? corr.move : minSingle ? minSingle.move : null;
    if (worstDist === null || worstDist > triggerDist) return;

    if (strategy.kind === 'pre_liq_stop') {
      for (let i = 0; i < open.length; i += 1) {
        const p = open[i];
        executeSimClose(state, p.coin, abs(p.size), p.mark, feeBps, cautious ? cautiousSlippageBps(p.coin) : 0);
        const pos = state.positions.get(p.coin);
        if (pos) pos.stoppedOut = true;
        state.actedThisEpisode.set(p.coin, { triggered: true, rescued: false });
      }
      state.triggers += 1;
      return;
    }

    // Guardian trigger: avoid double-firing within the same candle bar unless dangerously close (< 1%)
    const barKey = barId ?? Math.floor(atMs / 60_000);
    if (state.lastTrimBarKey === barKey && worstDist > parseDec('0.01')) return;
    if (applyGuardianTrim(state, open, eq, state.marks, marketMap, strategy, feeBps, cautious)) {
      state.lastTrimBarKey = barKey;
    }
  };

  // Walk chronological events with real multi-resolution candle bars between consecutive events
  let prevEventMs = events.length > 0 ? events[0].atMs : 0;

  for (let idx = 0; idx < events.length; idx += 1) {
    const ev = events[idx];

    // Walk candles across (prevEventMs, ev.atMs) whenever at least one simulated position is open
    const activeCoins = [...state.positions.entries()].filter(([, p]) => p.size !== ZERO).map(([c]) => c);
    if (activeCoins.length > 0 && ev.atMs > prevEventMs && strategy.kind !== 'baseline') {
      const { resolution, bars } = collectWindowBars(candlesByCoin, activeCoins, prevEventMs, ev.atMs);
      if (resolution === 'missing') {
        state.missingCandleWindows += 1;
      } else {
        for (let b = 0; b < bars.length; b += 1) {
          const barSlot = bars[b];
          state.barsChecked += 1;
          for (let phase = 0; phase < 4; phase += 1) {
            const prevMarks = new Map(state.marks);
            for (const [coin, bar] of barSlot.byCoin) {
              const pts = expandBarSubPoints(bar);
              state.marks.set(coin, pts[phase].price);
              const pos = state.positions.get(coin);
              if (pos) pos.lastMark = pts[phase].price;
            }
            const subAtMs = barSlot.openMs + Math.floor(((barSlot.closeMs - barSlot.openMs) * phase) / 4);
            if (subAtMs > prevEventMs && subAtMs < ev.atMs) {
              checkRiskAtPoint(subAtMs, prevMarks, phase > 0, barSlot.openMs);
            }
          }
        }
      }
    }

    prevEventMs = ev.atMs;
    settleExpiredRescues(ev.atMs);

    if (ev.kind === 'move') {
      state.cash = add(state.cash, ev.data.worth);
      continue;
    }

    if (ev.kind === 'funding') {
      const f = ev.data;
      if (strategy.kind === 'baseline') {
        state.cash = add(state.cash, f.amount);
      } else {
        state.cash = add(state.cash, resolveFundingCash(state.positions, f));
      }
      continue;
    }

    // Fill event
    const f = ev.data;
    const prevMarks = new Map(state.marks);
    state.marks.set(f.coin, f.price);
    const feeUsdc = f.feeCoin === 'USDC' ? f.fee : ZERO;
    const signedDelta = f.side === 'buy' ? f.size : -f.size;
    const baselineAfter = add(f.before, signedDelta);

    if (strategy.kind === 'baseline') {
      // Exact baseline accounting matching strategy entry-averaging, clipped-open inference, and flip resets
      let pos = state.positions.get(f.coin);
      const feeUsdcBase = feeUsdc;
      if (f.before === ZERO && baselineAfter !== ZERO) {
        state.cash = add(state.cash, sub(f.made ?? ZERO, feeUsdcBase));
        state.positions.set(f.coin, {
          size: baselineAfter,
          entry: f.price,
          origSize: baselineAfter,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          trims: 0,
          stopPrice: null,
          rescuedUntilMs: null,
        });
        if (f.liquidates) state.liquidations += 1;
        continue;
      }
      if (!pos) {
        const estEntry = inferClippedEntry(f);
        pos = {
          size: f.before,
          entry: estEntry,
          origSize: f.before,
          scale: ONE,
          lastMark: f.price,
          stoppedOut: false,
          trims: 0,
          stopPrice: null,
          rescuedUntilMs: null,
        };
        state.positions.set(f.coin, pos);
      }
      pos.lastMark = f.price;
      const sameDirBase = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');
      if (sameDirBase) {
        const oldAbs = abs(pos.size);
        const newAbs = add(oldAbs, f.size);
        if (newAbs > ZERO) {
          pos.entry = div(add(mul(oldAbs, pos.entry, 'half-up'), mul(f.size, f.price, 'half-up')), newAbs, 'half-up');
        }
        pos.size = baselineAfter;
        pos.origSize = baselineAfter;
        state.cash = sub(state.cash, feeUsdcBase);
      } else {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const flipBase = sub(f.size, closedBase);
        const long = pos.size > ZERO;
        const pnl =
          f.made !== null
            ? f.made
            : long
              ? mul(closedBase, sub(f.price, pos.entry), 'floor')
              : mul(closedBase, sub(pos.entry, f.price), 'floor');
        state.cash = add(state.cash, sub(pnl, feeUsdcBase));
        if (flipBase > ZERO && baselineAfter !== ZERO) {
          pos.entry = f.price;
        }
        pos.size = baselineAfter;
        pos.origSize = baselineAfter;
      }
      if (f.liquidates) state.liquidations += 1;
      continue;
    }

    // Simulated strategy fill processing
    let pos = state.positions.get(f.coin);

    // Check if an existing rescued position should close before a brand-new baseline trade opens on the same coin
    if (pos && pos.rescuedUntilMs !== null && f.before === ZERO) {
      executeSimClose(state, f.coin, abs(pos.size), f.price, feeBps, cautious ? cautiousSlippageBps(f.coin) : 0);
      pos.rescuedUntilMs = null;
      pos.stoppedOut = false;
      pos.origSize = ZERO;
    }

    // Brand-new trade opening (baseline was flat)
    if (f.before === ZERO && baselineAfter !== ZERO) {
      const eqNow = markEquity(state.cash, state.positions, state.marks);
      const canOpen = state.triggers === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
      const openSize = canOpen ? baselineAfter : ZERO;
      let stopPrice = null;
      if (canOpen && strategy.kind === 'entry_stop') {
        const long = openSize > ZERO;
        let stopDist = strategy.stopDist;
        if (strategy.useShield) {
          const ntl = mul(abs(openSize), f.price, 'ceil');
          stopDist = shieldStopAway(strategy.stopDist, { value: ntl, equity: eqNow });
        }
        stopPrice = long ? mul(f.price, sub(ONE, stopDist), 'ceil') : mul(f.price, add(ONE, stopDist), 'floor');
      }
      if (canOpen) {
        state.cash = add(state.cash, sub(f.made ?? ZERO, feeUsdc));
      }
      state.positions.set(f.coin, {
        size: openSize,
        entry: f.price,
        origSize: baselineAfter,
        scale: canOpen ? ONE : ZERO,
        lastMark: f.price,
        stoppedOut: !canOpen,
        trims: 0,
        stopPrice,
        rescuedUntilMs: null,
      });
      state.actedThisEpisode.delete(f.coin);
      continue;
    }

    // Position existed before history began (clipped open)
    if (!pos) {
      const estEntry = inferClippedEntry(f);
      pos = {
        size: f.before,
        entry: estEntry,
        origSize: f.before,
        scale: ONE,
        lastMark: f.price,
        stoppedOut: false,
        trims: 0,
        stopPrice: null,
        rescuedUntilMs: null,
      };
      state.positions.set(f.coin, pos);
    }

    pos.lastMark = f.price;
    const sameDir = f.before !== ZERO && f.before > ZERO === (f.side === 'buy');

    const untouchedCoin = !pos.stoppedOut && pos.scale === ONE && pos.trims === 0 && pos.rescuedUntilMs === null;

    if (sameDir) {
      pos.origSize = baselineAfter;
      if (!pos.stoppedOut && pos.size !== ZERO && pos.scale > ZERO) {
        const addAbs = untouchedCoin ? f.size : mul(f.size, pos.scale, 'floor');
        const oldAbs = abs(pos.size);
        const newAbs = add(oldAbs, addAbs);
        if (newAbs > ZERO) {
          pos.entry = div(add(mul(oldAbs, pos.entry, 'half-up'), mul(addAbs, f.price, 'half-up')), newAbs, 'half-up');
        }
        pos.size = untouchedCoin ? baselineAfter : pos.size > ZERO ? newAbs : -newAbs;
        state.cash = sub(state.cash, mul(feeUsdc, pos.scale, 'ceil'));
      }
      checkRiskAtPoint(f.atMs, prevMarks, true);
      continue;
    }

    // Reducing, closing, flipping, or baseline LIQUIDATION!
    if (f.liquidates) {
      const ep = state.actedThisEpisode.get(f.coin);
      if (pos.size === ZERO || pos.stoppedOut) {
        // Already exited cleanly before liquidation (e.g. Plain Stop or emergency close) -> TRUE RESCUE!
        if (ep?.triggered && !ep.rescued) {
          state.trueLiqRescues += 1;
          ep.rescued = true;
        }
        pos.origSize = baselineAfter;
        continue;
      }

      // If strategy NEVER intervened on this account yet, mirror baseline's exact liquidation fill!
      if (state.triggers === 0) {
        const heldBase = abs(f.before);
        const closedBase = min(heldBase, f.size);
        const long = pos.size > ZERO;
        const pnl =
          f.made !== null
            ? f.made
            : long
              ? mul(closedBase, sub(f.price, pos.entry), 'floor')
              : mul(closedBase, sub(pos.entry, f.price), 'floor');
        state.cash = add(state.cash, sub(pnl, feeUsdc));
        pos.size = baselineAfter;
        pos.origSize = baselineAfter;
        state.liquidations += 1;
        continue;
      }

      // Check whether our simulated (possibly Guardian-trimmed) position is ALSO liquidated at f.price, or SURVIVES!
      const openNow = openList(state.positions, state.marks);
      const eqNow = markEquity(state.cash, state.positions, state.marks);
      const pmNow = portfolioMarginState(openNow, eqNow, marketMap);

      if (eqNow <= pmNow.totalMM) {
        // Simulated account is liquidated too!
        if (cautious) {
          liquidatePortfolio(state, state.marks, marketMap, true, feeBps);
        } else {
          // Generous: if we didn't trigger yet, same liquidation as baseline
          executeSimClose(state, f.coin, abs(pos.size), f.price, feeBps, 0);
          state.cash = max(ZERO, state.cash);
          pos.stoppedOut = true;
          state.liquidations += 1;
        }
        pos.origSize = baselineAfter;
      } else {
        // SURVIVED BASELINE LIQUIDATION!! Keep the reduced position alive on real candles up to 24h (or next trade)!
        if (ep?.triggered && !ep.rescued) {
          state.trueLiqRescues += 1;
          ep.rescued = true;
        }
        pos.origSize = baselineAfter;
        pos.rescuedUntilMs = nextOpenByFillIndex.get(idx) ?? f.atMs + RESCUE_HORIZON_MS;
      }
      continue;
    }

    // Normal close / partial reduction / flip
    const baselineHeldBefore = abs(f.before);
    const closedBaseline = min(baselineHeldBefore, f.size);
    const flipBaseline = sub(f.size, closedBaseline);
    const closeFeeShare = f.size > ZERO ? div(mul(feeUsdc, closedBaseline, 'half-up'), f.size, 'half-up') : feeUsdc;
    const flipFeeShare = sub(feeUsdc, closeFeeShare);

    if (pos.size !== ZERO && !pos.stoppedOut && baselineHeldBefore > ZERO) {
      const closeFrac = closedBaseline >= baselineHeldBefore ? ONE : div(closedBaseline, baselineHeldBefore, 'half-up');
      const simCloseAbs = closeFrac >= ONE ? abs(pos.size) : mul(abs(pos.size), closeFrac, 'half-up');
      const simFee = mul(closeFeeShare, pos.scale, 'ceil');
      const long = pos.size > ZERO;
      const pnl =
        untouchedCoin && f.made !== null
          ? f.made
          : long
            ? mul(simCloseAbs, sub(f.price, pos.entry), 'floor')
            : mul(simCloseAbs, sub(pos.entry, f.price), 'floor');
      state.cash = add(state.cash, sub(pnl, simFee));
      const remAbs = sub(abs(pos.size), simCloseAbs);
      pos.size = untouchedCoin && flipBaseline === ZERO ? baselineAfter : remAbs <= ZERO ? ZERO : long ? remAbs : -remAbs;
    }

    // If baseline closed completely flat, classify any earlier trigger on this trade that never hit liquidation as near-miss
    if (baselineAfter === ZERO) {
      const ep = state.actedThisEpisode.get(f.coin);
      if (ep?.triggered && !ep.rescued) {
        state.nearMissTriggers += 1;
      }
      state.actedThisEpisode.delete(f.coin);
      pos.origSize = ZERO;
      pos.size = ZERO;
      pos.scale = ONE;
      pos.stoppedOut = false;
      pos.trims = 0;
      pos.stopPrice = null;
      pos.rescuedUntilMs = null;
    } else if (flipBaseline > ZERO) {
      const ep = state.actedThisEpisode.get(f.coin);
      if (ep?.triggered && !ep.rescued) {
        state.nearMissTriggers += 1;
      }
      state.actedThisEpisode.delete(f.coin);
      const eqNow = markEquity(state.cash, state.positions, state.marks);
      const canOpen = state.triggers === 0 ? true : eqNow >= MIN_EQUITY_FOR_TRADE;
      const openSize = canOpen ? baselineAfter : ZERO;
      if (canOpen) {
        state.cash = sub(state.cash, flipFeeShare);
      }
      let stopPrice = null;
      if (canOpen && strategy.kind === 'entry_stop') {
        const long = openSize > ZERO;
        const stopDist = strategy.useShield
          ? shieldStopAway(strategy.stopDist, { value: mul(abs(openSize), f.price, 'ceil'), equity: eqNow })
          : strategy.stopDist;
        stopPrice = long ? mul(f.price, sub(ONE, stopDist), 'ceil') : mul(f.price, add(ONE, stopDist), 'floor');
      }
      state.positions.set(f.coin, {
        size: openSize,
        entry: f.price,
        origSize: baselineAfter,
        scale: canOpen ? ONE : ZERO,
        lastMark: f.price,
        stoppedOut: !canOpen,
        trims: 0,
        stopPrice,
        rescuedUntilMs: null,
      });
    } else {
      pos.origSize = baselineAfter;
    }
  }

  // Walk remaining rescued positions to the end of their 24h rescue horizon on real candles!
  if (strategy.kind !== 'baseline') {
    const rescuedCoins = [...state.positions.entries()]
      .filter(([, p]) => p.size !== ZERO && p.rescuedUntilMs !== null)
      .map(([c, p]) => ({ coin: c, until: p.rescuedUntilMs }));
    if (rescuedCoins.length > 0) {
      const maxUntil = Math.max(...rescuedCoins.map((r) => r.until));
      const { resolution, bars } = collectWindowBars(
        candlesByCoin,
        rescuedCoins.map((r) => r.coin),
        prevEventMs,
        maxUntil,
      );
      if (resolution !== 'missing') {
        for (let b = 0; b < bars.length; b += 1) {
          const barSlot = bars[b];
          for (let phase = 0; phase < 4; phase += 1) {
            const prevMarks = new Map(state.marks);
            for (const [coin, bar] of barSlot.byCoin) {
              const pts = expandBarSubPoints(bar);
              state.marks.set(coin, pts[phase].price);
              const pos = state.positions.get(coin);
              if (pos) pos.lastMark = pts[phase].price;
            }
            const subAtMs = barSlot.openMs + Math.floor(((barSlot.closeMs - barSlot.openMs) * phase) / 4);
            if (subAtMs > prevEventMs && subAtMs <= maxUntil) {
              checkRiskAtPoint(subAtMs, prevMarks, phase > 0, barSlot.openMs);
            }
          }
        }
      }
      settleExpiredRescues(maxUntil + 1);
    }
  }

  applyFinalMarks(account, state.marks, state.positions);
  const finalEquity = markEquity(state.cash, state.positions, state.marks);
  return {
    finalEquity,
    cash: state.cash,
    triggers: state.triggers,
    trueLiqRescues: state.trueLiqRescues,
    nearMissTriggers: state.nearMissTriggers,
    gapThroughFailures: state.gapThroughFailures,
    liquidations: state.liquidations,
    barsChecked: state.barsChecked,
    missingCandleWindows: state.missingCandleWindows,
  };
}

/** Execute a Guardian best-cut trim (or 2nd staged trim / emergency close if already trimmed maxTrims times). */
function applyGuardianTrim(state, open, eq, marks, marketMap, strategy, feeBps, cautious) {
  const maxTrims = strategy.maxTrims ?? 2;
  const cutDivisor = strategy.cutDivisor ?? null;
  const cutFrac = strategy.cutFraction ?? div(ONE, parseDec('3'), 'half-up');
  const best = pickBestCut(open, eq, marketMap, {
    cutFraction: cutFrac,
    takerFeeBps: feeBps,
    slippageBps: cautious ? 25 : 0,
  });
  if (!best) return false;

  const pos = state.positions.get(best.coin);
  if (!pos || pos.size === ZERO) return false;

  // Compute exact rational cut size when cutDivisor is integer (e.g. exact 1/3 or 1/2 with zero rounding dust)
  const exactCutSize = cutDivisor ? div(abs(pos.size), parseDec(String(cutDivisor)), 'ceil') : best.cutSize;
  // If this position already used all staged trims and is STILL inside trigger distance, close the remainder cleanly
  const closeQty = pos.trims >= maxTrims ? abs(pos.size) : min(abs(pos.size), exactCutSize);
  const execPrice = marks.get(best.coin) ?? pos.lastMark;
  executeSimClose(state, best.coin, closeQty, execPrice, feeBps, cautious ? cautiousSlippageBps(best.coin) : 0);
  pos.trims += 1;
  if (pos.size === ZERO) pos.stoppedOut = true;
  state.triggers += 1;
  const existingEp = state.actedThisEpisode.get(best.coin);
  state.actedThisEpisode.set(best.coin, { triggered: true, rescued: existingEp?.rescued ?? false });
  return true;
}

/** Pre-registered Guardian & Plain Stop candidate grid (selected on 300 train, judged on 700 unseen test). */
export const GUARDIAN_GRID = Object.freeze([
  {
    id: 'guardian_2pct_third',
    kind: 'guardian',
    triggerDist: parseDec('0.02'),
    cutDivisor: 3,
    cutFraction: parseDec('0.333333333333333333'),
    maxTrims: 2,
  },
  {
    id: 'guardian_3pct_third',
    kind: 'guardian',
    triggerDist: parseDec('0.03'),
    cutDivisor: 3,
    cutFraction: parseDec('0.333333333333333333'),
    maxTrims: 2,
  },
  { id: 'guardian_3pct_half', kind: 'guardian', triggerDist: parseDec('0.03'), cutDivisor: 2, cutFraction: parseDec('0.5'), maxTrims: 2 },
  {
    id: 'guardian_5pct_third',
    kind: 'guardian',
    triggerDist: parseDec('0.05'),
    cutDivisor: 3,
    cutFraction: parseDec('0.333333333333333333'),
    maxTrims: 2,
  },
  { id: 'guardian_5pct_half', kind: 'guardian', triggerDist: parseDec('0.05'), cutDivisor: 2, cutFraction: parseDec('0.5'), maxTrims: 2 },
]);

export const PLAIN_STOP_GRID = Object.freeze([
  { id: 'pre_liq_stop_2pct', kind: 'pre_liq_stop', triggerDist: parseDec('0.02') },
  { id: 'pre_liq_stop_3pct', kind: 'pre_liq_stop', triggerDist: parseDec('0.03') },
  { id: 'pre_liq_stop_5pct', kind: 'pre_liq_stop', triggerDist: parseDec('0.05') },
  { id: 'entry_stop_3pct', kind: 'entry_stop', stopDist: parseDec('0.03'), useShield: false },
  { id: 'entry_stop_5pct', kind: 'entry_stop', stopDist: parseDec('0.05'), useShield: false },
  { id: 'entry_stop_8pct', kind: 'entry_stop', stopDist: parseDec('0.08'), useShield: false },
  { id: 'entry_stop_shield', kind: 'entry_stop', stopDist: parseDec('0.03'), useShield: true },
]);

/**
 * Evaluate THE GUARDIAN and all Plain Stop benchmarks on a single reconstructed account.
 */
export function evaluateGuardianOnAccount(account) {
  const baseCautious = simulatePath(account, { kind: 'baseline' }, { cautious: true });
  const baseEq = baseCautious.finalEquity;
  const totalOrders = Math.max(1, account.totalOrders);

  const runVariant = (cfg) => {
    const c = simulatePath(account, cfg, { cautious: true });
    const g = simulatePath(account, cfg, { cautious: false });
    const cDelta = sub(c.finalEquity, baseEq);
    const gDelta = sub(g.finalEquity, baseEq);
    return {
      id: cfg.id,
      triggers: c.triggers,
      firesPerOrder: c.triggers / totalOrders,
      trueLiqRescues: c.trueLiqRescues,
      nearMissTriggers: c.nearMissTriggers,
      gapThroughFailures: c.gapThroughFailures,
      baselineLiquidations: baseCautious.liquidations,
      simLiquidationsCautious: c.liquidations,
      simLiquidationsGenerous: g.liquidations,
      cautiousDelta: formatDec(cDelta),
      generousDelta: formatDec(gDelta),
      cautiousDeltaBig: cDelta,
      generousDeltaBig: gDelta,
      helpedCautious: cDelta > ZERO,
      hurtCautious: cDelta < ZERO,
      helpedGenerous: gDelta > ZERO,
      hurtGenerous: gDelta < ZERO,
      barsChecked: c.barsChecked,
      missingCandleWindows: c.missingCandleWindows,
    };
  };

  const guardians = {};
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const cfg = GUARDIAN_GRID[i];
    guardians[cfg.id] = runVariant(cfg);
  }
  const plainStops = {};
  for (let i = 0; i < PLAIN_STOP_GRID.length; i += 1) {
    const cfg = PLAIN_STOP_GRID[i];
    plainStops[cfg.id] = runVariant(cfg);
  }

  return {
    baselineFinalEquity: formatDec(baseEq),
    baselineLiquidations: baseCautious.liquidations,
    totalOrders: account.totalOrders,
    guardians,
    plainStops,
  };
}
