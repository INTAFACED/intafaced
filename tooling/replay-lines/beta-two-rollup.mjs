/**
 * Zero-per-person-row shard rollup aggregator & Markdown reporter for `beta-two.mjs`.
 *
 * Folds each evaluated real account IN MEMORY into strictly additive counters and coarse
 * frequency histograms — ZERO per-person rows, wallet addresses, tx hashes, or exact
 * per-account figures ever leave runner memory.
 */
import { add, formatDec, formatUsd, parseDec, sub, ZERO } from './money.mjs';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';
import { BETA_TWO_VARIANTS } from './beta-two.mjs';
import { histogramQuantile } from './shard-rollup.mjs';

// 42 bins for fires/20 orders: bin 0 = exact 0, bins 1..40 = (0..2.00] in 0.05 steps, bin 41 = >2.00
const FIRES20_BINS = 42;
// 62 bins for speaks/month (30d): bin 0 = 0, bins 1..20 = (0..10] in 0.5 steps, bins 21..40 = (10..50] in 2.0 steps, bins 41..60 = (50..250] in 10 steps, bin 61 = >250
const MONTH_BINS = 62;
// 26 bins for account span days: 15-day steps from 0..375+
const SPAN_BINS = 26;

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

function spanBinOf(days) {
  if (!Number.isFinite(days) || days <= 0) return 0;
  return Math.min(SPAN_BINS - 1, Math.floor(days / 15));
}

function spanMidOf(bin) {
  return (bin + 0.5) * 15;
}

function addDecStr(aStr, bBig) {
  return formatDec(add(parseDec(aStr), bBig));
}

function emptyVariantAcc() {
  return {
    accounts: 0,
    accountsSpoken: 0,
    accounts30dPlus: 0,
    accounts7dPlus: 0,
    totalSpoken: 0,
    totalDistinctEpisodes: 0,
    totalOrders: 0,
    totalAccountMonths: 0,
    totalSpoken30dPlus: 0,
    totalAccountMonths30dPlus: 0,
    cautiousSum: '0',
    generousSum: '0',
    helpedCautious: 0,
    hurtCautious: 0,
    neutralCautious: 0,
    helpedGenerous: 0,
    hurtGenerous: 0,
    neutralGenerous: 0,
    // Sentence 1 specific
    totalProvablyUnprotected: 0,
    realWorstDayFires: 0,
    fallback10PctFires: 0,
    stopsHit: 0,
    // Sentence 2 specific
    singlePosFires: 0,
    multiPosFires: 0,
    partialCutFires: 0,
    fullCloseSnapFires: 0,
    uniformPoolFires: 0,
    unknownChecks: 0,
    trueLiqRescues: 0,
    // Histograms
    fires20Hist: Array.from({ length: FIRES20_BINS }, () => 0),
    monthAllHist: Array.from({ length: MONTH_BINS }, () => 0),
    month30dHist: Array.from({ length: MONTH_BINS }, () => 0),
    epMonth30dHist: Array.from({ length: MONTH_BINS }, () => 0),
  };
}

function emptyPairAcc() {
  return {
    cautiousDiff: '0',
    generousDiff: '0',
    aWinsCautious: 0,
    bWinsCautious: 0,
    tiesCautious: 0,
  };
}

function emptySplitAcc() {
  const variants = {};
  const variantsLiq = {};
  const variantsSurv = {};
  for (let i = 0; i < BETA_TWO_VARIANTS.length; i += 1) {
    const id = BETA_TWO_VARIANTS[i].id;
    variants[id] = emptyVariantAcc();
    variantsLiq[id] = emptyVariantAcc();
    variantsSurv[id] = emptyVariantAcc();
  }
  return {
    accounts: 0,
    liquidatedAccounts: 0,
    nonLiquidatedAccounts: 0,
    variants,
    variantsLiq,
    variantsSurv,
    pairs: {
      worstDay_vs_worstWeek: emptyPairAcc(),
      worstDay_vs_ordinaryWeek: emptyPairAcc(),
      worstWeek_vs_ordinaryWeek: emptyPairAcc(),
      worstDayEp_vs_worstWeekEp: emptyPairAcc(),
    },
  };
}

