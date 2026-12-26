/**
 * Zero-per-person-row shard rollup aggregator & concise Markdown reporter for `settle-three.mjs`.
 *
 * Folds every account IN MEMORY into strictly additive counters, fine histograms (for exact global
 * median/p75/p90 hurt-account cost in USD and % of capital), and exact top-3 scalar outlier buffers
 * (so global net excluding the 3 largest accounts is mathematically exact across shards with ZERO
 * per-person rows ever hitting disk).
 */
import { abs, add, formatDec, formatUsd, parseDec, sub, toStatNumber, ZERO } from './money.mjs';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';
import { SETTLE_THREE_ARMS } from './settle-three.mjs';
import { histogramQuantile } from './shard-rollup.mjs';

const FIRES20_BINS = 42;
const MONTH_BINS = 62;

// Piecewise high-resolution USD edges for hurt-account median/p75/p90 cost (116 bins, <= 5% relative bin width)
const HURT_USD_EDGES = (() => {
  const edges = [];
  for (let v = 1; v <= 10; v += 1) edges.push(v); // $0..$10 in $1 steps
  for (let v = 15; v <= 100; v += 5) edges.push(v); // $10..$100 in $5 steps
  for (let v = 120; v <= 500; v += 20) edges.push(v); // $100..$500 in $20 steps
  for (let v = 600; v <= 2000; v += 100) edges.push(v); // $500..$2k in $100 steps
  for (let v = 2500; v <= 10000; v += 500) edges.push(v); // $2k..$10k in $500 steps
  for (let v = 12500; v <= 50000; v += 2500) edges.push(v); // $10k..$50k in $2.5k steps
  for (let v = 60000; v <= 250000; v += 10000) edges.push(v); // $50k..$250k in $10k steps
  return edges;
})();
const HURT_USD_BINS = HURT_USD_EDGES.length + 1;

// Piecewise high-resolution % of account capital edges (0..100% in 1% steps, 105..200% in 5% steps, >200%)
const HURT_PCT_EDGES = (() => {
  const edges = [];
  for (let p = 1; p <= 100; p += 1) edges.push(p);
  for (let p = 105; p <= 200; p += 5) edges.push(p);
  return edges;
})();
const HURT_PCT_BINS = HURT_PCT_EDGES.length + 1;

function binIndexForEdges(v, edges) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  let lo = 0;
  let hi = edges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (v <= edges[mid]) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function binMidForEdges(bin, edges, overflowVal) {
  if (bin <= 0) return edges[0] / 2;
  if (bin >= edges.length) return overflowVal;
  return (edges[bin - 1] + edges[bin]) / 2;
}

function fires20BinOf(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v > 2.0) return FIRES20_BINS - 1;
  return Math.min(FIRES20_BINS - 2, Math.max(1, Math.ceil(v / 0.05)));
}

function monthBinOf(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v <= 10) return Math.min(20, Math.max(1, Math.ceil(v / 0.5)));
  if (v <= 50) return Math.min(40, 20 + Math.ceil((v - 10) / 2));
  if (v <= 250) return Math.min(60, 40 + Math.ceil((v - 50) / 10));
  return MONTH_BINS - 1;
}

function monthMidOf(bin) {
  if (bin <= 0) return 0;
  if (bin <= 20) return (bin - 0.5) * 0.5;
  if (bin <= 40) return 10 + (bin - 20.5) * 2;
  if (bin <= 60) return 50 + (bin - 40.5) * 10;
  return 300;
}

function addDecStr(aStr, bBig) {
  return formatDec(add(parseDec(aStr), bBig));
}

/** Insert a signed BigInt delta into a sorted top-3 positive decimal-string array (descending). */
function pushTop3Pos(list, valBig) {
  if (valBig <= ZERO) return list;
  const nums = list.map(parseDec);
  nums.push(valBig);
  nums.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  return nums.slice(0, 3).map(formatDec);
}

/** Insert a signed BigInt delta into a sorted top-3 by absolute magnitude array (descending |x|). */
function pushTop3Abs(list, valBig) {
  if (valBig === ZERO) return list;
  const nums = list.map(parseDec);
  nums.push(valBig);
  nums.sort((a, b) => {
    const aa = abs(a);
    const bb = abs(b);
    return aa > bb ? -1 : aa < bb ? 1 : 0;
  });
  return nums.slice(0, 3).map(formatDec);
}

function mergeTop3Pos(aList, bList) {
  const all = [...(aList ?? []), ...(bList ?? [])].map(parseDec).filter((x) => x > ZERO);
  all.sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  return all.slice(0, 3).map(formatDec);
}

