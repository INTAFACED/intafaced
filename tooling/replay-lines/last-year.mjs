/**
 * YOUR LAST YEAR generator (Extra Question #2 in `replay.md`) AND empirical audit of the
 * `your-last-year.html` page assumption requested by SYSTEM:
 *
 * Part A (Brief #2 — non-overlapping 3-part avoidable split):
 *   1. Fees (exact USDC trading fees paid)
 *   2. Forced closes (price loss on `liquidates === true` fills, excluding fees in bucket 1)
 *   3. Trades right after a loss (price loss on non-liquidated trades opened <= 30m after a
 *      losing close, excluding fees and liquidations)
 *
 * Part B (`your-last-year.html` 2-part avoidable definition & "usual loss-exit point" audit):
 *   Measures directly on every real account:
 *     1. Does a trader have a "usual point where they get out of a loss" at all?
 *        - Strict `usual-stop.ts` rule: >= 8 of last 16 losing trades within ±25% of their median % loss.
 *        - Cluster rule: >= 8 losing trades in the year AND p75/p25 <= 2.2 (or >= 60% within ±35% of median).
 *        - Body-cluster ("One Night" / Trader B & C) rule: >= 8 losing trades AND the smallest 75%
 *          of losses cluster tightly (body p75/p25 <= 2.0), separating normal stops from rare blowups.
 *     2. How steady is it? (p25, p50, p75, p90, p75/p25 ratio, first-half vs. second-half median stability).
 *     3. How much of the year's total loss lies past that usual point (`past`), AND how many winning
 *        trades dipped past that same point before recovering (crucial whipsaw honesty check!)?
 *     4. `extra`: extra taker fee on orders where price actually came back within 1 minute on real
 *        1m candles (exact on 1m-covered orders, honestly noting Hyperliquid's ~3.4d 1m candle limit!).
 *     5. Which real accounts qualify for an honest `your-last-year.html` sentence, and which bucket
 *        every other account falls into so the page knows what to say to them!
 *
 * Output NEVER includes wallet addresses, hashes, or identifying timestamps.
 */
import { add, div, formatDec, formatUsd, max, mul, mulBps, parseDec, sub, ZERO } from './money.mjs';
import { collectWindowBars } from './reconstruct.mjs';

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const RIGHT_AFTER_MIN = 30;

/**
 * Exact equivalent of `before()` in `apps/customer/src/next/live/reading/habits.ts`:
 * for each closed trade, find the trade that closed most recently before this one opened.
 */
export function precedingTradeMap(facts) {
  const byClose = [...facts].sort((a, b) => a.to - b.to || a.from - b.from);
  const byOpen = [...byClose.entries()].sort(([, a], [, b]) => a.from - b.from);
  const last = new Map();
  let at = 0;
  for (let i = 0; i < byOpen.length; i += 1) {
    const [place, one] = byOpen[i];
    while (at < byClose.length && byClose[at].to <= one.from) at += 1;
    const prev = byClose[Math.min(at, place) - 1];
    if (prev) last.set(one, prev);
  }
  return last;
}

/** Format span length honestly in plain English (never say "last year" if fills only cover 19 days). */
function describeSpan(spanDays, truncated) {
  if (spanDays >= 330) return 'Over the last year';
  if (spanDays >= 60) {
    const months = Math.max(2, Math.round(spanDays / 30));
    return truncated ? `Over the last ${months} months on record` : `Over the last ${months} months`;
  }
  const days = Math.max(1, Math.round(spanDays));
  return truncated ? `Over the last ${days} days on record` : `Over the last ${days} days`;
}

function pctQuantile(sortedNums, q) {
  if (sortedNums.length === 0) return 0;
  const pos = (sortedNums.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sortedNums[lo] : sortedNums[lo] + (sortedNums[hi] - sortedNums[lo]) * (pos - lo);
}

/** Binary search first 1m bar with openMs >= targetMs. */
function findFirst1mBar(bars, targetMs) {
  let lo = 0;
  let hi = bars.length - 1;
  let ans = bars.length;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].openMs >= targetMs) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans;
}