export function createBetaTwoRollup({ shardIndex = 1, shardTotal = 1 } = {}) {
  return {
    kind: 'beta_two_rollup_v1',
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
      totalAccountMonths: 0,
      accounts30dPlus: 0,
      spanDaysHist: Array.from({ length: SPAN_BINS }, () => 0),
    },
    train: emptySplitAcc(),
    holdout: emptySplitAcc(),
    _stratumSeq: {},
  };
}

function foldVariant(acc, row, totalOrders, rollup) {
  if (!row) return;
  acc.accounts += 1;
  const spoken = Number(row.spokenCount ?? 0);
  const episodes = Number(row.distinctEpisodes ?? spoken);
  const spanDays = Number(row.spanDays ?? 1);
  const spanMonths = Number(row.spanMonths ?? spanDays / 30);

  if (spoken > 0) acc.accountsSpoken += 1;
  acc.totalSpoken += spoken;
  acc.totalDistinctEpisodes += episodes;
  acc.totalOrders += Number(totalOrders ?? 0);
  acc.totalAccountMonths += spanMonths;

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

  acc.totalProvablyUnprotected += row.spokenProvablyUnprotected ?? 0;
  acc.realWorstDayFires += row.realWorstDayFires ?? 0;
  acc.fallback10PctFires += row.fallback10PctFires ?? 0;
  acc.stopsHit += row.stopsHit ?? 0;
  acc.singlePosFires += row.singlePosFires ?? 0;
  acc.multiPosFires += row.multiPosFires ?? 0;
  acc.partialCutFires += row.partialCutFires ?? 0;
  acc.fullCloseSnapFires += row.fullCloseSnapFires ?? 0;
  acc.uniformPoolFires += row.uniformPoolFires ?? 0;
  acc.unknownChecks += row.unknownChecks ?? 0;
  acc.trueLiqRescues += row.trueLiqRescues ?? 0;

  acc.fires20Hist[fires20BinOf(Number(row.firesPerOrder ?? 0) * 20)] += 1;
  if (spanDays >= 7) {
    acc.accounts7dPlus += 1;
    acc.monthAllHist[monthBinOf(spoken / spanMonths)] += 1;
  }
  if (spanDays >= 30) {
    acc.accounts30dPlus += 1;
    acc.totalSpoken30dPlus += spoken;
    acc.totalAccountMonths30dPlus += spanMonths;
    acc.month30dHist[monthBinOf(spoken / spanMonths)] += 1;
    acc.epMonth30dHist[monthBinOf(episodes / spanMonths)] += 1;
  }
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
  if (dc > ZERO) acc.aWinsCautious += 1;
  else if (dc < ZERO) acc.bWinsCautious += 1;
  else acc.tiesCautious += 1;
}