function mergeTop3Abs(aList, bList) {
  const all = [...(aList ?? []), ...(bList ?? [])].map(parseDec).filter((x) => x !== ZERO);
  all.sort((a, b) => {
    const aa = abs(a);
    const bb = abs(b);
    return aa > bb ? -1 : aa < bb ? 1 : 0;
  });
  return all.slice(0, 3).map(formatDec);
}

function sumDecList(list) {
  let acc = ZERO;
  for (let i = 0; i < (list?.length ?? 0); i += 1) acc = add(acc, parseDec(list[i]));
  return acc;
}

function emptyRuinCounters() {
  return {
    hadForcedClose: 0,
    lostHalfSettled: 0,
    ruinedSettled: 0,
    lostHalfIntraday: 0,
    ruinedIntraday: 0,
    savedFromForcedClose: 0,
    newlyForcedClose: 0,
    savedFromHalfDaySettled: 0,
    newlyHalfDaySettled: 0,
    savedFromRuinedSettled: 0,
    newlyRuinedSettled: 0,
    savedFromRuinedIntraday: 0,
    newlyRuinedIntraday: 0,
  };
}

function emptyArmAcc() {
  return {
    accounts: 0,
    accountsSpokenCautious: 0,
    accountsSpokenGenerous: 0,
    totalSpokenCautious: 0,
    totalSpokenGenerous: 0,
    totalOrders: 0,
    totalAccountMonths: 0,
    stopsHitCautious: 0,
    stopsHitGenerous: 0,
    stopUnplaceable: 0,
    trueLiqRescuesCautious: 0,
    trueLiqRescuesGenerous: 0,
    blockedAddsCautious: 0,
    cautiousSum: '0',
    generousSum: '0',
    helpedGainSumCaut: '0',
    hurtLossSumCaut: '0',
    helpedGainSumGen: '0',
    hurtLossSumGen: '0',
    helpedCautious: 0,
    hurtCautious: 0,
    neutralCautious: 0,
    helpedGenerous: 0,
    hurtGenerous: 0,
    neutralGenerous: 0,
    top3PosCaut: [],
    top3AbsCaut: [],
    top3PosGen: [],
    top3AbsGen: [],
    ruinCaut: emptyRuinCounters(),
    ruinGen: emptyRuinCounters(),
    hurtUsdCautHist: Array.from({ length: HURT_USD_BINS }, () => 0),
    hurtPctCautHist: Array.from({ length: HURT_PCT_BINS }, () => 0),
    hurtUsdGenHist: Array.from({ length: HURT_USD_BINS }, () => 0),
    hurtPctGenHist: Array.from({ length: HURT_PCT_BINS }, () => 0),
    // Also track cost paid by hurt accounts that were NOT ruined in baseline (pure insurance premium paid by survivors)
    hurtNotRuinedCountCaut: 0,
    hurtNotRuinedUsdCautHist: Array.from({ length: HURT_USD_BINS }, () => 0),
    hurtNotRuinedPctCautHist: Array.from({ length: HURT_PCT_BINS }, () => 0),
    fires20Hist: Array.from({ length: FIRES20_BINS }, () => 0),
    month30dHist: Array.from({ length: MONTH_BINS }, () => 0),
    ratchet: {
      triggersTotal: 0,
      triggersFine: 0,
      triggersCoarse: 0,
      triggersAmbiguous: 0,
      triggersOnFill: 0,
      fineBarsSeen: 0,
      coarseBarsSeen: 0,
      genTriggersTotal: 0,
      genTriggersFine: 0,
      genTriggersCoarse: 0,
    },
  };
}

function emptyBaselineAcc() {
  return {
    accounts: 0,
    hadForcedClose: 0,
    lostHalfSettled: 0,
    ruinedSettled: 0,
    lostHalfIntraday: 0,
    ruinedIntraday: 0,
    totalLiquidations: 0,
  };
}

function emptySplitAcc() {
  const arms = {};
  for (let i = 0; i < SETTLE_THREE_ARMS.length; i += 1) {
    arms[SETTLE_THREE_ARMS[i].id] = emptyArmAcc();
  }
  return {
    accounts: 0,
    baseline: emptyBaselineAcc(),
    arms,
  };
}

export function createSettleThreeRollup({ shardIndex = 1, shardTotal = 1 } = {}) {
  return {
    kind: 'settle_three_rollup_v1',
    shardIndex,
    shardTotal,
    totalAccounts: 0,
    zeroTriggerDriftCount: 0,
    cohort: {
      byBucket: {},
      byFate: {},
      bySource: {},
      fillsTruncatedCount: 0,
      totalAccountMonths: 0,
      accounts30dPlus: 0,
    },
    train: emptySplitAcc(),
    holdout: emptySplitAcc(),
    _stratumSeq: {},
  };
}

