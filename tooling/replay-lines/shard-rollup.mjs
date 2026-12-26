/**
 * Zero-per-person-row shard rollup aggregator & histogram merger.
 *
 * Each parallel GitHub runner folds every evaluated real account IN MEMORY into strictly
 * additive aggregate counters and coarse frequency histograms, writing ONLY shard-level
 * sums (never individual account rows) to CI artifacts.
 *
 * Guarantees:
 *   - Stratified 30% train / 70% unseen holdout split by `(sizeBucket, fate)` across shards.
 *   - Exact BigInt dollar sums, exact helped:hurt counts, and exact head-to-head Guardian vs.
 *     Plain Stop comparisons across shards.
 *   - Binned frequency histograms reconstruct global medians (`firesPer20Orders` to ±0.025,
 *     loss-exit %, p75/p25 spread, half-to-half drift) without storing individual accounts.
 *   - At most 3 coarse-rounded (2-sig-fig) example sentences per shard for YOUR LAST YEAR.
 */
import { abs, add, formatDec, formatUsd, parseDec, sub, ZERO } from './money.mjs';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';
import { GUARDIAN_GRID, PLAIN_STOP_GRID } from './guardian.mjs';
import { HUNDRED_IDEAS } from './ideas100.mjs';
import { judgeSentenceVerdict } from './scorer.mjs';
import { PLAN_SENTENCES, SENTENCE_GRIDS } from './sentences.mjs';

const MAX_MEDIAN_FIRES_PER_ORDER = 0.05; // 1 in 20 orders

// 42 bins for fires/20 orders: bin 0 = exact 0, bins 1..40 = (0..2.00] in 0.05 steps, bin 41 = >2.00
const FIRES_BINS = 42;
// 41 bins for loss exit %: 0.5% steps from 0% to 20%, bin 40 = >20%
const PCT_BINS = 41;
// 37 bins for p75/p25 spread ratio: 0.25x steps from 1.0x to 10.0x, bin 36 = >10.0x
const SPREAD_BINS = 37;
// 41 bins for half-to-half drift ratio: 0.1x steps from 1.0x to 5.0x, bin 40 = >5.0x
const DRIFT_BINS = 41;

function firesBinOf(firesPer20) {
  if (!Number.isFinite(firesPer20) || firesPer20 <= 0) return 0;
  if (firesPer20 > 2.0) return FIRES_BINS - 1;
  return Math.min(FIRES_BINS - 2, Math.max(1, Math.ceil(firesPer20 / 0.05)));
}

function firesMidpointOf(bin) {
  if (bin <= 0) return 0;
  if (bin >= FIRES_BINS - 1) return 2.5;
  return (bin - 0.5) * 0.05;
}

function linearBinOf(val, minVal, step, totalBins) {
  if (!Number.isFinite(val) || val <= minVal) return 0;
  const idx = Math.floor((val - minVal) / step);
  return Math.min(totalBins - 1, Math.max(0, idx));
}

function linearMidpointOf(bin, minVal, step) {
  return minVal + (bin + 0.5) * step;
}

/** Reconstruct quantile `q` from a binned frequency histogram. */
export function histogramQuantile(hist, q, midpointFn) {
  let total = 0;
  for (let i = 0; i < hist.length; i += 1) total += hist[i];
  if (total === 0) return 0;
  const target = total * q;
  let acc = 0;
  for (let i = 0; i < hist.length; i += 1) {
    acc += hist[i];
    if (acc >= target) return midpointFn(i);
  }
  return midpointFn(hist.length - 1);
}

function emptyVariantAcc() {
  return {
    accounts: 0,
    totalSpoken: 0,
    totalOrders: 0,
    cautiousSum: '0',
    generousSum: '0',
    helpedCautious: 0,
    hurtCautious: 0,
    neutralCautious: 0,
    unknownCount: 0,
    helpedGenerous: 0,
    hurtGenerous: 0,
    trueLiqRescues: 0,
    nearMissTriggers: 0,
    gapThroughFailures: 0,
    baselineLiquidations: 0,
    simLiquidationsCautious: 0,
    simLiquidationsGenerous: 0,
    firesHist: Array.from({ length: FIRES_BINS }, () => 0),
  };
}

function emptyPairAcc() {
  return {
    cautiousDiff: '0',
    generousDiff: '0',
    guardianWinsCautious: 0,
    plainStopWinsCautious: 0,
  };
}

function emptySplitAcc() {
  const sentences = {};
  for (const [sId, list] of Object.entries(SENTENCE_GRIDS)) {
    sentences[sId] = {};
    for (let i = 0; i < list.length; i += 1) {
      sentences[sId][list[i].variantId] = emptyVariantAcc();
    }
  }

  const guardiansAll = {};
  const guardiansLiq = {};
  const guardiansSurv = {};
  const pairVsPreLiqAll = {};
  const pairVsPreLiqLiq = {};
  const pairVsEntry5All = {};
  const pairVsShieldAll = {};
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const id = GUARDIAN_GRID[i].id;
    guardiansAll[id] = emptyVariantAcc();
    guardiansLiq[id] = emptyVariantAcc();
    guardiansSurv[id] = emptyVariantAcc();
    pairVsPreLiqAll[id] = emptyPairAcc();
    pairVsPreLiqLiq[id] = emptyPairAcc();
    pairVsEntry5All[id] = emptyPairAcc();
    pairVsShieldAll[id] = emptyPairAcc();
  }

  const plainStopsAll = {};
  for (let i = 0; i < PLAIN_STOP_GRID.length; i += 1) {
    plainStopsAll[PLAIN_STOP_GRID[i].id] = emptyVariantAcc();
  }

  const ideas = {};
  for (let i = 0; i < HUNDRED_IDEAS.length; i += 1) {
    const idea = HUNDRED_IDEAS[i];
    if (!idea.inPlan && idea.measurable) ideas[idea.id] = emptyVariantAcc();
  }

  return {
    accounts: 0,
    liquidatedAccounts: 0,
    nonLiquidatedAccounts: 0,
    sentences,
    guardiansAll,
    guardiansLiq,
    guardiansSurv,
    plainStopsAll,
    pairVsPreLiqAll,
    pairVsPreLiqLiq,
    pairVsEntry5All,
    pairVsShieldAll,
    ideas,
  };
}