export function foldBetaTwoIntoRollup(rollup, item) {
  rollup.totalAccounts += 1;
  const { sizeBucket, fate, discoverySource, fillsTruncated, totalOrders, liveSnapshot, baselineLiquidations, betaTwo } = item;
  const sampleRow = betaTwo?.no_stop_prod_all ?? Object.values(betaTwo ?? {})[0];
  const spanDays = Number(sampleRow?.spanDays ?? 1);
  const spanMonths = Number(sampleRow?.spanMonths ?? spanDays / 30);

  rollup.cohort.byBucket[sizeBucket] = (rollup.cohort.byBucket[sizeBucket] ?? 0) + 1;
  rollup.cohort.byFate[fate] = (rollup.cohort.byFate[fate] ?? 0) + 1;
  const src = discoverySource ?? 'unknown';
  rollup.cohort.bySource[src] = (rollup.cohort.bySource[src] ?? 0) + 1;
  if (fillsTruncated) rollup.cohort.fillsTruncatedCount += 1;
  if (liveSnapshot) {
    rollup.cohort.liveOpenPositionsObserved += liveSnapshot.openPositions ?? 0;
    rollup.cohort.liveOpenPositionsWithoutStop += liveSnapshot.withoutStop ?? 0;
  }
  rollup.cohort.totalAccountMonths += spanMonths;
  if (spanDays >= 30) rollup.cohort.accounts30dPlus += 1;
  rollup.cohort.spanDaysHist[spanBinOf(spanDays)] += 1;

  const stratum = `${sizeBucket}|${fate}`;
  const seq = (rollup._stratumSeq[stratum] ?? 0) + 1;
  rollup._stratumSeq[stratum] = seq;
  const isTrain = (seq + rollup.shardIndex) % 10 < 3; // Stratified 30% train / 70% holdout
  const split = isTrain ? rollup.train : rollup.holdout;
  split.accounts += 1;
  const isLiq = (baselineLiquidations ?? 0) > 0;
  if (isLiq) split.liquidatedAccounts += 1;
  else split.nonLiquidatedAccounts += 1;

  for (let i = 0; i < BETA_TWO_VARIANTS.length; i += 1) {
    const id = BETA_TWO_VARIANTS[i].id;
    const row = betaTwo?.[id];
    foldVariant(split.variants[id], row, totalOrders, rollup);
    foldVariant(isLiq ? split.variantsLiq[id] : split.variantsSurv[id], row, totalOrders, null);
  }

  foldPair(split.pairs.worstDay_vs_worstWeek, betaTwo?.bestcut_worst_day_exact, betaTwo?.bestcut_worst_week_exact);
  foldPair(split.pairs.worstDay_vs_ordinaryWeek, betaTwo?.bestcut_worst_day_exact, betaTwo?.bestcut_ordinary_week_exact);
  foldPair(split.pairs.worstWeek_vs_ordinaryWeek, betaTwo?.bestcut_worst_week_exact, betaTwo?.bestcut_ordinary_week_exact);
  foldPair(split.pairs.worstDayEp_vs_worstWeekEp, betaTwo?.bestcut_worst_day_episode, betaTwo?.bestcut_worst_week_episode);
}

export function finalizeBetaTwoRollup(rollup, { elapsedSec = 0, stats = null } = {}) {
  const { _stratumSeq, ...clean } = rollup;
  void _stratumSeq;
  const out = { ...clean, elapsedSec, stats };
  assertAnonymizedForPublicRepo(out, 'beta_two_rollup_v1');
  return out;
}

function mergeHist(dst, src) {
  for (let i = 0; i < dst.length; i += 1) dst[i] += src?.[i] ?? 0;
}

function mergeVariant(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.accountsSpoken += src.accountsSpoken ?? 0;
  dst.accounts30dPlus += src.accounts30dPlus ?? 0;
  dst.accounts7dPlus += src.accounts7dPlus ?? 0;
  dst.totalSpoken += src.totalSpoken ?? 0;
  dst.totalDistinctEpisodes += src.totalDistinctEpisodes ?? 0;
  dst.totalOrders += src.totalOrders ?? 0;
  dst.totalAccountMonths += src.totalAccountMonths ?? 0;
  dst.totalSpoken30dPlus += src.totalSpoken30dPlus ?? 0;
  dst.totalAccountMonths30dPlus += src.totalAccountMonths30dPlus ?? 0;
  dst.cautiousSum = addDecStr(dst.cautiousSum, parseDec(src.cautiousSum ?? '0'));
  dst.generousSum = addDecStr(dst.generousSum, parseDec(src.generousSum ?? '0'));
  dst.helpedCautious += src.helpedCautious ?? 0;
  dst.hurtCautious += src.hurtCautious ?? 0;
  dst.neutralCautious += src.neutralCautious ?? 0;
  dst.helpedGenerous += src.helpedGenerous ?? 0;
  dst.hurtGenerous += src.hurtGenerous ?? 0;
  dst.neutralGenerous += src.neutralGenerous ?? 0;
  dst.totalProvablyUnprotected += src.totalProvablyUnprotected ?? 0;
  dst.realWorstDayFires += src.realWorstDayFires ?? 0;
  dst.fallback10PctFires += src.fallback10PctFires ?? 0;
  dst.stopsHit += src.stopsHit ?? 0;
  dst.singlePosFires += src.singlePosFires ?? 0;
  dst.multiPosFires += src.multiPosFires ?? 0;
  dst.partialCutFires += src.partialCutFires ?? 0;
  dst.fullCloseSnapFires += src.fullCloseSnapFires ?? 0;
  dst.uniformPoolFires += src.uniformPoolFires ?? 0;
  dst.unknownChecks += src.unknownChecks ?? 0;
  dst.trueLiqRescues += src.trueLiqRescues ?? 0;
  mergeHist(dst.fires20Hist, src.fires20Hist);
  mergeHist(dst.monthAllHist, src.monthAllHist);
  mergeHist(dst.month30dHist, src.month30dHist);
  mergeHist(dst.epMonth30dHist, src.epMonth30dHist);
}