function foldRuinCounters(dst, base, cur) {
  if (cur.hadForcedClose) dst.hadForcedClose += 1;
  if (cur.lostHalfSettled) dst.lostHalfSettled += 1;
  if (cur.ruinedSettled) dst.ruinedSettled += 1;
  if (cur.lostHalfIntraday) dst.lostHalfIntraday += 1;
  if (cur.ruinedIntraday) dst.ruinedIntraday += 1;

  if (base.hadForcedClose && !cur.hadForcedClose) dst.savedFromForcedClose += 1;
  if (!base.hadForcedClose && cur.hadForcedClose) dst.newlyForcedClose += 1;
  if (base.lostHalfSettled && !cur.lostHalfSettled) dst.savedFromHalfDaySettled += 1;
  if (!base.lostHalfSettled && cur.lostHalfSettled) dst.newlyHalfDaySettled += 1;
  if (base.ruinedSettled && !cur.ruinedSettled) dst.savedFromRuinedSettled += 1;
  if (!base.ruinedSettled && cur.ruinedSettled) dst.newlyRuinedSettled += 1;
  if (base.ruinedIntraday && !cur.ruinedIntraday) dst.savedFromRuinedIntraday += 1;
  if (!base.ruinedIntraday && cur.ruinedIntraday) dst.newlyRuinedIntraday += 1;
}