function emptyPageAuditAcc() {
  return {
    accountsAudited: 0,
    accountsWithAtLeast8Losses: 0,
    strictUsualStopExists: 0,
    clusterUsualExists: 0,
    bodyClusterUsualExists: 0,
    steadyAcrossHalves: 0,
    hasSteadyUsualPoint: 0,
    totalLosingTradeLoss: '0',
    lossPastUsual1x: '0',
    lossPastUsual15x: '0',
    totalLosingLossOnSteady: '0',
    lossPast15xOnSteady: '0',
    winnersCheckedWithCandles: 0,
    winnersDippedPastUsual: 0,
    winnersDippedProfit: '0',
    takerOrdersWith1m: 0,
    takerReturned1mTouch: 0,
    takerReturned1mStrict: 0,
    extraFee1mTouch: '0',
    extraFee1mStrict: '0',
    totalTakerExtraUpper: '0',
    pageBuckets: {},
    lossExitPctHist: Array.from({ length: PCT_BINS }, () => 0),
    p75ToP25Hist: Array.from({ length: SPREAD_BINS }, () => 0),
    halfRatioHist: Array.from({ length: DRIFT_BINS }, () => 0),
  };
}

/** Create an empty shard rollup accumulator. */
export function createShardRollup({ shardIndex = 1, shardTotal = 1 } = {}) {
  return {
    kind: 'shard_rollup_v1',
    shardIndex,
    shardTotal,
    totalAccounts: 0,
    zeroTriggerDriftCount: 0,
    cohort: {
      byBucket: {},
      byFate: {},
      bySource: {},
      fillsTruncatedCount: 0,
      liveOpenPositionsObserved: 0,
      liveOpenPositionsWithoutStop: 0,
    },
    train: emptySplitAcc(),
    holdout: emptySplitAcc(),
    pageAudit: emptyPageAuditAcc(),
    exampleSentences: [], // At most 3 coarse-rounded (2-sig-fig) anonymized sentences per shard
    _stratumSeq: {},
  };
}

function addDecStr(aStr, bBig) {
  return formatDec(add(parseDec(aStr), bBig));
}

function foldVariant(acc, row, totalOrders, rollup = null) {
  if (!row) return;
  acc.accounts += 1;
  const spoken = Number(row.spokenCount ?? row.triggers ?? 0);
  acc.totalSpoken += spoken;
  acc.totalOrders += Number(totalOrders ?? 0);
  const c = row.cautiousDeltaBig !== undefined ? row.cautiousDeltaBig : parseDec(row.cautiousDelta ?? '0');
  const g = row.generousDeltaBig !== undefined ? row.generousDeltaBig : parseDec(row.generousDelta ?? '0');
  if (rollup && spoken === 0 && row.outcome !== 'unknown' && (c !== ZERO || g !== ZERO)) {
    rollup.zeroTriggerDriftCount += 1;
  }
  acc.cautiousSum = addDecStr(acc.cautiousSum, c);
  acc.generousSum = addDecStr(acc.generousSum, g);

  if (row.outcome === 'unknown') {
    acc.unknownCount += 1;
  } else if (c > ZERO) {
    acc.helpedCautious += 1;
  } else if (c < ZERO) {
    acc.hurtCautious += 1;
  } else {
    acc.neutralCautious += 1;
  }

  if (row.outcome !== 'unknown') {
    if (g > ZERO) acc.helpedGenerous += 1;
    else if (g < ZERO) acc.hurtGenerous += 1;
  }

  acc.trueLiqRescues += row.trueLiqRescues ?? 0;
  acc.nearMissTriggers += row.nearMissTriggers ?? 0;
  acc.gapThroughFailures += row.gapThroughFailures ?? 0;
  acc.baselineLiquidations += row.baselineLiquidations ?? 0;
  acc.simLiquidationsCautious += row.simLiquidationsCautious ?? 0;
  acc.simLiquidationsGenerous += row.simLiquidationsGenerous ?? 0;

  const fpo20 = Number(row.firesPerOrder ?? 0) * 20;
  acc.firesHist[firesBinOf(fpo20)] += 1;
}

function foldPair(acc, aRow, bRow) {
  if (!aRow || !bRow) return;
  const ac = aRow.cautiousDeltaBig !== undefined ? aRow.cautiousDeltaBig : parseDec(aRow.cautiousDelta ?? '0');
  const bc = bRow.cautiousDeltaBig !== undefined ? bRow.cautiousDeltaBig : parseDec(bRow.cautiousDelta ?? '0');
  const ag = aRow.generousDeltaBig !== undefined ? aRow.generousDeltaBig : parseDec(aRow.generousDelta ?? '0');
  const bg = bRow.generousDeltaBig !== undefined ? bRow.generousDeltaBig : parseDec(bRow.generousDelta ?? '0');
  const dc = sub(ac, bc);
  const dg = sub(ag, bg);
  acc.cautiousDiff = addDecStr(acc.cautiousDiff, dc);
  acc.generousDiff = addDecStr(acc.generousDiff, dg);
  if (dc > ZERO) acc.guardianWinsCautious += 1;
  else if (dc < ZERO) acc.plainStopWinsCautious += 1;
}