function mergePair(dst, src) {
  if (!src) return;
  dst.cautiousDiff = addDecStr(dst.cautiousDiff, parseDec(src.cautiousDiff ?? '0'));
  dst.generousDiff = addDecStr(dst.generousDiff, parseDec(src.generousDiff ?? '0'));
  dst.aWinsCautious += src.aWinsCautious ?? 0;
  dst.bWinsCautious += src.bWinsCautious ?? 0;
  dst.tiesCautious += src.tiesCautious ?? 0;
}

function mergeSplit(dst, src) {
  if (!src) return;
  dst.accounts += src.accounts ?? 0;
  dst.liquidatedAccounts += src.liquidatedAccounts ?? 0;
  dst.nonLiquidatedAccounts += src.nonLiquidatedAccounts ?? 0;
  for (let i = 0; i < BETA_TWO_VARIANTS.length; i += 1) {
    const id = BETA_TWO_VARIANTS[i].id;
    mergeVariant(dst.variants[id], src.variants?.[id]);
    mergeVariant(dst.variantsLiq[id], src.variantsLiq?.[id]);
    mergeVariant(dst.variantsSurv[id], src.variantsSurv?.[id]);
  }
  for (const key of Object.keys(dst.pairs)) mergePair(dst.pairs[key], src.pairs?.[key]);
}