function foldArm(acc, row, base, accountCapitalBig, totalOrders, rollup) {
  if (!row) return;
  acc.accounts += 1;
  const spC = Number(row.spokenCautious ?? 0);
  const spG = Number(row.spokenGenerous ?? 0);
  const spanDays = Number(row.spanDays ?? 1);
  const spanMonths = Number(row.spanMonths ?? spanDays / 30);

  if (spC > 0) acc.accountsSpokenCautious += 1;
  if (spG > 0) acc.accountsSpokenGenerous += 1;
  acc.totalSpokenCautious += spC;
  acc.totalSpokenGenerous += spG;
  acc.totalOrders += Number(totalOrders ?? 0);
  acc.totalAccountMonths += spanMonths;
  acc.stopsHitCautious += row.stopsHitCautious ?? 0;
  acc.stopsHitGenerous += row.stopsHitGenerous ?? 0;
  acc.stopUnplaceable += row.stopUnplaceable ?? 0;
  acc.trueLiqRescuesCautious += row.trueLiqRescuesCautious ?? 0;
  acc.trueLiqRescuesGenerous += row.trueLiqRescuesGenerous ?? 0;
  acc.blockedAddsCautious += row.blockedAddsCautious ?? 0;

  const c = row.cautiousDeltaBig !== undefined ? row.cautiousDeltaBig : parseDec(row.cautiousDelta ?? '0');
  const g = row.generousDeltaBig !== undefined ? row.generousDeltaBig : parseDec(row.generousDelta ?? '0');

  // Strict independent zero-trigger identity check (cautious and generous checked independently!)
  if (rollup) {
    if (
      spC === 0 &&
      (c !== ZERO || row.cautious.ruinedSettled !== base.ruinedSettled || row.cautious.hadForcedClose !== base.hadForcedClose)
    ) {
      rollup.zeroTriggerDriftCount += 1;
    }
    if (
      spG === 0 &&
      (g !== ZERO || row.generous.ruinedSettled !== base.ruinedSettled || row.generous.hadForcedClose !== base.hadForcedClose)
    ) {
      rollup.zeroTriggerDriftCount += 1;
    }
  }

  acc.cautiousSum = addDecStr(acc.cautiousSum, c);
  acc.generousSum = addDecStr(acc.generousSum, g);
  acc.top3PosCaut = pushTop3Pos(acc.top3PosCaut, c);
  acc.top3AbsCaut = pushTop3Abs(acc.top3AbsCaut, c);
  acc.top3PosGen = pushTop3Pos(acc.top3PosGen, g);
  acc.top3AbsGen = pushTop3Abs(acc.top3AbsGen, g);

  const capNum = Math.max(10, toStatNumber(accountCapitalBig));

  if (c > ZERO) {
    acc.helpedCautious += 1;
    acc.helpedGainSumCaut = addDecStr(acc.helpedGainSumCaut, c);
  } else if (c < ZERO) {
    acc.hurtCautious += 1;
    const paidBig = abs(c);
    acc.hurtLossSumCaut = addDecStr(acc.hurtLossSumCaut, paidBig);
    const paidUsd = toStatNumber(paidBig);
    const paidPct = (paidUsd / capNum) * 100;
    acc.hurtUsdCautHist[binIndexForEdges(paidUsd, HURT_USD_EDGES)] += 1;
    acc.hurtPctCautHist[binIndexForEdges(paidPct, HURT_PCT_EDGES)] += 1;
    if (!base.ruinedSettled) {
      acc.hurtNotRuinedCountCaut += 1;
      acc.hurtNotRuinedUsdCautHist[binIndexForEdges(paidUsd, HURT_USD_EDGES)] += 1;
      acc.hurtNotRuinedPctCautHist[binIndexForEdges(paidPct, HURT_PCT_EDGES)] += 1;
    }
  } else {
    acc.neutralCautious += 1;
  }

  if (g > ZERO) {
    acc.helpedGenerous += 1;
    acc.helpedGainSumGen = addDecStr(acc.helpedGainSumGen, g);
  } else if (g < ZERO) {
    acc.hurtGenerous += 1;
    const paidBig = abs(g);
    acc.hurtLossSumGen = addDecStr(acc.hurtLossSumGen, paidBig);
    const paidUsd = toStatNumber(paidBig);
    const paidPct = (paidUsd / capNum) * 100;
    acc.hurtUsdGenHist[binIndexForEdges(paidUsd, HURT_USD_EDGES)] += 1;
    acc.hurtPctGenHist[binIndexForEdges(paidPct, HURT_PCT_EDGES)] += 1;
  } else {
    acc.neutralGenerous += 1;
  }

  foldRuinCounters(acc.ruinCaut, base, row.cautious);
  foldRuinCounters(acc.ruinGen, base, row.generous);

  acc.fires20Hist[fires20BinOf(Number(row.firesPerOrderCautious ?? 0) * 20)] += 1;
  if (spanDays >= 30) acc.month30dHist[monthBinOf(spC / spanMonths)] += 1;

  if (row.ratchet) {
    acc.ratchet.triggersTotal += row.ratchet.triggersTotal ?? 0;
    acc.ratchet.triggersFine += row.ratchet.triggersFine ?? 0;
    acc.ratchet.triggersCoarse += row.ratchet.triggersCoarse ?? 0;
    acc.ratchet.triggersAmbiguous += row.ratchet.triggersAmbiguous ?? 0;
    acc.ratchet.triggersOnFill += row.ratchet.triggersOnFill ?? 0;
    acc.ratchet.fineBarsSeen += row.ratchet.fineBarsSeen ?? 0;
    acc.ratchet.coarseBarsSeen += row.ratchet.coarseBarsSeen ?? 0;
    acc.ratchet.genTriggersTotal += row.ratchet.genTriggersTotal ?? 0;
    acc.ratchet.genTriggersFine += row.ratchet.genTriggersFine ?? 0;
    acc.ratchet.genTriggersCoarse += row.ratchet.genTriggersCoarse ?? 0;
  }
}

/** Fold ONE evaluated account into the shard rollup using stratified 30% train / 70% holdout assignment. */
export function foldSettleThreeIntoRollup(rollup, { bucket, fate, discoverySource, fillsTruncated, evalResult }) {
  const stratum = `${bucket ?? 'unknown'}|${fate ?? 'unknown'}`;
  const seq = rollup._stratumSeq[stratum] ?? 0;
  rollup._stratumSeq[stratum] = seq + 1;
  // Deterministic stratified 30% train / 70% holdout across every (bucket, fate) stratum
  const splitName = seq % 10 < 3 ? 'train' : 'holdout';
  const split = rollup[splitName];

  rollup.totalAccounts += 1;
  rollup.cohort.byBucket[bucket ?? 'unknown'] = (rollup.cohort.byBucket[bucket ?? 'unknown'] ?? 0) + 1;
  rollup.cohort.byFate[fate ?? 'unknown'] = (rollup.cohort.byFate[fate ?? 'unknown'] ?? 0) + 1;
  rollup.cohort.bySource[discoverySource ?? 'unknown'] = (rollup.cohort.bySource[discoverySource ?? 'unknown'] ?? 0) + 1;
  if (fillsTruncated) rollup.cohort.fillsTruncatedCount += 1;
  rollup.cohort.totalAccountMonths += evalResult.spanMonths ?? 0;
  if ((evalResult.spanDays ?? 0) >= 30) rollup.cohort.accounts30dPlus += 1;

  split.accounts += 1;
  const b = evalResult.baseline;
  split.baseline.accounts += 1;
  if (b.hadForcedClose) split.baseline.hadForcedClose += 1;
  if (b.lostHalfSettled) split.baseline.lostHalfSettled += 1;
  if (b.ruinedSettled) split.baseline.ruinedSettled += 1;
  if (b.lostHalfIntraday) split.baseline.lostHalfIntraday += 1;
  if (b.ruinedIntraday) split.baseline.ruinedIntraday += 1;
  split.baseline.totalLiquidations += b.liquidations ?? 0;

  const capBig = evalResult.accountCapitalBig ?? parseDec(evalResult.accountCapital ?? '10');
  for (let i = 0; i < SETTLE_THREE_ARMS.length; i += 1) {
    const id = SETTLE_THREE_ARMS[i].id;
    foldArm(split.arms[id], evalResult.arms[id], b, capBig, evalResult.totalOrders, rollup);
  }
}