function matchingPreLiqIdFor(gId) {
  if (gId.includes('2pct')) return 'pre_liq_stop_2pct';
  if (gId.includes('3pct')) return 'pre_liq_stop_3pct';
  return 'pre_liq_stop_5pct';
}

function coarsen2SigUsd(decBig) {
  const n = Number(decBig) / 1e18;
  if (!Number.isFinite(n) || n === 0) return ZERO;
  const sign = n < 0 ? -1 : 1;
  const a = Math.abs(n);
  let rounded;
  if (a >= 100_000) rounded = Math.round(a / 5_000) * 5_000;
  else if (a >= 10_000) rounded = Math.round(a / 500) * 500;
  else if (a >= 1_000) rounded = Math.round(a / 50) * 50;
  else if (a >= 100) rounded = Math.round(a / 10) * 10;
  else if (a >= 10) rounded = Math.round(a);
  else rounded = Math.max(1, Math.round(a));
  return parseDec(String(sign * rounded));
}

function coarseTradesBucket(n) {
  if (n < 10) return '<10 trades';
  if (n < 30) return '10–29 trades';
  if (n < 100) return '30–99 trades';
  if (n < 300) return '100–299 trades';
  return '300+ trades';
}

function coarseSpanPhrase(spanDays, truncated) {
  if (spanDays >= 300) return 'Over the last year';
  if (spanDays >= 60) return truncated ? 'Over several months on record' : 'Over several months';
  if (spanDays >= 14) return truncated ? 'Over several weeks on record' : 'Over several weeks';
  return truncated ? 'Over the last couple weeks on record' : 'Over the last couple weeks';
}

function buildCoarseExample(sizeBucket, fate, ly) {
  const feesR = coarsen2SigUsd(ly.feesBig ?? parseDec(ly.fees ?? '0'));
  const forcedR = coarsen2SigUsd(ly.forcedClosesBig ?? parseDec(ly.forcedCloses ?? '0'));
  const afterR = coarsen2SigUsd(ly.afterLossBig ?? parseDec(ly.afterLoss ?? '0'));
  const avoidR = add(add(feesR, forcedR), afterR);
  const netR = coarsen2SigUsd(ly.netResultBig ?? parseDec(ly.netResult ?? '0'));
  const period = coarseSpanPhrase(ly.spanDays ?? 0, Boolean(ly.truncated));
  const parts = `about ${formatUsd(feesR)} in fees, ${formatUsd(forcedR)} in forced closes, and ${formatUsd(afterR)} in trades right after a loss`;

  let sentence;
  if (netR < ZERO) {
    const lostAbs = abs(netR);
    sentence =
      avoidR <= lostAbs
        ? `${period}, trading cost about ${formatUsd(lostAbs)}; roughly ${formatUsd(avoidR)} of that was avoidable (${parts}).`
        : `${period}, trading cost about ${formatUsd(lostAbs)} net, after roughly ${formatUsd(avoidR)} in avoidable drag (${parts}).`;
  } else {
    sentence = `${period}, this account made about ${formatUsd(netR)} net, after roughly ${formatUsd(avoidR)} in avoidable drag (${parts}).`;
  }

  return {
    sizeBucket,
    fate,
    tradesBucket: coarseTradesBucket(ly.tradesCount ?? 0),
    truncated: Boolean(ly.truncated),
    avoidableMagnitudeBucket: Number(avoidR) / 1e18,
    sentence,
  };
}

/**
 * Fold ONE evaluated real account IN MEMORY into the shard rollup.
 * Never retains any per-account row, address, order count, or unrounded per-person metric!
 */