function summarizeVariant(acc) {
  const cBig = parseDec(acc.cautiousSum);
  const gBig = parseDec(acc.generousSum);
  const ratioC = acc.hurtCautious === 0 ? (acc.helpedCautious > 0 ? Infinity : 0) : acc.helpedCautious / acc.hurtCautious;
  const ratioG = acc.hurtGenerous === 0 ? (acc.helpedGenerous > 0 ? Infinity : 0) : acc.helpedGenerous / acc.hurtGenerous;
  return {
    accounts: acc.accounts,
    accountsSpoken: acc.accountsSpoken,
    spokenAccountShare: acc.accounts > 0 ? acc.accountsSpoken / acc.accounts : 0,
    totalSpoken: acc.totalSpoken,
    totalDistinctEpisodes: acc.totalDistinctEpisodes,
    totalOrders: acc.totalOrders,
    totalAccountMonths: Number(acc.totalAccountMonths.toFixed(2)),
    speaksPerAccountMonthPooled: acc.totalAccountMonths > 0 ? acc.totalSpoken / acc.totalAccountMonths : 0,
    episodesPerAccountMonthPooled: acc.totalAccountMonths > 0 ? acc.totalDistinctEpisodes / acc.totalAccountMonths : 0,
    speaksPerAccountMonth30dPooled: acc.totalAccountMonths30dPlus > 0 ? acc.totalSpoken30dPlus / acc.totalAccountMonths30dPlus : 0,
    medianSpeaksPerMonth30dPlus: histogramQuantile(acc.month30dHist, 0.5, monthMidOf),
    p90SpeaksPerMonth30dPlus: histogramQuantile(acc.month30dHist, 0.9, monthMidOf),
    medianEpisodesPerMonth30dPlus: histogramQuantile(acc.epMonth30dHist, 0.5, monthMidOf),
    medianSpeaksPerMonth7dPlus: histogramQuantile(acc.monthAllHist, 0.5, monthMidOf),
    medianFiresPer20Orders: histogramQuantile(acc.fires20Hist, 0.5, fires20MidOf),
    p90FiresPer20Orders: histogramQuantile(acc.fires20Hist, 0.9, fires20MidOf),
    meanFiresPer20Orders: acc.totalOrders > 0 ? (acc.totalSpoken / acc.totalOrders) * 20 : 0,
    helpedCautious: acc.helpedCautious,
    hurtCautious: acc.hurtCautious,
    neutralCautious: acc.neutralCautious,
    ratioCautious: Number.isFinite(ratioC) ? Number(ratioC.toFixed(2)) : 'inf',
    cautiousTotalUsd: acc.cautiousSum,
    cautiousTotalFormatted: formatUsd(cBig),
    helpedGenerous: acc.helpedGenerous,
    hurtGenerous: acc.hurtGenerous,
    neutralGenerous: acc.neutralGenerous,
    ratioGenerous: Number.isFinite(ratioG) ? Number(ratioG.toFixed(2)) : 'inf',
    generousTotalUsd: acc.generousSum,
    generousTotalFormatted: formatUsd(gBig),
    totalProvablyUnprotected: acc.totalProvablyUnprotected,
    realWorstDayFires: acc.realWorstDayFires,
    fallback10PctFires: acc.fallback10PctFires,
    stopsHit: acc.stopsHit,
    singlePosFires: acc.singlePosFires,
    multiPosFires: acc.multiPosFires,
    partialCutFires: acc.partialCutFires,
    fullCloseSnapFires: acc.fullCloseSnapFires,
    uniformPoolFires: acc.uniformPoolFires,
    unknownChecks: acc.unknownChecks,
    trueLiqRescues: acc.trueLiqRescues,
  };
}