export function finalizeSettleThreeRollup(rollup) {
  const clean = { ...rollup };
  delete clean._stratumSeq;
  assertAnonymizedForPublicRepo(clean);
  return clean;
}

function mergeHist(dst, src) {
  for (let i = 0; i < dst.length; i += 1) dst[i] += src[i] ?? 0;
}

function mergeRuinCounters(dst, src) {
  for (const field of Object.keys(dst)) dst[field] += src[field] ?? 0;
}

function mergeArmAcc(dst, src) {
  dst.accounts += src.accounts;
  dst.accountsSpokenCautious += src.accountsSpokenCautious;
  dst.accountsSpokenGenerous += src.accountsSpokenGenerous;
  dst.totalSpokenCautious += src.totalSpokenCautious;
  dst.totalSpokenGenerous += src.totalSpokenGenerous;
  dst.totalOrders += src.totalOrders;
  dst.totalAccountMonths += src.totalAccountMonths;
  dst.stopsHitCautious += src.stopsHitCautious;
  dst.stopsHitGenerous += src.stopsHitGenerous;
  dst.stopUnplaceable += src.stopUnplaceable;
  dst.trueLiqRescuesCautious += src.trueLiqRescuesCautious;
  dst.trueLiqRescuesGenerous += src.trueLiqRescuesGenerous;
  dst.blockedAddsCautious += src.blockedAddsCautious;
  dst.cautiousSum = formatDec(add(parseDec(dst.cautiousSum), parseDec(src.cautiousSum)));
  dst.generousSum = formatDec(add(parseDec(dst.generousSum), parseDec(src.generousSum)));
  dst.helpedGainSumCaut = formatDec(add(parseDec(dst.helpedGainSumCaut), parseDec(src.helpedGainSumCaut)));
  dst.hurtLossSumCaut = formatDec(add(parseDec(dst.hurtLossSumCaut), parseDec(src.hurtLossSumCaut)));
  dst.helpedGainSumGen = formatDec(add(parseDec(dst.helpedGainSumGen), parseDec(src.helpedGainSumGen)));
  dst.hurtLossSumGen = formatDec(add(parseDec(dst.hurtLossSumGen), parseDec(src.hurtLossSumGen)));
  dst.helpedCautious += src.helpedCautious;
  dst.hurtCautious += src.hurtCautious;
  dst.neutralCautious += src.neutralCautious;
  dst.helpedGenerous += src.helpedGenerous;
  dst.hurtGenerous += src.hurtGenerous;
  dst.neutralGenerous += src.neutralGenerous;
  dst.top3PosCaut = mergeTop3Pos(dst.top3PosCaut, src.top3PosCaut);
  dst.top3AbsCaut = mergeTop3Abs(dst.top3AbsCaut, src.top3AbsCaut);
  dst.top3PosGen = mergeTop3Pos(dst.top3PosGen, src.top3PosGen);
  dst.top3AbsGen = mergeTop3Abs(dst.top3AbsGen, src.top3AbsGen);
  mergeRuinCounters(dst.ruinCaut, src.ruinCaut);
  mergeRuinCounters(dst.ruinGen, src.ruinGen);
  mergeHist(dst.hurtUsdCautHist, src.hurtUsdCautHist);
  mergeHist(dst.hurtPctCautHist, src.hurtPctCautHist);
  mergeHist(dst.hurtUsdGenHist, src.hurtUsdGenHist);
  mergeHist(dst.hurtPctGenHist, src.hurtPctGenHist);
  dst.hurtNotRuinedCountCaut += src.hurtNotRuinedCountCaut;
  mergeHist(dst.hurtNotRuinedUsdCautHist, src.hurtNotRuinedUsdCautHist);
  mergeHist(dst.hurtNotRuinedPctCautHist, src.hurtNotRuinedPctCautHist);
  mergeHist(dst.fires20Hist, src.fires20Hist);
  mergeHist(dst.month30dHist, src.month30dHist);
  for (const field of Object.keys(dst.ratchet)) dst.ratchet[field] += src.ratchet?.[field] ?? 0;
}