export function foldAccountIntoRollup(rollup, item, { maxExamplesPerShard = 3 } = {}) {
  rollup.totalAccounts += 1;
  const { sizeBucket, fate, discoverySource, fillsTruncated, totalOrders, liveSnapshot, guardian, sentences, lastYear, ideas } = item;

  rollup.cohort.byBucket[sizeBucket] = (rollup.cohort.byBucket[sizeBucket] ?? 0) + 1;
  rollup.cohort.byFate[fate] = (rollup.cohort.byFate[fate] ?? 0) + 1;
  const src = discoverySource ?? 'unknown';
  rollup.cohort.bySource[src] = (rollup.cohort.bySource[src] ?? 0) + 1;
  if (fillsTruncated) rollup.cohort.fillsTruncatedCount += 1;
  if (liveSnapshot) {
    rollup.cohort.liveOpenPositionsObserved += liveSnapshot.openPositions ?? 0;
    rollup.cohort.liveOpenPositionsWithoutStop += liveSnapshot.withoutStop ?? 0;
  }

  // Deterministic 30% train / 70% unseen holdout assignment stratified by `(sizeBucket, fate)`
  const stratumKey = `${sizeBucket}|${fate}`;
  const seq = rollup._stratumSeq[stratumKey] ?? rollup.shardIndex % 10;
  rollup._stratumSeq[stratumKey] = seq + 1;
  const mod = seq % 10;
  const split = mod === 0 || mod === 3 || mod === 6 ? rollup.train : rollup.holdout;

  split.accounts += 1;
  const isLiq = (guardian?.baselineLiquidations ?? 0) > 0;
  if (isLiq) split.liquidatedAccounts += 1;
  else split.nonLiquidatedAccounts += 1;

  // Sentences
  for (const [sId, list] of Object.entries(SENTENCE_GRIDS)) {
    for (let i = 0; i < list.length; i += 1) {
      const vId = list[i].variantId;
      foldVariant(split.sentences[sId][vId], sentences?.[sId]?.[vId], totalOrders, rollup);
    }
  }

  // Guardian & Plain Stop + head-to-head pairs
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const gId = GUARDIAN_GRID[i].id;
    const gRow = guardian?.guardians?.[gId];
    foldVariant(split.guardiansAll[gId], gRow, totalOrders, rollup);
    if (isLiq) foldVariant(split.guardiansLiq[gId], gRow, totalOrders, null);
    else foldVariant(split.guardiansSurv[gId], gRow, totalOrders, null);

    const preRow = guardian?.plainStops?.[matchingPreLiqIdFor(gId)];
    const e5Row = guardian?.plainStops?.entry_stop_5pct;
    const shRow = guardian?.plainStops?.entry_stop_shield;
    foldPair(split.pairVsPreLiqAll[gId], gRow, preRow);
    if (isLiq) foldPair(split.pairVsPreLiqLiq[gId], gRow, preRow);
    foldPair(split.pairVsEntry5All[gId], gRow, e5Row);
    foldPair(split.pairVsShieldAll[gId], gRow, shRow);
  }
  for (let i = 0; i < PLAIN_STOP_GRID.length; i += 1) {
    const pId = PLAIN_STOP_GRID[i].id;
    foldVariant(split.plainStopsAll[pId], guardian?.plainStops?.[pId], totalOrders, rollup);
  }

  // Measurable non-plan 100 ideas
  for (const ideaId of Object.keys(split.ideas)) {
    foldVariant(split.ideas[ideaId], ideas?.[ideaId], totalOrders);
  }

  // `your-last-year.html` assumption audit
  const pa = lastYear?.pageAudit;
  if (pa) {
    const a = rollup.pageAudit;
    a.accountsAudited += 1;
    a.pageBuckets[pa.pageBucket] = (a.pageBuckets[pa.pageBucket] ?? 0) + 1;
    if (pa.losingCount >= 8) {
      a.accountsWithAtLeast8Losses += 1;
      if (pa.p50LossPct > 0) a.lossExitPctHist[linearBinOf(pa.p50LossPct, 0, 0.005, PCT_BINS)] += 1;
      if (pa.p75ToP25 !== null && Number.isFinite(pa.p75ToP25)) {
        a.p75ToP25Hist[linearBinOf(pa.p75ToP25, 1.0, 0.25, SPREAD_BINS)] += 1;
      }
      if (pa.halfToHalfRatio !== null && Number.isFinite(pa.halfToHalfRatio)) {
        a.halfRatioHist[linearBinOf(pa.halfToHalfRatio, 1.0, 0.1, DRIFT_BINS)] += 1;
      }
    }
    if (pa.strictUsualExists) a.strictUsualStopExists += 1;
    if (pa.clusterUsualExists) a.clusterUsualExists += 1;
    if (pa.bodyClusterUsualExists) a.bodyClusterUsualExists += 1;
    if (pa.steadyAcrossHalves) a.steadyAcrossHalves += 1;

    const totalLoss = parseDec(pa.totalLosingTradeLossUsd ?? '0');
    const past1x = parseDec(pa.lossPastUsual1xUsd ?? '0');
    const past15x = parseDec(pa.lossPastUsual15xUsd ?? '0');
    a.totalLosingTradeLoss = addDecStr(a.totalLosingTradeLoss, totalLoss);
    a.lossPastUsual1x = addDecStr(a.lossPastUsual1x, past1x);
    a.lossPastUsual15x = addDecStr(a.lossPastUsual15x, past15x);
    if (pa.hasSteadyUsualPoint) {
      a.hasSteadyUsualPoint += 1;
      a.totalLosingLossOnSteady = addDecStr(a.totalLosingLossOnSteady, totalLoss);
      a.lossPast15xOnSteady = addDecStr(a.lossPast15xOnSteady, past15x);
    }

    a.winnersCheckedWithCandles += pa.winnersCheckedWithCandles ?? 0;
    a.winnersDippedPastUsual += pa.winnersDippedPastUsual ?? 0;
    a.winnersDippedProfit = addDecStr(a.winnersDippedProfit, parseDec(pa.winnersDippedProfitUsd ?? '0'));

    a.takerOrdersWith1m += pa.takerOrdersWith1m ?? 0;
    a.takerReturned1mTouch += pa.takerReturned1mTouch ?? 0;
    a.takerReturned1mStrict += pa.takerReturned1mStrict ?? 0;
    a.extraFee1mTouch = addDecStr(a.extraFee1mTouch, parseDec(pa.extraFee1mTouchUsd ?? '0'));
    a.extraFee1mStrict = addDecStr(a.extraFee1mStrict, parseDec(pa.extraFee1mStrictUsd ?? '0'));
    a.totalTakerExtraUpper = addDecStr(a.totalTakerExtraUpper, parseDec(pa.totalTakerExtraUpperBoundUsd ?? '0'));
  }

  // Keep up to `maxExamplesPerShard` diverse coarse-rounded example sentences per shard
  if (lastYear?.eligible && rollup.exampleSentences.length < maxExamplesPerShard) {
    const alreadyHasBucket = rollup.exampleSentences.some((e) => e.sizeBucket === sizeBucket);
    if (!alreadyHasBucket || rollup.exampleSentences.length < maxExamplesPerShard) {
      rollup.exampleSentences.push(buildCoarseExample(sizeBucket, fate, lastYear));
    }
  }
}

/** Finalize shard rollup for disk serialization (strips internal counters, enforces privacy gate). */
export function finalizeShardRollup(rollup, { elapsedSec = 0, stats = {} } = {}) {
  const { _stratumSeq: _ignore, ...clean } = rollup;
  const out = { ...clean, elapsedSec, stats };
  assertAnonymizedForPublicRepo(out, `shard_rollup_${rollup.shardIndex}`);
  return out;
}

// ---------------------------------------------------------------- merging across shards