/** Merge all `beta_two_rollup_v1` shards into the final report JSON + Markdown. */
export function buildReportFromBetaTwoRollups(rollups) {
  const merged = createBetaTwoRollup({ shardIndex: 0, shardTotal: rollups.length });
  const screening = {
    shardsMerged: rollups.length,
    candidatesTried: 0,
    humansAccepted: 0,
    botsExcluded: 0,
    vaultsExcluded: 0,
    insufficientExcluded: 0,
    errorsSkipped: 0,
  };

  for (let i = 0; i < rollups.length; i += 1) {
    const r = rollups[i];
    merged.totalAccounts += r.totalAccounts ?? 0;
    merged.zeroTriggerDriftCount += r.zeroTriggerDriftCount ?? 0;
    for (const [k, v] of Object.entries(r.cohort?.byBucket ?? {})) merged.cohort.byBucket[k] = (merged.cohort.byBucket[k] ?? 0) + v;
    for (const [k, v] of Object.entries(r.cohort?.byFate ?? {})) merged.cohort.byFate[k] = (merged.cohort.byFate[k] ?? 0) + v;
    for (const [k, v] of Object.entries(r.cohort?.bySource ?? {})) merged.cohort.bySource[k] = (merged.cohort.bySource[k] ?? 0) + v;
    merged.cohort.fillsTruncatedCount += r.cohort?.fillsTruncatedCount ?? 0;
    merged.cohort.liveOpenPositionsObserved += r.cohort?.liveOpenPositionsObserved ?? 0;
    merged.cohort.liveOpenPositionsWithoutStop += r.cohort?.liveOpenPositionsWithoutStop ?? 0;
    merged.cohort.totalAccountMonths += r.cohort?.totalAccountMonths ?? 0;
    merged.cohort.accounts30dPlus += r.cohort?.accounts30dPlus ?? 0;
    mergeHist(merged.cohort.spanDaysHist, r.cohort?.spanDaysHist);
    mergeSplit(merged.train, r.train);
    mergeSplit(merged.holdout, r.holdout);
    if (r.stats) {
      screening.candidatesTried += r.stats.candidatesTried ?? 0;
      screening.humansAccepted += r.stats.humansAccepted ?? 0;
      screening.botsExcluded += r.stats.botsExcluded ?? 0;
      screening.vaultsExcluded += r.stats.vaultsExcluded ?? 0;
      screening.insufficientExcluded += r.stats.insufficientExcluded ?? 0;
      screening.errorsSkipped += r.stats.errorsSkipped ?? 0;
    }
  }

  // Also build ALL (train + holdout combined) so SYSTEM can see both full sample and unseen holdout
  const allSplit = emptySplitAcc();
  mergeSplit(allSplit, merged.train);
  mergeSplit(allSplit, merged.holdout);

  const summarizeSplit = (sp) => {
    const variants = {};
    const variantsLiq = {};
    const variantsSurv = {};
    for (let i = 0; i < BETA_TWO_VARIANTS.length; i += 1) {
      const id = BETA_TWO_VARIANTS[i].id;
      variants[id] = summarizeVariant(sp.variants[id]);
      variantsLiq[id] = summarizeVariant(sp.variantsLiq[id]);
      variantsSurv[id] = summarizeVariant(sp.variantsSurv[id]);
    }
    return {
      accounts: sp.accounts,
      liquidatedAccounts: sp.liquidatedAccounts,
      nonLiquidatedAccounts: sp.nonLiquidatedAccounts,
      variants,
      variantsLiq,
      variantsSurv,
      pairs: sp.pairs,
    };
  };

  const report = {
    kind: 'beta_two_report_v1',
    generatedAt: new Date().toISOString(),
    zeroTriggerDriftCount: merged.zeroTriggerDriftCount,
    screening,
    cohort: {
      totalAccounts: merged.totalAccounts,
      trainCount: merged.train.accounts,
      holdoutCount: merged.holdout.accounts,
      accounts30dPlus: merged.cohort.accounts30dPlus,
      totalAccountMonths: Number(merged.cohort.totalAccountMonths.toFixed(1)),
      medianSpanDays: Math.round(histogramQuantile(merged.cohort.spanDaysHist, 0.5, spanMidOf)),
      byBucket: merged.cohort.byBucket,
      byFate: merged.cohort.byFate,
      bySource: merged.cohort.bySource,
      fillsTruncatedCount: merged.cohort.fillsTruncatedCount,
      liveOpenPositionsObserved: merged.cohort.liveOpenPositionsObserved,
      liveOpenPositionsWithoutStop: merged.cohort.liveOpenPositionsWithoutStop,
      liveNoStopRate:
        merged.cohort.liveOpenPositionsObserved > 0
          ? Number((merged.cohort.liveOpenPositionsWithoutStop / merged.cohort.liveOpenPositionsObserved).toFixed(4))
          : null,
    },
    all: summarizeSplit(allSplit),
    train: summarizeSplit(merged.train),
    holdout: summarizeSplit(merged.holdout),
  };

  assertAnonymizedForPublicRepo(report, 'beta_two_report_v1');
  return report;
}