function mergeSplitAcc(dst, src) {
  dst.accounts += src.accounts;
  for (const field of Object.keys(dst.baseline)) dst.baseline[field] += src.baseline?.[field] ?? 0;
  for (let i = 0; i < SETTLE_THREE_ARMS.length; i += 1) {
    const id = SETTLE_THREE_ARMS[i].id;
    mergeArmAcc(dst.arms[id], src.arms[id]);
  }
}

export function mergeSettleThreeRollups(rollups) {
  const merged = createSettleThreeRollup({ shardIndex: 0, shardTotal: rollups.length });
  merged.shardsMerged = rollups.length;
  for (let i = 0; i < rollups.length; i += 1) {
    const r = rollups[i];
    merged.totalAccounts += r.totalAccounts ?? 0;
    merged.zeroTriggerDriftCount += r.zeroTriggerDriftCount ?? 0;
    for (const [k, v] of Object.entries(r.cohort?.byBucket ?? {})) merged.cohort.byBucket[k] = (merged.cohort.byBucket[k] ?? 0) + v;
    for (const [k, v] of Object.entries(r.cohort?.byFate ?? {})) merged.cohort.byFate[k] = (merged.cohort.byFate[k] ?? 0) + v;
    for (const [k, v] of Object.entries(r.cohort?.bySource ?? {})) merged.cohort.bySource[k] = (merged.cohort.bySource[k] ?? 0) + v;
    merged.cohort.fillsTruncatedCount += r.cohort?.fillsTruncatedCount ?? 0;
    merged.cohort.totalAccountMonths += r.cohort?.totalAccountMonths ?? 0;
    merged.cohort.accounts30dPlus += r.cohort?.accounts30dPlus ?? 0;
    mergeSplitAcc(merged.train, r.train);
    mergeSplitAcc(merged.holdout, r.holdout);
  }
  return finalizeSettleThreeRollup(merged);
}

/** Extract exact derived metrics for one arm accumulator (including ex-top-3 sums and global hurt medians). */
export function summarizeArm(acc) {
  const cautSum = parseDec(acc.cautiousSum);
  const genSum = parseDec(acc.generousSum);
  const cautExTop3Pos = sub(cautSum, sumDecList(acc.top3PosCaut));
  const cautExTop3Abs = sub(cautSum, sumDecList(acc.top3AbsCaut));
  const genExTop3Pos = sub(genSum, sumDecList(acc.top3PosGen));
  const genExTop3Abs = sub(genSum, sumDecList(acc.top3AbsGen));

  const hurtMedUsdCaut =
    acc.hurtCautious > 0 ? histogramQuantile(acc.hurtUsdCautHist, 0.5, (b) => binMidForEdges(b, HURT_USD_EDGES, 300_000)) : 0;
  const hurtP90UsdCaut =
    acc.hurtCautious > 0 ? histogramQuantile(acc.hurtUsdCautHist, 0.9, (b) => binMidForEdges(b, HURT_USD_EDGES, 300_000)) : 0;
  const hurtMedPctCaut =
    acc.hurtCautious > 0 ? histogramQuantile(acc.hurtPctCautHist, 0.5, (b) => binMidForEdges(b, HURT_PCT_EDGES, 250)) : 0;
  const hurtMedUsdGen =
    acc.hurtGenerous > 0 ? histogramQuantile(acc.hurtUsdGenHist, 0.5, (b) => binMidForEdges(b, HURT_USD_EDGES, 300_000)) : 0;
  const hurtMedPctGen =
    acc.hurtGenerous > 0 ? histogramQuantile(acc.hurtPctGenHist, 0.5, (b) => binMidForEdges(b, HURT_PCT_EDGES, 250)) : 0;
  const hurtNotRuinedMedUsdCaut =
    acc.hurtNotRuinedCountCaut > 0
      ? histogramQuantile(acc.hurtNotRuinedUsdCautHist, 0.5, (b) => binMidForEdges(b, HURT_USD_EDGES, 300_000))
      : 0;
  const hurtNotRuinedMedPctCaut =
    acc.hurtNotRuinedCountCaut > 0
      ? histogramQuantile(acc.hurtNotRuinedPctCautHist, 0.5, (b) => binMidForEdges(b, HURT_PCT_EDGES, 250))
      : 0;

  const speaksPerMonth = acc.totalAccountMonths > 0 ? acc.totalSpokenCautious / acc.totalAccountMonths : 0;
  const medMonth30d = histogramQuantile(acc.month30dHist, 0.5, monthMidOf);

  return {
    cautSum,
    genSum,
    cautExTop3Pos,
    cautExTop3Abs,
    genExTop3Pos,
    genExTop3Abs,
    hurtMedUsdCaut,
    hurtP90UsdCaut,
    hurtMedPctCaut,
    hurtMedUsdGen,
    hurtMedPctGen,
    hurtNotRuinedMedUsdCaut,
    hurtNotRuinedMedPctCaut,
    speaksPerMonth,
    medMonth30d,
  };
}