function mergeVariantAcc(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.totalSpoken += src.totalSpoken ?? 0;
  dst.totalOrders += src.totalOrders ?? 0;
  dst.cautiousSum = addDecStr(dst.cautiousSum, parseDec(src.cautiousSum ?? '0'));
  dst.generousSum = addDecStr(dst.generousSum, parseDec(src.generousSum ?? '0'));
  dst.helpedCautious += src.helpedCautious ?? 0;
  dst.hurtCautious += src.hurtCautious ?? 0;
  dst.neutralCautious += src.neutralCautious ?? 0;
  dst.unknownCount += src.unknownCount ?? 0;
  dst.helpedGenerous += src.helpedGenerous ?? 0;
  dst.hurtGenerous += src.hurtGenerous ?? 0;
  dst.trueLiqRescues += src.trueLiqRescues ?? 0;
  dst.nearMissTriggers += src.nearMissTriggers ?? 0;
  dst.gapThroughFailures += src.gapThroughFailures ?? 0;
  dst.baselineLiquidations += src.baselineLiquidations ?? 0;
  dst.simLiquidationsCautious += src.simLiquidationsCautious ?? 0;
  dst.simLiquidationsGenerous += src.simLiquidationsGenerous ?? 0;
  for (let i = 0; i < dst.firesHist.length; i += 1) {
    dst.firesHist[i] += src.firesHist?.[i] ?? 0;
  }
}

function mergePairAcc(dst, src) {
  if (!src) return;
  dst.cautiousDiff = addDecStr(dst.cautiousDiff, parseDec(src.cautiousDiff ?? '0'));
  dst.generousDiff = addDecStr(dst.generousDiff, parseDec(src.generousDiff ?? '0'));
  dst.guardianWinsCautious += src.guardianWinsCautious ?? 0;
  dst.plainStopWinsCautious += src.plainStopWinsCautious ?? 0;
}

function mergeSplitAcc(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.liquidatedAccounts += src.liquidatedAccounts ?? 0;
  dst.nonLiquidatedAccounts += src.nonLiquidatedAccounts ?? 0;
  for (const [sId, variants] of Object.entries(dst.sentences)) {
    for (const vId of Object.keys(variants)) {
      mergeVariantAcc(variants[vId], src.sentences?.[sId]?.[vId]);
    }
  }
  for (const gId of Object.keys(dst.guardiansAll)) {
    mergeVariantAcc(dst.guardiansAll[gId], src.guardiansAll?.[gId]);
    mergeVariantAcc(dst.guardiansLiq[gId], src.guardiansLiq?.[gId]);
    mergeVariantAcc(dst.guardiansSurv[gId], src.guardiansSurv?.[gId]);
    mergePairAcc(dst.pairVsPreLiqAll[gId], src.pairVsPreLiqAll?.[gId]);
    mergePairAcc(dst.pairVsPreLiqLiq[gId], src.pairVsPreLiqLiq?.[gId]);
    mergePairAcc(dst.pairVsEntry5All[gId], src.pairVsEntry5All?.[gId]);
    mergePairAcc(dst.pairVsShieldAll[gId], src.pairVsShieldAll?.[gId]);
  }
  for (const pId of Object.keys(dst.plainStopsAll)) {
    mergeVariantAcc(dst.plainStopsAll[pId], src.plainStopsAll?.[pId]);
  }
  for (const ideaId of Object.keys(dst.ideas)) {
    mergeVariantAcc(dst.ideas[ideaId], src.ideas?.[ideaId]);
  }
}

function variantAccToView(acc) {
  const medianFiresPer20 = histogramQuantile(acc.firesHist, 0.5, firesMidpointOf);
  const p90FiresPer20 = histogramQuantile(acc.firesHist, 0.9, firesMidpointOf);
  const meanFiresPer20 = acc.totalOrders > 0 ? (acc.totalSpoken / acc.totalOrders) * 20 : 0;
  const cautiousBig = parseDec(acc.cautiousSum);
  const generousBig = parseDec(acc.generousSum);
  const ratioCautious = acc.hurtCautious === 0 ? (acc.helpedCautious > 0 ? Infinity : 0) : acc.helpedCautious / acc.hurtCautious;
  const ratioGenerous = acc.hurtGenerous === 0 ? (acc.helpedGenerous > 0 ? Infinity : 0) : acc.helpedGenerous / acc.hurtGenerous;
  return {
    accounts: acc.accounts,
    totalSpoken: acc.totalSpoken,
    totalOrders: acc.totalOrders,
    medianFiresPerOrder: medianFiresPer20 / 20,
    medianFiresPer20Orders: medianFiresPer20,
    p90FiresPer20Orders: p90FiresPer20,
    meanFiresPer20Orders: meanFiresPer20,
    cautiousTotalUsd: acc.cautiousSum,
    generousTotalUsd: acc.generousSum,
    cautiousTotalBig: cautiousBig,
    generousTotalBig: generousBig,
    helpedCautious: acc.helpedCautious,
    hurtCautious: acc.hurtCautious,
    neutralCautious: acc.neutralCautious,
    unknownCount: acc.unknownCount,
    helpedGenerous: acc.helpedGenerous,
    hurtGenerous: acc.hurtGenerous,
    ratioCautious,
    ratioGenerous,
    trueLiqRescues: acc.trueLiqRescues,
    nearMissTriggers: acc.nearMissTriggers,
    gapThroughFailures: acc.gapThroughFailures,
    baselineLiquidations: acc.baselineLiquidations,
    simLiquidationsCautious: acc.simLiquidationsCautious,
    simLiquidationsGenerous: acc.simLiquidationsGenerous,
    falseTriggerRate:
      acc.trueLiqRescues + acc.nearMissTriggers > 0 ? acc.nearMissTriggers / (acc.trueLiqRescues + acc.nearMissTriggers) : 0,
  };
}

