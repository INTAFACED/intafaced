/**
 * Zero-per-person-row shard rollup aggregator & Markdown reporter for `cut-vs-stop.mjs`.
 *
 * Folds every account and every isolated same-moment episode IN MEMORY into strictly
 * additive counters and coarse frequency histograms — ZERO per-person rows ever hit disk.
 */
import { add, formatDec, formatUsd, parseDec, sub, ZERO } from './money.mjs';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';
import { ACCOUNT_ARM_SPECS, CUT_BASES, REGIME_KEYS } from './cut-vs-stop.mjs';
import { histogramQuantile } from './shard-rollup.mjs';

const FIRES20_BINS = 42;
const MONTH_BINS = 62;

function fires20BinOf(v) {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v > 2.0) return FIRES20_BINS - 1;
  return Math.min(FIRES20_BINS - 2, Math.max(1, Math.ceil(v / 0.05)));
}

function fires20MidOf(bin) {
  if (bin <= 0) return 0;
  if (bin >= FIRES20_BINS - 1) return 2.5;
  return (bin - 0.5) * 0.05;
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

function emptyArmAcc() {
  return {
    accounts: 0,
    accountsSpoken: 0,
    totalSpoken: 0,
    totalOrders: 0,
    totalAccountMonths: 0,
    stopUnplaceableCount: 0,
    stopsHit: 0,
    trueLiqRescues: 0,
    cautiousSum: '0',
    generousSum: '0',
    helpedCautious: 0,
    hurtCautious: 0,
    neutralCautious: 0,
    helpedGenerous: 0,
    hurtGenerous: 0,
    neutralGenerous: 0,
    fires20Hist: Array.from({ length: FIRES20_BINS }, () => 0),
    month30dHist: Array.from({ length: MONTH_BINS }, () => 0),
  };
}

function emptyPairAcc() {
  return {
    cautiousDiff: '0',
    generousDiff: '0',
    cutWinsCautious: 0,
    stopWinsCautious: 0,
    tiesCautious: 0,
    cutWinsGenerous: 0,
    stopWinsGenerous: 0,
    tiesGenerous: 0,
  };
}

function emptyRegimeAcc() {
  return {
    episodes: 0,
    accountsWithEpisode: 0,
    cutCautSum: '0',
    cutGenSum: '0',
    s3CautSum: '0',
    s3GenSum: '0',
    s5CautSum: '0',
    s5GenSum: '0',
    s8CautSum: '0',
    s8GenSum: '0',
    s3sCautSum: '0',
    s3sGenSum: '0',
    cutH_c: 0,
    cutX_c: 0,
    s3H_c: 0,
    s3X_c: 0,
    s5H_c: 0,
    s5X_c: 0,
    s8H_c: 0,
    s8X_c: 0,
    cutVsS3: emptyPairAcc(),
    cutVsS5: emptyPairAcc(),
    cutVsS8: emptyPairAcc(),
    cutVsS3s: emptyPairAcc(),
  };
}

const ACCOUNT_PAIRS = [
  ...CUT_BASES.flatMap((b) => [
    { pairId: `${b}__cut_vs_stop_app3`, a: `${b}__cut`, b: `${b}__stop_app3` },
    { pairId: `${b}__cut_vs_stop_5pct`, a: `${b}__cut`, b: `${b}__stop_5pct` },
    { pairId: `${b}__cut_vs_stop_8pct`, a: `${b}__cut`, b: `${b}__stop_8pct` },
  ]),
  { pairId: 'worst-day__cut_vs_stop_app3_single', a: 'worst-day__cut', b: 'worst-day__stop_app3_single' },
  { pairId: 'gate_multi_same_way__cut_vs_app3', a: 'gate_multi_same_way__cut', b: 'gate_multi_same_way__stop_app3' },
  { pairId: 'gate_multi_same_way__cut_vs_8pct', a: 'gate_multi_same_way__cut', b: 'gate_multi_same_way__stop_8pct' },
  { pairId: 'gate_multi_hedged__cut_vs_app3', a: 'gate_multi_hedged__cut', b: 'gate_multi_hedged__stop_app3' },
  { pairId: 'gate_multi_hedged__cut_vs_8pct', a: 'gate_multi_hedged__cut', b: 'gate_multi_hedged__stop_8pct' },
  { pairId: 'gate_multi_any__cut_vs_app3', a: 'gate_multi_any__cut', b: 'gate_multi_any__stop_app3' },
  { pairId: 'gate_multi_any__cut_vs_8pct', a: 'gate_multi_any__cut', b: 'gate_multi_any__stop_8pct' },
  { pairId: 'gate_near_liq_lt5__cut_vs_app3', a: 'gate_near_liq_lt5__cut', b: 'gate_near_liq_lt5__stop_app3' },
  { pairId: 'gate_near_liq_lt5__cut_vs_8pct', a: 'gate_near_liq_lt5__cut', b: 'gate_near_liq_lt5__stop_8pct' },
  { pairId: 'gate_pool_cut__cut_vs_app3', a: 'gate_pool_cut__cut', b: 'gate_pool_cut__stop_app3' },
  { pairId: 'gate_pool_cut__cut_vs_8pct', a: 'gate_pool_cut__cut', b: 'gate_pool_cut__stop_8pct' },
];

function emptySplitAcc() {
  const arms = {};
  const armsLiq = {};
  const armsSurv = {};
  for (let i = 0; i < ACCOUNT_ARM_SPECS.length; i += 1) {
    const id = ACCOUNT_ARM_SPECS[i].id;
    arms[id] = emptyArmAcc();
    armsLiq[id] = emptyArmAcc();
    armsSurv[id] = emptyArmAcc();
  }
  const pairs = {};
  const pairsLiq = {};
  const pairsSurv = {};
  for (let i = 0; i < ACCOUNT_PAIRS.length; i += 1) {
    const k = ACCOUNT_PAIRS[i].pairId;
    pairs[k] = emptyPairAcc();
    pairsLiq[k] = emptyPairAcc();
    pairsSurv[k] = emptyPairAcc();
  }
  const regimesByBasis = {};
  for (let i = 0; i < CUT_BASES.length; i += 1) {
    const b = CUT_BASES[i];
    regimesByBasis[b] = {};
    for (let r = 0; r < REGIME_KEYS.length; r += 1) {
      regimesByBasis[b][REGIME_KEYS[r]] = emptyRegimeAcc();
    }
  }
  return {
    accounts: 0,
    liquidatedAccounts: 0,
    nonLiquidatedAccounts: 0,
    arms,
    armsLiq,
    armsSurv,
    pairs,
    pairsLiq,
    pairsSurv,
    regimesByBasis,
  };
}

export function createCutVsStopRollup({ shardIndex = 1, shardTotal = 1 } = {}) {
  return {
    kind: 'cut_vs_stop_rollup_v1',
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

function foldArm(acc, row, totalOrders, rollup) {
  if (!row) return;
  acc.accounts += 1;
  const spoken = Number(row.spokenCount ?? 0);
  const spanDays = Number(row.spanDays ?? 1);
  const spanMonths = Number(row.spanMonths ?? spanDays / 30);
  if (spoken > 0) acc.accountsSpoken += 1;
  acc.totalSpoken += spoken;
  acc.totalOrders += Number(totalOrders ?? 0);
  acc.totalAccountMonths += spanMonths;
  acc.stopUnplaceableCount += row.stopUnplaceableCount ?? 0;
  acc.stopsHit += row.stopsHit ?? 0;
  acc.trueLiqRescues += row.trueLiqRescues ?? 0;

  const c = row.cautiousDeltaBig !== undefined ? row.cautiousDeltaBig : parseDec(row.cautiousDelta ?? '0');
  const g = row.generousDeltaBig !== undefined ? row.generousDeltaBig : parseDec(row.generousDelta ?? '0');
  if (rollup && spoken === 0 && (c !== ZERO || g !== ZERO)) {
    rollup.zeroTriggerDriftCount += 1;
  }
  acc.cautiousSum = addDecStr(acc.cautiousSum, c);
  acc.generousSum = addDecStr(acc.generousSum, g);
  if (c > ZERO) acc.helpedCautious += 1;
  else if (c < ZERO) acc.hurtCautious += 1;
  else acc.neutralCautious += 1;
  if (g > ZERO) acc.helpedGenerous += 1;
  else if (g < ZERO) acc.hurtGenerous += 1;
  else acc.neutralGenerous += 1;

  acc.fires20Hist[fires20BinOf(Number(row.firesPerOrder ?? 0) * 20)] += 1;
  if (spanDays >= 30) acc.month30dHist[monthBinOf(spoken / spanMonths)] += 1;
}

function foldPairDiff(acc, ac, bc, ag, bg) {
  const dc = sub(ac, bc);
  const dg = sub(ag, bg);
  acc.cautiousDiff = addDecStr(acc.cautiousDiff, dc);
  acc.generousDiff = addDecStr(acc.generousDiff, dg);
  if (dc > ZERO) acc.cutWinsCautious += 1;
  else if (dc < ZERO) acc.stopWinsCautious += 1;
  else acc.tiesCautious += 1;
  if (dg > ZERO) acc.cutWinsGenerous += 1;
  else if (dg < ZERO) acc.stopWinsGenerous += 1;
  else acc.tiesGenerous += 1;
}

function foldEpisodesIntoRegimes(regimesMap, episodes) {
  if (!Array.isArray(episodes) || episodes.length === 0) return;
  const seenAccountRegimes = new Set();
  for (let i = 0; i < episodes.length; i += 1) {
    const ep = episodes[i];
    for (let t = 0; t < ep.regimes.length; t += 1) {
      const rk = ep.regimes[t];
      const acc = regimesMap[rk];
      if (!acc) continue;
      acc.episodes += 1;
      seenAccountRegimes.add(rk);
      acc.cutCautSum = addDecStr(acc.cutCautSum, ep.cutCaut);
      acc.cutGenSum = addDecStr(acc.cutGenSum, ep.cutGen);
      acc.s3CautSum = addDecStr(acc.s3CautSum, ep.s3Caut);
      acc.s3GenSum = addDecStr(acc.s3GenSum, ep.s3Gen);
      acc.s5CautSum = addDecStr(acc.s5CautSum, ep.s5Caut);
      acc.s5GenSum = addDecStr(acc.s5GenSum, ep.s5Gen);
      acc.s8CautSum = addDecStr(acc.s8CautSum, ep.s8Caut);
      acc.s8GenSum = addDecStr(acc.s8GenSum, ep.s8Gen);
      acc.s3sCautSum = addDecStr(acc.s3sCautSum, ep.s3sCaut);
      acc.s3sGenSum = addDecStr(acc.s3sGenSum, ep.s3sGen);
      if (ep.cutCaut > ZERO) acc.cutH_c += 1;
      else if (ep.cutCaut < ZERO) acc.cutX_c += 1;
      if (ep.s3Caut > ZERO) acc.s3H_c += 1;
      else if (ep.s3Caut < ZERO) acc.s3X_c += 1;
      if (ep.s5Caut > ZERO) acc.s5H_c += 1;
      else if (ep.s5Caut < ZERO) acc.s5X_c += 1;
      if (ep.s8Caut > ZERO) acc.s8H_c += 1;
      else if (ep.s8Caut < ZERO) acc.s8X_c += 1;
      foldPairDiff(acc.cutVsS3, ep.cutCaut, ep.s3Caut, ep.cutGen, ep.s3Gen);
      foldPairDiff(acc.cutVsS5, ep.cutCaut, ep.s5Caut, ep.cutGen, ep.s5Gen);
      foldPairDiff(acc.cutVsS8, ep.cutCaut, ep.s8Caut, ep.cutGen, ep.s8Gen);
      foldPairDiff(acc.cutVsS3s, ep.cutCaut, ep.s3sCaut, ep.cutGen, ep.s3sGen);
    }
  }
  for (const rk of seenAccountRegimes) {
    if (regimesMap[rk]) regimesMap[rk].accountsWithEpisode += 1;
  }
}

export function foldCutVsStopIntoRollup(rollup, item) {
  rollup.totalAccounts += 1;
  const { sizeBucket, fate, discoverySource, fillsTruncated, totalOrders, baselineLiquidations, cutVsStop } = item;
  const { arms, episodesByBasis } = cutVsStop;
  const sample = arms['worst-day__cut'] ?? Object.values(arms)[0];
  const spanDays = Number(sample?.spanDays ?? 1);
  const spanMonths = Number(sample?.spanMonths ?? spanDays / 30);

  rollup.cohort.byBucket[sizeBucket] = (rollup.cohort.byBucket[sizeBucket] ?? 0) + 1;
  rollup.cohort.byFate[fate] = (rollup.cohort.byFate[fate] ?? 0) + 1;
  const src = discoverySource ?? 'unknown';
  rollup.cohort.bySource[src] = (rollup.cohort.bySource[src] ?? 0) + 1;
  if (fillsTruncated) rollup.cohort.fillsTruncatedCount += 1;
  rollup.cohort.totalAccountMonths += spanMonths;
  if (spanDays >= 30) rollup.cohort.accounts30dPlus += 1;

  const stratum = `${sizeBucket}|${fate}`;
  const seq = (rollup._stratumSeq[stratum] ?? 0) + 1;
  rollup._stratumSeq[stratum] = seq;
  const isTrain = (seq + rollup.shardIndex) % 10 < 3;
  const split = isTrain ? rollup.train : rollup.holdout;
  split.accounts += 1;
  const isLiq = (baselineLiquidations ?? 0) > 0;
  if (isLiq) split.liquidatedAccounts += 1;
  else split.nonLiquidatedAccounts += 1;

  for (let i = 0; i < ACCOUNT_ARM_SPECS.length; i += 1) {
    const id = ACCOUNT_ARM_SPECS[i].id;
    const row = arms[id];
    foldArm(split.arms[id], row, totalOrders, rollup);
    foldArm(isLiq ? split.armsLiq[id] : split.armsSurv[id], row, totalOrders, null);
  }

  for (let i = 0; i < ACCOUNT_PAIRS.length; i += 1) {
    const p = ACCOUNT_PAIRS[i];
    const aRow = arms[p.a];
    const bRow = arms[p.b];
    if (!aRow || !bRow) continue;
    const ac = aRow.cautiousDeltaBig ?? parseDec(aRow.cautiousDelta ?? '0');
    const bc = bRow.cautiousDeltaBig ?? parseDec(bRow.cautiousDelta ?? '0');
    const ag = aRow.generousDeltaBig ?? parseDec(aRow.generousDelta ?? '0');
    const bg = bRow.generousDeltaBig ?? parseDec(bRow.generousDelta ?? '0');
    foldPairDiff(split.pairs[p.pairId], ac, bc, ag, bg);
    foldPairDiff(isLiq ? split.pairsLiq[p.pairId] : split.pairsSurv[p.pairId], ac, bc, ag, bg);
  }

  for (let i = 0; i < CUT_BASES.length; i += 1) {
    const b = CUT_BASES[i];
    foldEpisodesIntoRegimes(split.regimesByBasis[b], episodesByBasis[b]);
  }
}

export function finalizeCutVsStopRollup(rollup, { elapsedSec = 0, stats = null } = {}) {
  const { _stratumSeq, ...clean } = rollup;
  void _stratumSeq;
  const out = { ...clean, elapsedSec, stats };
  assertAnonymizedForPublicRepo(out, 'cut_vs_stop_rollup_v1');
  return out;
}

function mergeHist(dst, src) {
  for (let i = 0; i < dst.length; i += 1) dst[i] += src?.[i] ?? 0;
}

function mergeArm(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.accountsSpoken += src.accountsSpoken ?? 0;
  dst.totalSpoken += src.totalSpoken ?? 0;
  dst.totalOrders += src.totalOrders ?? 0;
  dst.totalAccountMonths += src.totalAccountMonths ?? 0;
  dst.stopUnplaceableCount += src.stopUnplaceableCount ?? 0;
  dst.stopsHit += src.stopsHit ?? 0;
  dst.trueLiqRescues += src.trueLiqRescues ?? 0;
  dst.cautiousSum = addDecStr(dst.cautiousSum, parseDec(src.cautiousSum ?? '0'));
  dst.generousSum = addDecStr(dst.generousSum, parseDec(src.generousSum ?? '0'));
  dst.helpedCautious += src.helpedCautious ?? 0;
  dst.hurtCautious += src.hurtCautious ?? 0;
  dst.neutralCautious += src.neutralCautious ?? 0;
  dst.helpedGenerous += src.helpedGenerous ?? 0;
  dst.hurtGenerous += src.hurtGenerous ?? 0;
  dst.neutralGenerous += src.neutralGenerous ?? 0;
  mergeHist(dst.fires20Hist, src.fires20Hist);
  mergeHist(dst.month30dHist, src.month30dHist);
}

function mergePair(dst, src) {
  if (!src) return;
  dst.cautiousDiff = addDecStr(dst.cautiousDiff, parseDec(src.cautiousDiff ?? '0'));
  dst.generousDiff = addDecStr(dst.generousDiff, parseDec(src.generousDiff ?? '0'));
  dst.cutWinsCautious += src.cutWinsCautious ?? 0;
  dst.stopWinsCautious += src.stopWinsCautious ?? 0;
  dst.tiesCautious += src.tiesCautious ?? 0;
  dst.cutWinsGenerous += src.cutWinsGenerous ?? 0;
  dst.stopWinsGenerous += src.stopWinsGenerous ?? 0;
  dst.tiesGenerous += src.tiesGenerous ?? 0;
}

function mergeRegime(dst, src) {
  if (!src) return;
  dst.episodes += src.episodes ?? 0;
  dst.accountsWithEpisode += src.accountsWithEpisode ?? 0;
  for (const field of [
    'cutCautSum',
    'cutGenSum',
    's3CautSum',
    's3GenSum',
    's5CautSum',
    's5GenSum',
    's8CautSum',
    's8GenSum',
    's3sCautSum',
    's3sGenSum',
  ]) {
    dst[field] = addDecStr(dst[field], parseDec(src[field] ?? '0'));
  }
  for (const field of ['cutH_c', 'cutX_c', 's3H_c', 's3X_c', 's5H_c', 's5X_c', 's8H_c', 's8X_c']) {
    dst[field] += src[field] ?? 0;
  }
  mergePair(dst.cutVsS3, src.cutVsS3);
  mergePair(dst.cutVsS5, src.cutVsS5);
  mergePair(dst.cutVsS8, src.cutVsS8);
  mergePair(dst.cutVsS3s, src.cutVsS3s);
}

function mergeSplit(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.liquidatedAccounts += src.liquidatedAccounts ?? 0;
  dst.nonLiquidatedAccounts += src.nonLiquidatedAccounts ?? 0;
  for (let i = 0; i < ACCOUNT_ARM_SPECS.length; i += 1) {
    const id = ACCOUNT_ARM_SPECS[i].id;
    mergeArm(dst.arms[id], src.arms?.[id]);
    mergeArm(dst.armsLiq[id], src.armsLiq?.[id]);
    mergeArm(dst.armsSurv[id], src.armsSurv?.[id]);
  }
  for (let i = 0; i < ACCOUNT_PAIRS.length; i += 1) {
    const k = ACCOUNT_PAIRS[i].pairId;
    mergePair(dst.pairs[k], src.pairs?.[k]);
    mergePair(dst.pairsLiq[k], src.pairsLiq?.[k]);
    mergePair(dst.pairsSurv[k], src.pairsSurv?.[k]);
  }
  for (let i = 0; i < CUT_BASES.length; i += 1) {
    const b = CUT_BASES[i];
    for (let r = 0; r < REGIME_KEYS.length; r += 1) {
      mergeRegime(dst.regimesByBasis[b][REGIME_KEYS[r]], src.regimesByBasis?.[b]?.[REGIME_KEYS[r]]);
    }
  }
}

function summarizeArm(acc) {
  const cBig = parseDec(acc.cautiousSum);
  const gBig = parseDec(acc.generousSum);
  const ratioC = acc.hurtCautious === 0 ? (acc.helpedCautious > 0 ? Infinity : 0) : acc.helpedCautious / acc.hurtCautious;
  const ratioG = acc.hurtGenerous === 0 ? (acc.helpedGenerous > 0 ? Infinity : 0) : acc.helpedGenerous / acc.hurtGenerous;
  return {
    accounts: acc.accounts,
    accountsSpoken: acc.accountsSpoken,
    spokenPct: acc.accounts > 0 ? Number(((acc.accountsSpoken / acc.accounts) * 100).toFixed(1)) : 0,
    totalSpoken: acc.totalSpoken,
    speaksPerMoPooled: acc.totalAccountMonths > 0 ? Number((acc.totalSpoken / acc.totalAccountMonths).toFixed(2)) : 0,
    medSpeaksPerMo30d: Number(histogramQuantile(acc.month30dHist, 0.5, monthMidOf).toFixed(2)),
    p90SpeaksPerMo30d: Number(histogramQuantile(acc.month30dHist, 0.9, monthMidOf).toFixed(1)),
    medFiresPer20Ord: Number(histogramQuantile(acc.fires20Hist, 0.5, fires20MidOf).toFixed(2)),
    helpedCautious: acc.helpedCautious,
    hurtCautious: acc.hurtCautious,
    neutralCautious: acc.neutralCautious,
    ratioCautious: Number.isFinite(ratioC) ? Number(ratioC.toFixed(2)) : 'inf',
    cautiousUsd: formatUsd(cBig),
    cautiousRaw: acc.cautiousSum,
    helpedGenerous: acc.helpedGenerous,
    hurtGenerous: acc.hurtGenerous,
    neutralGenerous: acc.neutralGenerous,
    ratioGenerous: Number.isFinite(ratioG) ? Number(ratioG.toFixed(2)) : 'inf',
    generousUsd: formatUsd(gBig),
    generousRaw: acc.generousSum,
    stopUnplaceableCount: acc.stopUnplaceableCount,
    stopsHit: acc.stopsHit,
    trueLiqRescues: acc.trueLiqRescues,
  };
}

function summarizePair(p) {
  return {
    cautiousDiffUsd: formatUsd(parseDec(p.cautiousDiff)),
    generousDiffUsd: formatUsd(parseDec(p.generousDiff)),
    cautiousDiffRaw: p.cautiousDiff,
    generousDiffRaw: p.generousDiff,
    cutWinsCautious: p.cutWinsCautious,
    stopWinsCautious: p.stopWinsCautious,
    tiesCautious: p.tiesCautious,
    cutWinsGenerous: p.cutWinsGenerous,
    stopWinsGenerous: p.stopWinsGenerous,
    tiesGenerous: p.tiesGenerous,
  };
}

function summarizeRegime(r) {
  return {
    episodes: r.episodes,
    accountsWithEpisode: r.accountsWithEpisode,
    cutCautUsd: formatUsd(parseDec(r.cutCautSum)),
    cutGenUsd: formatUsd(parseDec(r.cutGenSum)),
    s3CautUsd: formatUsd(parseDec(r.s3CautSum)),
    s3GenUsd: formatUsd(parseDec(r.s3GenSum)),
    s5CautUsd: formatUsd(parseDec(r.s5CautSum)),
    s5GenUsd: formatUsd(parseDec(r.s5GenSum)),
    s8CautUsd: formatUsd(parseDec(r.s8CautSum)),
    s8GenUsd: formatUsd(parseDec(r.s8GenSum)),
    s3sCautUsd: formatUsd(parseDec(r.s3sCautSum)),
    s3sGenUsd: formatUsd(parseDec(r.s3sGenSum)),
    cutH_c: r.cutH_c,
    cutX_c: r.cutX_c,
    s3H_c: r.s3H_c,
    s3X_c: r.s3X_c,
    s5H_c: r.s5H_c,
    s5X_c: r.s5X_c,
    s8H_c: r.s8H_c,
    s8X_c: r.s8X_c,
    cutVsS3: summarizePair(r.cutVsS3),
    cutVsS5: summarizePair(r.cutVsS5),
    cutVsS8: summarizePair(r.cutVsS8),
    cutVsS3s: summarizePair(r.cutVsS3s),
  };
}

export function buildReportFromCutVsStopRollups(rollups) {
  const merged = createCutVsStopRollup({ shardIndex: 0, shardTotal: rollups.length });
  const screening = { shardsMerged: rollups.length, candidatesTried: 0, humansAccepted: 0, botsExcluded: 0, errorsSkipped: 0 };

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
    mergeSplit(merged.train, r.train);
    mergeSplit(merged.holdout, r.holdout);
    if (r.stats) {
      screening.candidatesTried += r.stats.candidatesTried ?? 0;
      screening.humansAccepted += r.stats.humansAccepted ?? 0;
      screening.botsExcluded += r.stats.botsExcluded ?? 0;
      screening.errorsSkipped += r.stats.errorsSkipped ?? 0;
    }
  }

  const allSplit = emptySplitAcc();
  mergeSplit(allSplit, merged.train);
  mergeSplit(allSplit, merged.holdout);

  const summarizeSplit = (sp) => {
    const arms = {};
    const armsLiq = {};
    const armsSurv = {};
    for (const spec of ACCOUNT_ARM_SPECS) {
      arms[spec.id] = summarizeArm(sp.arms[spec.id]);
      armsLiq[spec.id] = summarizeArm(sp.armsLiq[spec.id]);
      armsSurv[spec.id] = summarizeArm(sp.armsSurv[spec.id]);
    }
    const pairs = {};
    const pairsLiq = {};
    const pairsSurv = {};
    for (const p of ACCOUNT_PAIRS) {
      pairs[p.pairId] = summarizePair(sp.pairs[p.pairId]);
      pairsLiq[p.pairId] = summarizePair(sp.pairsLiq[p.pairId]);
      pairsSurv[p.pairId] = summarizePair(sp.pairsSurv[p.pairId]);
    }
    const regimesByBasis = {};
    for (const b of CUT_BASES) {
      regimesByBasis[b] = {};
      for (const rk of REGIME_KEYS) regimesByBasis[b][rk] = summarizeRegime(sp.regimesByBasis[b][rk]);
    }
    return {
      accounts: sp.accounts,
      liquidatedAccounts: sp.liquidatedAccounts,
      nonLiquidatedAccounts: sp.nonLiquidatedAccounts,
      arms,
      armsLiq,
      armsSurv,
      pairs,
      pairsLiq,
      pairsSurv,
      regimesByBasis,
    };
  };

  const report = {
    kind: 'cut_vs_stop_report_v1',
    generatedAt: new Date().toISOString(),
    zeroTriggerDriftCount: merged.zeroTriggerDriftCount,
    screening,
    cohort: {
      totalAccounts: merged.totalAccounts,
      trainCount: merged.train.accounts,
      holdoutCount: merged.holdout.accounts,
      accounts30dPlus: merged.cohort.accounts30dPlus,
      totalAccountMonths: Number(merged.cohort.totalAccountMonths.toFixed(1)),
      byBucket: merged.cohort.byBucket,
      byFate: merged.cohort.byFate,
      bySource: merged.cohort.bySource,
      fillsTruncatedCount: merged.cohort.fillsTruncatedCount,
    },
    all: summarizeSplit(allSplit),
    train: summarizeSplit(merged.train),
    holdout: summarizeSplit(merged.holdout),
  };

  assertAnonymizedForPublicRepo(report, 'cut_vs_stop_report_v1');
  return report;
}

export function renderCutVsStopMarkdown(report) {
  const lines = [];
  const c = report.cohort;
  lines.push('# Same-Moment Paired Comparison: BEST CUT vs. Add a Stop (3% App, 5%, 8%)');
  lines.push('');
  lines.push(
    `- **Real hand-traded accounts:** **${c.totalAccounts}** (${c.trainCount} train / ${c.holdoutCount} unseen holdout; ${c.accounts30dPlus} with >=30d; ${c.totalAccountMonths} account-months)`,
  );
  lines.push(`- **Zero-trigger identity drift:** **${report.zeroTriggerDriftCount}** (must be 0)`);
  lines.push('');

  const addAccountSection = (label, sp) => {
    lines.push(
      `## Full-Account Carry-Forward (${label}: n=${sp.accounts}, liq=${sp.liquidatedAccounts}, surv=${sp.nonLiquidatedAccounts})`,
    );
    lines.push('');
    lines.push('| Arm | Speaks/mo | Med/mo | % Accts | Cautious (H:X:N, $) | Generous (H:X:N, $) | Rescues / StopsHit |');
    lines.push('|---|---:|---:|---:|---|---|---|');
    for (const spec of ACCOUNT_ARM_SPECS) {
      const a = sp.arms[spec.id];
      lines.push(
        `| \`${spec.id}\` | ${a.speaksPerMoPooled} | ${a.medSpeaksPerMo30d} | ${a.spokenPct}% | **${a.helpedCautious}:${a.hurtCautious}:${a.neutralCautious}** (${a.ratioCautious}×) ${a.cautiousUsd} | ${a.helpedGenerous}:${a.hurtGenerous}:${a.neutralGenerous} (${a.ratioGenerous}×) ${a.generousUsd} | rescues=${a.trueLiqRescues}, stops=${a.stopsHit}, unplaceable=${a.stopUnplaceableCount} |`,
      );
    }
    lines.push('');
    lines.push(`### Direct Paired Account-Level \`CUT minus STOP\` (${label})`);
    lines.push('');
    lines.push('| Pair | Cautious Diff ($) | Cut:Stop:Tie (Caut) | Generous Diff ($) | Cut:Stop:Tie (Gen) |');
    lines.push('|---|---:|---:|---:|---:|');
    for (const p of ACCOUNT_PAIRS) {
      const d = sp.pairs[p.pairId];
      lines.push(
        `| \`${p.pairId}\` | **${d.cautiousDiffUsd}** | ${d.cutWinsCautious}:${d.stopWinsCautious}:${d.tiesCautious} | **${d.generousDiffUsd}** | ${d.cutWinsGenerous}:${d.stopWinsGenerous}:${d.tiesGenerous} |`,
      );
    }
    lines.push('');
  };

  addAccountSection('ALL', report.all);
  addAccountSection('UNSEEN HOLDOUT', report.holdout);

  for (const basis of CUT_BASES) {
    lines.push(`## Exact Same-Moment Isolated Episodes by Regime — \`${basis}\` (ALL)`);
    lines.push('');
    lines.push(
      '| Regime | Episodes (Accts) | Cut Caut ($) | Stop3% Caut ($) | Stop5% Caut ($) | Stop8% Caut ($) | Cut − Stop3% (Caut / Gen, W:L) | Cut − Stop8% (Caut / Gen, W:L) |',
    );
    lines.push('|---|---:|---:|---:|---:|---:|---|---|');
    for (const rk of REGIME_KEYS) {
      const r = report.all.regimesByBasis[basis][rk];
      lines.push(
        `| \`${rk}\` | ${r.episodes} (${r.accountsWithEpisode}) | ${r.cutCautUsd} (${r.cutH_c}:${r.cutX_c}) | ${r.s3CautUsd} (${r.s3H_c}:${r.s3X_c}) | ${r.s5CautUsd} (${r.s5H_c}:${r.s5X_c}) | ${r.s8CautUsd} (${r.s8H_c}:${r.s8X_c}) | **${r.cutVsS3.cautiousDiffUsd}** / ${r.cutVsS3.generousDiffUsd} (${r.cutVsS3.cutWinsCautious}:${r.cutVsS3.stopWinsCautious}) | **${r.cutVsS8.cautiousDiffUsd}** / ${r.cutVsS8.generousDiffUsd} (${r.cutVsS8.cutWinsCautious}:${r.cutVsS8.stopWinsCautious}) |`,
      );
    }
    lines.push('');
  }

  return lines.join('\n');
}