function fmtPct(num, den) {
  if (!den) return '0.0%';
  return `${((num / den) * 100).toFixed(1)}%`;
}

function fmtUsdNum(v) {
  if (!Number.isFinite(v) || v <= 0) return '$0';
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

/** Pick best arm in a group strictly on TRAIN split (highest cautious helped-to-hurt net, tie-break ex-top-3 cautious $). */
function pickTrainWinner(trainSplit, group) {
  const candidates = SETTLE_THREE_ARMS.filter((a) => a.group === group);
  let best = candidates[0];
  for (let i = 1; i < candidates.length; i += 1) {
    const a = trainSplit.arms[candidates[i].id];
    const b = trainSplit.arms[best.id];
    const sa = summarizeArm(a);
    const sb = summarizeArm(b);
    const scoreA = a.helpedCautious - a.hurtCautious;
    const scoreB = b.helpedCautious - b.hurtCautious;
    if (scoreA > scoreB || (scoreA === scoreB && sa.cautExTop3Pos > sb.cautExTop3Pos)) {
      best = candidates[i];
    }
  }
  return best?.id ?? null;
}

/** Render complete verification & decision report from merged shard rollups. */
export function renderSettleThreeMarkdown(merged) {
  const tr = merged.train;
  const ho = merged.holdout;

  const trainPicks = {
    s7_ungated: pickTrainWinner(tr, 's7_ungated'),
    s7_wd_liq: pickTrainWinner(tr, 's7_wd_liq'),
    next_clip: pickTrainWinner(tr, 'next_clip'),
    stop_ratchet: pickTrainWinner(tr, 'stop_ratchet'),
    stop_ratchet_fine: pickTrainWinner(tr, 'stop_ratchet_fine'),
  };

  const lines = [
    '# Settling Run Report — S7 Exact Button, Ruin Promise, Next Clip & Stop Ratchet',
    '',
    `- **Cohort:** **${merged.totalAccounts}** real hand-traded Hyperliquid accounts (**${tr.accounts}** train / **${ho.accounts}** unseen holdout; **${merged.shardsMerged ?? 1}** shards; **${merged.cohort.accounts30dPlus}** with >= 30d history).`,
    `- **Exact zero-trigger identity check:** \`zeroTriggerDriftCount = ${merged.zeroTriggerDriftCount}\`.`,
    `- **Train-locked winners (read ONCE on holdout):** S7 ungated = \`${trainPicks.s7_ungated}\`, S7 gated (\`wd_liq\`) = \`${trainPicks.s7_wd_liq}\`, Next Clip = \`${trainPicks.next_clip}\`, Stop Ratchet = \`${trainPicks.stop_ratchet}\`, Stop Ratchet fine-only = \`${trainPicks.stop_ratchet_fine}\`.`,
    '',
  ];

  const renderSplitTables = (title, sp) => {
    const b = sp.baseline;
    lines.push(`## ${title} (n = ${sp.accounts})`);
    lines.push('');
    lines.push(
      `**Baseline (no intervention):** Forced close (liquidated) = **${b.hadForcedClose}/${sp.accounts} (${fmtPct(b.hadForcedClose, sp.accounts)})**, ` +
        `>50% single-day settled loss = **${b.lostHalfSettled}/${sp.accounts} (${fmtPct(b.lostHalfSettled, sp.accounts)})**, ` +
        `**Ruined (either)** = **${b.ruinedSettled}/${sp.accounts} (${fmtPct(b.ruinedSettled, sp.accounts)})** ` +
        `(Intraday incl. unrealized dips: ${b.ruinedIntraday}/${sp.accounts} = ${fmtPct(b.ruinedIntraday, sp.accounts)}).`,
    );
    lines.push('');
    lines.push('### Points 1 & 2 — S7 Exact Button vs Wider Coin-Scaled & 8% Entry Stops');
    lines.push('');
    lines.push(
      '| Arm | Speaks/mo | Helped / Hurt (Caut) | Helped / Hurt (Gen) | Net Caut $ | Net Caut ex-Top3Pos | Net Caut ex-Top3Abs | Net Gen $ | Ruined (w/ Stop vs Base) | Forced Close (w/ vs Base) | >50% Day (w/ vs Base) | Saved / New Ruin | Median Hurt Paid (Caut) |',
    );
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

    for (const spec of SETTLE_THREE_ARMS.filter((x) => x.kind === 's7')) {
      const a = sp.arms[spec.id];
      const s = summarizeArm(a);
      const rc = a.ruinCaut;
      lines.push(
        `| \`${spec.id}\` | ${s.speaksPerMonth.toFixed(1)} | ${a.helpedCautious} / ${a.hurtCautious} | ${a.helpedGenerous} / ${a.hurtGenerous} | ${formatUsd(s.cautSum)} | ${formatUsd(s.cautExTop3Pos)} | ${formatUsd(s.cautExTop3Abs)} | ${formatUsd(s.genSum)} | ${rc.ruinedSettled} vs ${b.ruinedSettled} | ${rc.hadForcedClose} vs ${b.hadForcedClose} | ${rc.lostHalfSettled} vs ${b.lostHalfSettled} | +${rc.savedFromRuinedSettled} / -${rc.newlyRuinedSettled} | ${fmtUsdNum(s.hurtMedUsdCaut)} (${s.hurtMedPctCaut.toFixed(1)}% cap) |`,
      );
    }
    lines.push('');
    lines.push('### Point 3 — Next Clip & Stop Ratchet (Exact Account-Level Carry-Forward, Live Open Size)');
    lines.push('');
    lines.push(
      '| Arm | Accts Spoken | Helped / Hurt (Caut) | Helped / Hurt (Gen) | Net Caut $ | Net Caut ex-Top3Pos | Net Caut ex-Top3Abs | Net Gen $ | Net Gen ex-Top3Pos | Ruined (w/ vs Base) | Median Hurt Paid (Caut) |',
    );
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');

    for (const spec of SETTLE_THREE_ARMS.filter((x) => x.kind !== 's7')) {
      const a = sp.arms[spec.id];
      const s = summarizeArm(a);
      const rc = a.ruinCaut;
      lines.push(
        `| \`${spec.id}\` | ${a.accountsSpokenCautious} | ${a.helpedCautious} / ${a.hurtCautious} | ${a.helpedGenerous} / ${a.hurtGenerous} | ${formatUsd(s.cautSum)} | ${formatUsd(s.cautExTop3Pos)} | ${formatUsd(s.cautExTop3Abs)} | ${formatUsd(s.genSum)} | ${formatUsd(s.genExTop3Pos)} | ${rc.ruinedSettled} vs ${b.ruinedSettled} | ${fmtUsdNum(s.hurtMedUsdCaut)} (${s.hurtMedPctCaut.toFixed(1)}% cap) |`,
      );
    }
    lines.push('');
    lines.push('#### Stop Ratchet Candle-Resolution Honesty Check');
    lines.push('');
    lines.push(
      '| Arm | Caut Triggers | Fine (`5m`/`15m`) | Coarse (`1h`/`1d`) | Ambiguous Bar Triggers | On Fill | Gen Triggers (Fine / Coarse) |',
    );
    lines.push('|---|---:|---:|---:|---:|---:|---:|');
    for (const spec of SETTLE_THREE_ARMS.filter((x) => x.kind === 'stop_ratchet')) {
      const r = sp.arms[spec.id].ratchet;
      lines.push(
        `| \`${spec.id}\` | ${r.triggersTotal} | ${r.triggersFine} (${fmtPct(r.triggersFine, r.triggersTotal)}) | ${r.triggersCoarse} (${fmtPct(r.triggersCoarse, r.triggersTotal)}) | ${r.triggersAmbiguous} (${fmtPct(r.triggersAmbiguous, r.triggersTotal)}) | ${r.triggersOnFill} | ${r.genTriggersTotal} (${r.genTriggersFine} / ${r.genTriggersCoarse}) |`,
      );
    }
    lines.push('');
  };

  renderSplitTables('UNSEEN HOLDOUT', ho);
  renderSplitTables('TRAIN SPLIT (Selection Only)', tr);

  return lines.join('\n');
}