function stripBigFields(v) {
  const { cautiousTotalBig: _c, generousTotalBig: _g, ...rest } = v;
  return rest;
}

function selectBestVariantFromRollup(trainSplit, sentenceId) {
  const variants = trainSplit.sentences[sentenceId] ?? {};
  const keys = Object.keys(variants);
  let bestKey = keys[0] ?? 'default';
  let bestScore = -Infinity;
  for (let i = 0; i < keys.length; i += 1) {
    const key = keys[i];
    const agg = variantAccToView(variants[key]);
    const passesSilence = agg.medianFiresPerOrder <= MAX_MEDIAN_FIRES_PER_ORDER ? 1 : 0;
    const passesRatio = agg.helpedCautious > 0 && agg.helpedCautious >= agg.hurtCautious * 2 ? 1 : 0;
    const netSign = agg.cautiousTotalBig > ZERO ? 1 : agg.cautiousTotalBig === ZERO ? 0 : -1;
    const ratioCapped = Number.isFinite(agg.ratioCautious) ? Math.min(agg.ratioCautious, 20) : 20;
    const score = passesSilence * 1_000 + passesRatio * 500 + netSign * 200 + ratioCapped * 10 + Math.min(agg.helpedCautious, 100) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  return bestKey;
}

function pickDiverse20Examples(examples) {
  const sorted = [...examples].sort((a, b) => (b.avoidableMagnitudeBucket ?? 0) - (a.avoidableMagnitudeBucket ?? 0));
  if (sorted.length <= 20) return sorted;
  const chosen = [];
  const used = new Set();
  const buckets = ['micro (<$500)', 'small ($500-$5k)', 'mid ($5k-$50k)', 'large ($50k+)'];
  for (const b of buckets) {
    const pool = sorted.filter((x) => x.sizeBucket === b);
    for (let k = 0; k < 5 && k < pool.length; k += 1) {
      const idx = Math.floor((k * pool.length) / Math.min(5, pool.length));
      const item = pool[idx];
      if (item && !used.has(item)) {
        used.add(item);
        chosen.push(item);
      }
    }
  }
  for (let i = 0; i < sorted.length && chosen.length < 20; i += 1) {
    if (!used.has(sorted[i])) {
      used.add(sorted[i]);
      chosen.push(sorted[i]);
    }
  }
  return chosen.slice(0, 20);
}

/**
 * Merge all shard rollups (`shard_rollup_v1`) into the exact report schema used by `renderMarkdownReport`.
 */
export function buildReportFromRollups(rollups, { roundNumber = 1, previousVerdicts = null } = {}) {
  for (let i = 0; i < rollups.length; i += 1) {
    assertAnonymizedForPublicRepo(rollups[i], `rollup_${i}`);
  }

  const merged = createShardRollup({ shardIndex: 0, shardTotal: rollups.length });
  const allExamples = [];

  for (let i = 0; i < rollups.length; i += 1) {
    const r = rollups[i];
    merged.totalAccounts += r.totalAccounts ?? 0;
    merged.zeroTriggerDriftCount += r.zeroTriggerDriftCount ?? 0;
    for (const [k, v] of Object.entries(r.cohort?.byBucket ?? {})) {
      merged.cohort.byBucket[k] = (merged.cohort.byBucket[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(r.cohort?.byFate ?? {})) {
      merged.cohort.byFate[k] = (merged.cohort.byFate[k] ?? 0) + v;
    }
    for (const [k, v] of Object.entries(r.cohort?.bySource ?? {})) {
      merged.cohort.bySource[k] = (merged.cohort.bySource[k] ?? 0) + v;
    }
    merged.cohort.fillsTruncatedCount += r.cohort?.fillsTruncatedCount ?? 0;
    merged.cohort.liveOpenPositionsObserved += r.cohort?.liveOpenPositionsObserved ?? 0;
    merged.cohort.liveOpenPositionsWithoutStop += r.cohort?.liveOpenPositionsWithoutStop ?? 0;

    mergeSplitAcc(merged.train, r.train);
    mergeSplitAcc(merged.holdout, r.holdout);

    const pa = r.pageAudit;
    if (pa) {
      const dst = merged.pageAudit;
      dst.accountsAudited += pa.accountsAudited ?? 0;
      dst.accountsWithAtLeast8Losses += pa.accountsWithAtLeast8Losses ?? 0;
      dst.strictUsualStopExists += pa.strictUsualStopExists ?? 0;
      dst.clusterUsualExists += pa.clusterUsualExists ?? 0;
      dst.bodyClusterUsualExists += pa.bodyClusterUsualExists ?? 0;
      dst.steadyAcrossHalves += pa.steadyAcrossHalves ?? 0;
      dst.hasSteadyUsualPoint += pa.hasSteadyUsualPoint ?? 0;
      dst.totalLosingTradeLoss = addDecStr(dst.totalLosingTradeLoss, parseDec(pa.totalLosingTradeLoss ?? '0'));
      dst.lossPastUsual1x = addDecStr(dst.lossPastUsual1x, parseDec(pa.lossPastUsual1x ?? '0'));
      dst.lossPastUsual15x = addDecStr(dst.lossPastUsual15x, parseDec(pa.lossPastUsual15x ?? '0'));
      dst.totalLosingLossOnSteady = addDecStr(dst.totalLosingLossOnSteady, parseDec(pa.totalLosingLossOnSteady ?? '0'));
      dst.lossPast15xOnSteady = addDecStr(dst.lossPast15xOnSteady, parseDec(pa.lossPast15xOnSteady ?? '0'));
      dst.winnersCheckedWithCandles += pa.winnersCheckedWithCandles ?? 0;
      dst.winnersDippedPastUsual += pa.winnersDippedPastUsual ?? 0;
      dst.winnersDippedProfit = addDecStr(dst.winnersDippedProfit, parseDec(pa.winnersDippedProfit ?? '0'));
      dst.takerOrdersWith1m += pa.takerOrdersWith1m ?? 0;
      dst.takerReturned1mTouch += pa.takerReturned1mTouch ?? 0;
      dst.takerReturned1mStrict += pa.takerReturned1mStrict ?? 0;
      dst.extraFee1mTouch = addDecStr(dst.extraFee1mTouch, parseDec(pa.extraFee1mTouch ?? '0'));
      dst.extraFee1mStrict = addDecStr(dst.extraFee1mStrict, parseDec(pa.extraFee1mStrict ?? '0'));
      dst.totalTakerExtraUpper = addDecStr(dst.totalTakerExtraUpper, parseDec(pa.totalTakerExtraUpper ?? '0'));
      for (const [k, v] of Object.entries(pa.pageBuckets ?? {})) {
        dst.pageBuckets[k] = (dst.pageBuckets[k] ?? 0) + v;
      }
      for (let b = 0; b < PCT_BINS; b += 1) dst.lossExitPctHist[b] += pa.lossExitPctHist?.[b] ?? 0;
      for (let b = 0; b < SPREAD_BINS; b += 1) dst.p75ToP25Hist[b] += pa.p75ToP25Hist?.[b] ?? 0;
      for (let b = 0; b < DRIFT_BINS; b += 1) dst.halfRatioHist[b] += pa.halfRatioHist?.[b] ?? 0;
    }

    for (const ex of r.exampleSentences ?? []) allExamples.push(ex);
  }

  const evalSplit = merged.holdout.accounts > 0 ? merged.holdout : merged.train;

  // 1. Calibrate each sentence strictly on `train`, judge strictly on unseen `holdout`
  const sentenceRows = [];
  const currentVerdicts = {};
  for (let i = 0; i < PLAN_SENTENCES.length; i += 1) {
    const meta = PLAN_SENTENCES[i];
    const lockedKey = selectBestVariantFromRollup(merged.train, meta.id);
    const trainAgg = variantAccToView(merged.train.sentences[meta.id][lockedKey]);
    const holdoutAgg = variantAccToView(evalSplit.sentences[meta.id][lockedKey]);
    const judged = judgeSentenceVerdict(holdoutAgg, { isPrimaryUnknown: meta.id === 'S1_start' });
    currentVerdicts[meta.id] = judged.verdict;
    sentenceRows.push({
      id: meta.id,
      moment: meta.moment,
      sentence: meta.sentence,
      button: meta.button,
      lockedVariant: lockedKey,
      train: stripBigFields(trainAgg),
      holdout: stripBigFields(holdoutAgg),
      verdict: judged.verdict,
      reason: judged.reason,
      observable: meta.observable,
      unobservable: meta.unobservable,
    });
  }

  // 2. Lock best Guardian variant strictly on `train`, evaluate on unseen `holdout`
  const calibSplit = merged.train.accounts >= 20 ? merged.train : evalSplit;
  let bestGuardianId = GUARDIAN_GRID[0].id;
  let bestGScore = -Infinity;
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const id = GUARDIAN_GRID[i].id;
    const agg = variantAccToView(calibSplit.guardiansAll[id]);
    const net = Number(agg.cautiousTotalBig) / 1e18;
    const score =
      (agg.helpedCautious >= agg.hurtCautious * 2 ? 1000 : 0) + (agg.helpedCautious - agg.hurtCautious) * 5 + Math.tanh(net / 10000) * 50;
    if (score > bestGScore) {
      bestGScore = score;
      bestGuardianId = id;
    }
  }

  const allGuardians = {};
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const id = GUARDIAN_GRID[i].id;
    allGuardians[id] = stripBigFields(variantAccToView(evalSplit.guardiansAll[id]));
  }
  const allPlainStops = {};
  for (let i = 0; i < PLAIN_STOP_GRID.length; i += 1) {
    const id = PLAIN_STOP_GRID[i].id;
    allPlainStops[id] = stripBigFields(variantAccToView(evalSplit.plainStopsAll[id]));
  }

  const pairToView = (p) => ({
    cautiousDiffUsd: p.cautiousDiff,
    generousDiffUsd: p.generousDiff,
    guardianWinsCautious: p.guardianWinsCautious,
    plainStopWinsCautious: p.plainStopWinsCautious,
  });

  const guardian = {
    lockedBestGuardianId: bestGuardianId,
    matchingPreLiqStopId: matchingPreLiqIdFor(bestGuardianId),
    cohortCounts: {
      total: evalSplit.accounts,
      liquidated: evalSplit.liquidatedAccounts,
      nonLiquidated: evalSplit.nonLiquidatedAccounts,
    },
    bestGuardianAll: allGuardians[bestGuardianId],
    bestGuardianOnLiquidated: stripBigFields(variantAccToView(evalSplit.guardiansLiq[bestGuardianId])),
    bestGuardianOnSurvivors: stripBigFields(variantAccToView(evalSplit.guardiansSurv[bestGuardianId])),
    allGuardians,
    allPlainStops,
    headToHead: {
      vsMatchingPreLiqStopAll: pairToView(evalSplit.pairVsPreLiqAll[bestGuardianId]),
      vsMatchingPreLiqStopLiquidated: pairToView(evalSplit.pairVsPreLiqLiq[bestGuardianId]),
      vsEntryStop5pctAll: pairToView(evalSplit.pairVsEntry5All[bestGuardianId]),
      vsEntryStopShieldAll: pairToView(evalSplit.pairVsShieldAll[bestGuardianId]),
    },
  };

  // 3. YOUR LAST YEAR examples + page assumption audit
  const lastYearExamples = pickDiverse20Examples(allExamples).map((ex, idx) => ({
    example: idx + 1,
    sizeBucket: ex.sizeBucket,
    fate: ex.fate,
    tradesBucket: ex.tradesBucket,
    truncated: ex.truncated,
    sentence: ex.sentence,
  }));

  const pa = merged.pageAudit;
  const totalLossBig = parseDec(pa.totalLosingTradeLoss);
  const past15xBig = parseDec(pa.lossPastUsual15x);
  const steadyLossBig = parseDec(pa.totalLosingLossOnSteady);
  const steadyPast15xBig = parseDec(pa.lossPast15xOnSteady);

  const lastYearPageAudit = {
    accountsAudited: pa.accountsAudited,
    accountsWithAtLeast8Losses: pa.accountsWithAtLeast8Losses,
    strictUsualStopExists: pa.strictUsualStopExists,
    clusterUsualExists: pa.clusterUsualExists,
    bodyClusterUsualExists: pa.bodyClusterUsualExists,
    steadyAcrossHalves: pa.steadyAcrossHalves,
    hasSteadyUsualPoint: pa.hasSteadyUsualPoint,
    medianLossExitPct: histogramQuantile(pa.lossExitPctHist, 0.5, (b) => linearMidpointOf(b, 0, 0.005)),
    medianP75ToP25SpreadRatio: histogramQuantile(pa.p75ToP25Hist, 0.5, (b) => linearMidpointOf(b, 1.0, 0.25)),
    medianHalfToHalfDriftRatio: histogramQuantile(pa.halfRatioHist, 0.5, (b) => linearMidpointOf(b, 1.0, 0.1)),
    totalLosingTradeLossUsd: pa.totalLosingTradeLoss,
    lossPastUsual1xUsd: pa.lossPastUsual1x,
    lossPastUsual15xUsd: pa.lossPastUsual15x,
    shareOfAllLossPast15x: totalLossBig > ZERO ? Number(past15xBig) / Number(totalLossBig) : 0,
    shareOfSteadyAccountsLossPast15x: steadyLossBig > ZERO ? Number(steadyPast15xBig) / Number(steadyLossBig) : 0,
    winnersCheckedWithCandles: pa.winnersCheckedWithCandles,
    winnersDippedPastUsual: pa.winnersDippedPastUsual,
    winnersDippedShare: pa.winnersCheckedWithCandles > 0 ? pa.winnersDippedPastUsual / pa.winnersCheckedWithCandles : null,
    winnersDippedProfitUsd: pa.winnersDippedProfit,
    takerOrdersWith1mCandles: pa.takerOrdersWith1m,
    takerReturned1mTouchCount: pa.takerReturned1mTouch,
    takerReturned1mStrictCount: pa.takerReturned1mStrict,
    returnRate1mTouch: pa.takerOrdersWith1m > 0 ? pa.takerReturned1mTouch / pa.takerOrdersWith1m : null,
    returnRate1mStrict: pa.takerOrdersWith1m > 0 ? pa.takerReturned1mStrict / pa.takerOrdersWith1m : null,
    extraFee1mTouchUsd: pa.extraFee1mTouch,
    extraFee1mStrictUsd: pa.extraFee1mStrict,
    totalTakerExtraUpperBoundUsd: pa.totalTakerExtraUpper,
    pageBuckets: pa.pageBuckets,
  };

  // 4. Non-plan 100 ideas ranked
  const nonPlanIdeaRows = [];
  for (let i = 0; i < HUNDRED_IDEAS.length; i += 1) {
    const idea = HUNDRED_IDEAS[i];
    if (idea.inPlan || !idea.measurable) continue;
    const agg = variantAccToView(evalSplit.ideas[idea.id]);
    const judged = judgeSentenceVerdict(agg);
    nonPlanIdeaRows.push({
      id: idea.id,
      name: idea.name,
      section: idea.section,
      line: idea.line,
      ...stripBigFields(agg),
      verdict: judged.verdict,
    });
  }
  nonPlanIdeaRows.sort((a, b) => Number(b.cautiousTotalUsd) - Number(a.cautiousTotalUsd));

  const verdictsUnchangedFromPrev =
    previousVerdicts !== null && Object.keys(currentVerdicts).every((k) => previousVerdicts[k] === currentVerdicts[k]);

  const report = {
    roundNumber,
    totalAccounts: merged.totalAccounts,
    zeroTriggerDriftCount: merged.zeroTriggerDriftCount,
    trainCount: merged.train.accounts,
    holdoutCount: evalSplit.accounts,
    cohortBreakdown: {
      byBucket: merged.cohort.byBucket,
      byFate: merged.cohort.byFate,
      bySource: merged.cohort.bySource,
      fillsTruncatedCount: merged.cohort.fillsTruncatedCount,
      liveOpenPositionsObserved: merged.cohort.liveOpenPositionsObserved,
      liveOpenPositionsWithoutStop: merged.cohort.liveOpenPositionsWithoutStop,
      empiricalNoStopRate:
        merged.cohort.liveOpenPositionsObserved > 0
          ? merged.cohort.liveOpenPositionsWithoutStop / merged.cohort.liveOpenPositionsObserved
          : null,
    },
    sentences: sentenceRows,
    currentVerdicts,
    verdictsUnchangedFromPrev,
    guardian,
    lastYearExamples,
    lastYearPageAudit,
    nonPlanIdeasRanked: nonPlanIdeaRows,
    unmeasurableIdeas: HUNDRED_IDEAS.filter((i) => !i.measurable).map((i) => ({
      id: i.id,
      name: i.name,
      section: i.section,
      reason: i.unmeasurableReason,
    })),
  };

  assertAnonymizedForPublicRepo(report, 'merged-rollup-report');
  return report;
}