export function renderBetaTwoMarkdown(report) {
  const lines = [];
  const c = report.cohort;
  lines.push('# Beta-Switch Two-Sentence Replay Report');
  lines.push('');
  lines.push(
    `- **Real hand-traded accounts:** **${c.totalAccounts}** (**${c.trainCount}** train / **${c.holdoutCount}** unseen holdout; **${c.accounts30dPlus}** accounts with >=30d span; **${c.totalAccountMonths}** total account-months; median span ~${c.medianSpanDays}d)`,
  );
  lines.push(
    `- **Cohort mix:** buckets=${JSON.stringify(c.byBucket)} | fates=${JSON.stringify(c.byFate)} | sources=${JSON.stringify(c.bySource)}`,
  );
  lines.push(
    `- **Live open-order stop base rate:** **${c.liveOpenPositionsWithoutStop} / ${c.liveOpenPositionsObserved}** (${c.liveNoStopRate !== null ? (c.liveNoStopRate * 100).toFixed(1) : 'N/A'}%) open positions have NO stop on the book`,
  );
  lines.push(`- **Zero-trigger identity drift:** **${report.zeroTriggerDriftCount}** (must be 0)`);
  lines.push('');

  const addTable = (title, groupFilter, splitName, splitData) => {
    lines.push(
      `## ${title} — ${splitName} (n=${splitData.accounts}, liq=${splitData.liquidatedAccounts}, surv=${splitData.nonLiquidatedAccounts})`,
    );
    lines.push('');
    lines.push(
      '| Variant | Speaks/acct-mo (pooled) | Med speaks/mo (>=30d) | Med /20 ord | % Accts spoken | Helped:Hurt (Caut) | Cautious Net | Helped:Hurt (Gen) | Generous Net | Notes |',
    );
    lines.push('|---|---:|---:|---:|---:|---:|---:|---:|---:|---|');
    for (const meta of BETA_TWO_VARIANTS.filter((x) => x.group === groupFilter)) {
      const v = splitData.variants[meta.id];
      const notes =
        groupFilter === 'no_stop'
          ? `provUnprot=${v.totalProvablyUnprotected}, wd=${v.realWorstDayFires}, fb10=${v.fallback10PctFires}, stopsHit=${v.stopsHit}, rescues=${v.trueLiqRescues}`
          : `ep/mo=${v.episodesPerAccountMonthPooled.toFixed(2)}, 1p=${v.singlePosFires}, mp=${v.multiPosFires}, part=${v.partialCutFires}, full=${v.fullCloseSnapFires}, pool=${v.uniformPoolFires}, rescues=${v.trueLiqRescues}`;
      lines.push(
        `| \`${meta.id}\` | ${v.speaksPerAccountMonthPooled.toFixed(2)} | ${v.medianSpeaksPerMonth30dPlus.toFixed(2)} (p90 ${v.p90SpeaksPerMonth30dPlus.toFixed(1)}) | ${v.medianFiresPer20Orders.toFixed(2)} | ${(v.spokenAccountShare * 100).toFixed(1)}% | **${v.helpedCautious}:${v.hurtCautious}** (${v.ratioCautious}×) | ${v.cautiousTotalFormatted} | ${v.helpedGenerous}:${v.hurtGenerous} (${v.ratioGenerous}×) | ${v.generousTotalFormatted} | ${notes} |`,
      );
    }
    lines.push('');
  };

  addTable('Sentence 1: "BTC has no stop. Its worst day this year would cost you $X"', 'no_stop', 'ALL', report.all);
  addTable('Sentence 1: "BTC has no stop. Its worst day this year would cost you $X"', 'no_stop', 'UNSEEN HOLDOUT', report.holdout);
  addTable('Sentence 2: "Which trade to shrink" (BEST CUT: worst-day vs worst-week vs ordinary-week)', 'best_cut', 'ALL', report.all);
  addTable(
    'Sentence 2: "Which trade to shrink" (BEST CUT: worst-day vs worst-week vs ordinary-week)',
    'best_cut',
    'UNSEEN HOLDOUT',
    report.holdout,
  );

  lines.push('## Head-to-Head: BEST CUT `worst-day` vs `worst-week` vs `ordinary-week` (ALL)');
  lines.push('');
  for (const [k, p] of Object.entries(report.all.pairs)) {
    lines.push(
      `- **${k}**: cautious diff ${formatUsd(parseDec(p.cautiousDiff))}, generous diff ${formatUsd(parseDec(p.generousDiff))}, A beats B on **${p.aWinsCautious}** vs B beats A on **${p.bWinsCautious}** (ties ${p.tiesCautious})`,
    );
  }
  lines.push('');
  return lines.join('\n');
}