/**
 * Audit the `your-last-year.html` core assumptions on one account:
 *   - Does a steady "usual point where they get out of a loss" exist?
 *   - How steady is it across trades & across halves of the year?
 *   - How much of the year's total loss lies past it (and how many winners dipped past it)?
 *   - What share of taker orders had price come back within 1 minute on real 1m candles (`extra`)?
 */
export function auditUsualExitAndMinuteReturn(account, yearFacts, yearFills) {
  const { candlesByCoin, medianTakerBps, medianMakerBps } = account;

  // Compute adverse exit % on every closed losing trade (from entryPrice to exitPrice on the losing side)
  const losingTrades = [];
  let totalLosingTradeLoss = ZERO;
  for (let i = 0; i < yearFacts.length; i += 1) {
    const t = yearFacts[i];
    if (t.closed >= ZERO || t.entryPrice <= ZERO) continue;
    const advMove = t.side === 'long' ? sub(t.entryPrice, t.exitPrice) : sub(t.exitPrice, t.entryPrice);
    if (advMove <= ZERO) continue;
    const lossPctBig = div(advMove, t.entryPrice, 'half-up');
    const lossPctNum = Number(lossPctBig) / 1e18;
    const lossUsdAbs = -t.closed;
    totalLosingTradeLoss = add(totalLosingTradeLoss, lossUsdAbs);
    losingTrades.push({ trade: t, lossPctBig, lossPctNum, lossUsdAbs });
  }

  const losingCount = losingTrades.length;
  const sortedPcts = losingTrades.map((x) => x.lossPctNum).sort((a, b) => a - b);
  const p25 = pctQuantile(sortedPcts, 0.25);
  const p50 = pctQuantile(sortedPcts, 0.5);
  const p75 = pctQuantile(sortedPcts, 0.75);
  const p90 = pctQuantile(sortedPcts, 0.9);
  const p75ToP25 = p25 > 1e-6 ? p75 / p25 : Infinity;
  const iqrToMedian = p50 > 1e-6 ? (p75 - p25) / p50 : Infinity;

  // 1. Strict `usual-stop.ts` steadiness check: take the last 16 losing trades, check if >= 8 of them (or the last 8)
  // lie within ±25% of their median!
  const last8 = losingTrades
    .slice(-8)
    .map((x) => x.lossPctNum)
    .sort((a, b) => a - b);
  let strictUsualExists = false;
  if (last8.length === 8) {
    const m8 = (last8[3] + last8[4]) / 2;
    strictUsualExists = m8 > 0 && last8.every((v) => Math.abs(v - m8) <= m8 * 0.25);
  }

  // 2. Full-distribution cluster check: >= 8 losses AND (p75/p25 <= 2.2 OR >= 60% within ±35% of median)
  const within35Count = p50 > 0 ? sortedPcts.filter((v) => Math.abs(v - p50) <= p50 * 0.35).length : 0;
  const within35Share = losingCount > 0 ? within35Count / losingCount : 0;
  const clusterUsualExists = losingCount >= 8 && (p75ToP25 <= 2.2 || within35Share >= 0.6);

  // 3. Body-cluster ("One Night" / Trader B & C) check: smallest 75% of losing trades form a steady body
  // while the tail 25% may contain rare blowups!
  const bodySlice = sortedPcts.slice(0, Math.max(1, Math.floor(sortedPcts.length * 0.75)));
  const bodyP25 = pctQuantile(bodySlice, 0.25);
  const bodyP50 = pctQuantile(bodySlice, 0.5);
  const bodyP75 = pctQuantile(bodySlice, 0.75);
  const bodyP75ToP25 = bodyP25 > 1e-6 ? bodyP75 / bodyP25 : Infinity;
  const bodyClusterUsualExists = losingCount >= 8 && bodyP75ToP25 <= 2.0 && bodyP50 > 0;

  // 4. Temporal steadiness: compare first half of losing trades vs. second half of losing trades
  let halfToHalfRatio = null;
  let steadyAcrossHalves = false;
  if (losingCount >= 8) {
    const mid = Math.floor(losingCount / 2);
    const h1 = losingTrades
      .slice(0, mid)
      .map((x) => x.lossPctNum)
      .sort((a, b) => a - b);
    const h2 = losingTrades
      .slice(mid)
      .map((x) => x.lossPctNum)
      .sort((a, b) => a - b);
    const m1 = pctQuantile(h1, 0.5);
    const m2 = pctQuantile(h2, 0.5);
    if (m1 > 1e-6 && m2 > 1e-6) {
      halfToHalfRatio = Math.max(m1, m2) / Math.min(m1, m2);
      steadyAcrossHalves = halfToHalfRatio <= 1.5;
    }
  }

  // Reference usual exit point: use body median when bodyCluster holds, else overall median
  const usualExitPct = bodyClusterUsualExists ? bodyP50 : p50;
  const usualExitBig = usualExitPct > 0 ? parseDec(usualExitPct.toFixed(6)) : ZERO;
  // "Clearly past" threshold: 1.5× usual exit (distinguishes genuine holding-past-stop from normal exit jitter)
  const pastThresholdBig = mul(usualExitBig, parseDec('1.5'), 'ceil');

  let lossPastUsual1x = ZERO;
  let lossPastUsual15x = ZERO;
  let tradesPastUsual15x = 0;
  let liqTradesPastUsual15x = 0;

  if (losingCount >= 8 && usualExitBig > ZERO) {
    for (let i = 0; i < losingTrades.length; i += 1) {
      const item = losingTrades[i];
      if (item.lossPctBig > usualExitBig) {
        // Exact excess dollar loss past usual exit: actualLoss * (lossPct - usualPct) / lossPct
        const excessRatio = div(sub(item.lossPctBig, usualExitBig), item.lossPctBig, 'floor');
        lossPastUsual1x = add(lossPastUsual1x, mul(item.lossUsdAbs, excessRatio, 'floor'));
      }
      if (item.lossPctBig > pastThresholdBig) {
        tradesPastUsual15x += 1;
        if (item.trade.ended === 'liquidation') liqTradesPastUsual15x += 1;
        // Count the dollar loss past `usualExitBig` on trades that clearly ran past 1.5× usual
        const excessRatio = div(sub(item.lossPctBig, usualExitBig), item.lossPctBig, 'floor');
        lossPastUsual15x = add(lossPastUsual15x, mul(item.lossUsdAbs, excessRatio, 'floor'));
      }
    }
  }

  const shareOfLossPast1x = totalLosingTradeLoss > ZERO ? Number(div(lossPastUsual1x, totalLosingTradeLoss, 'half-up')) / 1e18 : 0;
  const shareOfLossPast15x = totalLosingTradeLoss > ZERO ? Number(div(lossPastUsual15x, totalLosingTradeLoss, 'half-up')) / 1e18 : 0;

  // CRITICAL WHIPSAW HONESTY CHECK: how many WINNING trades dipped past `usualExitBig` before recovering to win?
  let winnersCheckedWithCandles = 0;
  let winnersDippedPastUsual = 0;
  let winnersDippedProfitUsd = ZERO;
  if (losingCount >= 8 && usualExitBig > ZERO) {
    for (let i = 0; i < yearFacts.length; i += 1) {
      const t = yearFacts[i];
      if (t.closed <= ZERO || t.entryPrice <= ZERO) continue;
      const { resolution, bars } = collectWindowBars(candlesByCoin, [t.coin], t.from, t.to);
      if (resolution === 'missing' || bars.length === 0) continue;
      winnersCheckedWithCandles += 1;
      const long = t.side === 'long';
      let maxAdv = ZERO;
      for (let b = 0; b < bars.length; b += 1) {
        const bar = bars[b].byCoin.get(t.coin);
        if (!bar) continue;
        const advPx = long ? bar.low : bar.high;
        const adv = long ? div(sub(t.entryPrice, advPx), t.entryPrice, 'ceil') : div(sub(advPx, t.entryPrice), t.entryPrice, 'ceil');
        if (adv > maxAdv) maxAdv = adv;
      }
      if (maxAdv >= usualExitBig) {
        winnersDippedPastUsual += 1;
        winnersDippedProfitUsd = add(winnersDippedProfitUsd, t.closed);
      }
    }
  }

  // `extra`: extra fee on taker orders where price ACTUALLY returned within 1 minute on real 1m candles!
  const spreadBps = Math.max(0, medianTakerBps - medianMakerBps);
  let takerOrdersTotal = 0;
  let takerOrdersWith1m = 0;
  let takerReturned1mTouch = 0; // next 1m bar touched fill price (generous: low <= px for buy, high >= px for sell)
  let takerReturned1mStrict = 0; // next 1m bar strictly crossed fill price (cautious: guarantees queue fill!)
  let extraFee1mTouch = ZERO;
  let extraFee1mStrict = ZERO;
  let totalTakerFee = ZERO;
  let totalTakerExtraUpperBound = ZERO;

  const seenTakerOrder = new Set();
  for (let i = 0; i < yearFills.length; i += 1) {
    const f = yearFills[i];
    if (!f.taker || f.feeCoin !== 'USDC' || f.price <= ZERO || f.size <= ZERO) continue;
    const oKey = `${f.coin}:${f.orderId}`;
    const isNewOrder = !seenTakerOrder.has(oKey);
    if (isNewOrder) {
      seenTakerOrder.add(oKey);
      takerOrdersTotal += 1;
    }
    const ntl = mul(f.size, f.price, 'ceil');
    const extraEst = spreadBps > 0 ? mulBps(ntl, spreadBps, 'floor') : ZERO;
    // Clamp extra never above 2/3 of actual fee (matching `traders.ts` invariant: 4.5bp -> 1.5bp = 2/3)
    const maxExtra = div(mul(f.fee, parseDec('2'), 'floor'), parseDec('3'), 'floor');
    const cappedExtra = extraEst > maxExtra ? maxExtra : extraEst;
    totalTakerFee = add(totalTakerFee, f.fee);
    totalTakerExtraUpperBound = add(totalTakerExtraUpperBound, cappedExtra);

    const bars1m = candlesByCoin?.get(f.coin)?.get('1m');
    if (!bars1m || bars1m.length === 0) continue;
    const nextMinStart = Math.floor(f.atMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
    const idx = findFirst1mBar(bars1m, nextMinStart);
    if (idx >= bars1m.length) continue;
    const nextBar = bars1m[idx];
    if (nextBar.openMs > nextMinStart + MINUTE_MS) continue; // gap > 1m

    if (isNewOrder) takerOrdersWith1m += 1;
    const touched = f.side === 'buy' ? nextBar.low <= f.price : nextBar.high >= f.price;
    const crossed = f.side === 'buy' ? nextBar.low < f.price : nextBar.high > f.price;
    if (touched) {
      if (isNewOrder) takerReturned1mTouch += 1;
      extraFee1mTouch = add(extraFee1mTouch, cappedExtra);
    }
    if (crossed) {
      if (isNewOrder) takerReturned1mStrict += 1;
      extraFee1mStrict = add(extraFee1mStrict, cappedExtra);
    }
  }

  // Classify which page experience this account actually qualifies for honestly:
  const hasSteadyUsualPoint = (strictUsualExists || bodyClusterUsualExists || clusterUsualExists) && steadyAcrossHalves;
  const hasMeaningfulPastLoss = hasSteadyUsualPoint && tradesPastUsual15x >= 1 && shareOfLossPast15x >= 0.15;
  const totalFeesPaid = yearFills.reduce((acc, f) => (f.feeCoin === 'USDC' ? add(acc, f.fee) : acc), ZERO);
  const liqCount = yearFills.filter((f) => f.liquidates).length;

  let pageBucket;
  if (yearFacts.length < 8 && liqCount === 0) {
    pageBucket = 'too_few_trades';
  } else if (hasMeaningfulPastLoss) {
    pageBucket = 'honest_usual_exit_story';
  } else if (liqCount > 0 && !hasSteadyUsualPoint) {
    pageBucket = 'blowup_no_usual_exit';
  } else if (totalTakerFee > ZERO && totalFeesPaid >= parseDec('25') && !hasSteadyUsualPoint) {
    pageBucket = 'fees_story_no_usual_exit';
  } else if (hasSteadyUsualPoint && !hasMeaningfulPastLoss) {
    pageBucket = 'disciplined_steady_no_tail';
  } else {
    pageBucket = 'erratic_no_usual_exit';
  }

  return {
    losingCount,
    p25LossPct: Number(p25.toFixed(5)),
    p50LossPct: Number(p50.toFixed(5)),
    p75LossPct: Number(p75.toFixed(5)),
    p90LossPct: Number(p90.toFixed(5)),
    p75ToP25: Number.isFinite(p75ToP25) ? Number(p75ToP25.toFixed(2)) : null,
    iqrToMedian: Number.isFinite(iqrToMedian) ? Number(iqrToMedian.toFixed(2)) : null,
    bodyP50LossPct: Number(bodyP50.toFixed(5)),
    bodyP75ToP25: Number.isFinite(bodyP75ToP25) ? Number(bodyP75ToP25.toFixed(2)) : null,
    within35Share: Number(within35Share.toFixed(3)),
    strictUsualExists,
    clusterUsualExists,
    bodyClusterUsualExists,
    halfToHalfRatio: halfToHalfRatio === null ? null : Number(halfToHalfRatio.toFixed(2)),
    steadyAcrossHalves,
    hasSteadyUsualPoint,
    totalLosingTradeLossUsd: formatDec(totalLosingTradeLoss),
    lossPastUsual1xUsd: formatDec(lossPastUsual1x),
    lossPastUsual15xUsd: formatDec(lossPastUsual15x),
    shareOfLossPast1x: Number(shareOfLossPast1x.toFixed(4)),
    shareOfLossPast15x: Number(shareOfLossPast15x.toFixed(4)),
    tradesPastUsual15x,
    liqTradesPastUsual15x,
    winnersCheckedWithCandles,
    winnersDippedPastUsual,
    winnersDippedShare: winnersCheckedWithCandles > 0 ? Number((winnersDippedPastUsual / winnersCheckedWithCandles).toFixed(3)) : null,
    winnersDippedProfitUsd: formatDec(winnersDippedProfitUsd),
    takerOrdersTotal,
    takerOrdersWith1m,
    takerReturned1mTouch,
    takerReturned1mStrict,
    returnRate1mTouch: takerOrdersWith1m > 0 ? Number((takerReturned1mTouch / takerOrdersWith1m).toFixed(3)) : null,
    returnRate1mStrict: takerOrdersWith1m > 0 ? Number((takerReturned1mStrict / takerOrdersWith1m).toFixed(3)) : null,
    extraFee1mTouchUsd: formatDec(extraFee1mTouch),
    extraFee1mStrictUsd: formatDec(extraFee1mStrict),
    totalTakerExtraUpperBoundUsd: formatDec(totalTakerExtraUpperBound),
    pageBucket,
  };
}

/**
 * Compute exact non-overlapping YOUR LAST YEAR breakdown, one honest sentence, AND the
 * `your-last-year.html` assumption audit for one account.
 */
export function computeYourLastYear(account, { nowMs = null } = {}) {
  const endMs = nowMs ?? account.lastEventMs ?? Date.now();
  const cutoffMs = endMs - YEAR_MS;

  const yearFills = account.fills.filter((f) => f.atMs >= cutoffMs);
  const yearFunding = account.funding.filter((r) => r.atMs >= cutoffMs);
  const yearFacts = account.facts.filter((t) => t.to >= cutoffMs);

  if (yearFills.length === 0) {
    return {
      eligible: false,
      sentence: 'No public perpetual trades in the last year.',
      spanDays: 0,
      truncated: account.fillsTruncated,
      netResult: '0',
      avoidableTotal: '0',
      fees: '0',
      forcedCloses: '0',
      afterLoss: '0',
      pageAudit: auditUsualExitAndMinuteReturn(account, [], []),
    };
  }

  const firstMs = yearFills[0].atMs;
  const spanDays = Math.max(1, (endMs - firstMs) / DAY_MS);

  // Total exact booked result over the window: closed PnL + funding - fees
  let totalClosedPnl = ZERO;
  let totalFees = ZERO;
  let totalFunding = ZERO;
  for (let i = 0; i < yearFills.length; i += 1) {
    const f = yearFills[i];
    if (f.made !== null) totalClosedPnl = add(totalClosedPnl, f.made);
    if (f.feeCoin === 'USDC') totalFees = add(totalFees, f.fee);
  }
  for (let i = 0; i < yearFunding.length; i += 1) {
    totalFunding = add(totalFunding, yearFunding[i].amount);
  }
  const netResult = sub(add(totalClosedPnl, totalFunding), totalFees);

  // Non-overlapping avoidable partition (brief #2):
  const feesCost = max(ZERO, totalFees);

  let forcedClosePriceLoss = ZERO;
  let forcedCloseCount = 0;
  for (let i = 0; i < yearFills.length; i += 1) {
    const f = yearFills[i];
    if (!f.liquidates) continue;
    forcedCloseCount += 1;
    if (f.made !== null && f.made < ZERO) {
      forcedClosePriceLoss = add(forcedClosePriceLoss, -f.made);
    }
  }

  const prevMap = precedingTradeMap(yearFacts);
  let afterLossRawPnl = ZERO;
  let afterLossCount = 0;
  for (let i = 0; i < yearFacts.length; i += 1) {
    const t = yearFacts[i];
    if (t.ended === 'liquidation') continue;
    const prev = prevMap.get(t);
    if (!prev || prev.result >= ZERO) continue;
    if (t.from - prev.to <= RIGHT_AFTER_MIN * MINUTE_MS) {
      afterLossCount += 1;
      afterLossRawPnl = add(afterLossRawPnl, t.closed);
    }
  }
  const afterLossCost = afterLossRawPnl < ZERO ? -afterLossRawPnl : ZERO;

  const avoidableTotal = add(add(feesCost, forcedClosePriceLoss), afterLossCost);
  const periodLabel = describeSpan(spanDays, account.fillsTruncated);
  const fmtParts = `${formatUsd(feesCost)} in fees, ${formatUsd(forcedClosePriceLoss)} in forced closes, and ${formatUsd(afterLossCost)} in trades right after a loss`;

  let sentence;
  if (netResult < ZERO) {
    const lostAbs = -netResult;
    if (avoidableTotal <= lostAbs) {
      sentence = `${periodLabel}, trading cost you ${formatUsd(lostAbs)}; ${formatUsd(avoidableTotal)} of that was avoidable (${fmtParts}).`;
    } else {
      sentence = `${periodLabel}, trading cost you ${formatUsd(lostAbs)} net, after ${formatUsd(avoidableTotal)} in avoidable drag (${fmtParts}).`;
    }
  } else {
    sentence = `${periodLabel}, you made ${formatUsd(netResult)} net, after ${formatUsd(avoidableTotal)} in avoidable drag (${fmtParts}).`;
  }

  const pageAudit = auditUsualExitAndMinuteReturn(account, yearFacts, yearFills);

  return {
    eligible: yearFacts.length >= 5 || forcedCloseCount > 0,
    sentence,
    spanDays: Math.round(spanDays),
    truncated: account.fillsTruncated,
    tradesCount: yearFacts.length,
    forcedCloseCount,
    afterLossCount,
    netResult: formatDec(netResult),
    avoidableTotal: formatDec(avoidableTotal),
    fees: formatDec(feesCost),
    forcedCloses: formatDec(forcedClosePriceLoss),
    afterLoss: formatDec(afterLossCost),
    netResultBig: netResult,
    avoidableTotalBig: avoidableTotal,
    feesBig: feesCost,
    forcedClosesBig: forcedClosePriceLoss,
    afterLossBig: afterLossCost,
    pageAudit,
  };
}
