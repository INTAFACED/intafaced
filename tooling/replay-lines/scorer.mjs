/**
 * Stratified Train (300) / Holdout (700) calibration, official verdict scorer,
 * Guardian vs. Plain Stop aggregator, 100-Ideas leaderboard, and Markdown report builder.
 *
 * Strictly enforces:
 *   - Rules/thresholds are settled ONLY on the 300-account training set, then locked and judged
 *     on the 700 unseen holdout accounts.
 *   - A sentence stays ONLY if it speaks at most once in 20 orders (<= 0.05) for the median
 *     account AND helps at least twice as many accounts as it hurts (helped >= 2 * hurt).
 *   - An unknown is NEVER counted as a success.
 *   - Zero wallet addresses or identifying hashes ever appear in outputs.
 */
import { createHash } from 'node:crypto';
import { add, formatDec, formatUsd, parseDec, sub, ZERO } from './money.mjs';
import { GUARDIAN_GRID, PLAIN_STOP_GRID } from './guardian.mjs';
import { HUNDRED_IDEAS } from './ideas100.mjs';
import { PLAN_SENTENCES } from './sentences.mjs';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';

const MAX_MEDIAN_FIRES_PER_ORDER = 0.05; // 1 in 20 orders
const MIN_HELP_TO_HURT_RATIO = 2.0;

/** Deterministic quantile over plain numeric array. */
export function quantile(sorted, q) {
  if (sorted.length === 0) return 0;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Deterministic stratified split into `trainCount` (default 300) and remaining unseen `test` (target 700+). */
export function stratifiedTrainTestSplit(accountSummaries, { trainCount = 300, seed = 'one-line-replay-v1' } = {}) {
  // Group by (sizeBucket, fate) so liquidated/left accounts and every size bucket split evenly
  const strata = new Map();
  for (let i = 0; i < accountSummaries.length; i += 1) {
    const a = accountSummaries[i];
    const key = `${a.sizeBucket}|${a.fate}`;
    if (!strata.has(key)) strata.set(key, []);
    strata.get(key).push(a);
  }

  const targetTrain = Math.min(trainCount, Math.floor(accountSummaries.length * 0.35));
  const train = [];
  const test = [];

  for (const [, list] of [...strata.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Deterministic pseudorandom ordering inside each stratum using account's anonymized ID
    const ordered = [...list].sort((a, b) => {
      const ha = createHash('sha256').update(`${seed}:${a.id}`).digest('hex');
      const hb = createHash('sha256').update(`${seed}:${b.id}`).digest('hex');
      return ha.localeCompare(hb);
    });
    const take = Math.round((ordered.length / accountSummaries.length) * targetTrain);
    for (let i = 0; i < ordered.length; i += 1) {
      if (i < take) train.push(ordered[i]);
      else test.push(ordered[i]);
    }
  }

  // Exact cardinality adjustment if rounding drifted by a couple accounts
  while (train.length > targetTrain && train.length > 0) test.push(train.pop());
  while (train.length < targetTrain && test.length > 0) train.push(test.pop());

  return { train, test };
}

/** Aggregate a single metric variant across a cohort of accounts. */
export function aggregateVariant(accounts, extractor) {
  const n = accounts.length;
  const firesPerOrder = [];
  let totalSpoken = 0;
  let totalOrders = 0;
  let cautiousSum = ZERO;
  let generousSum = ZERO;
  let helpedCautious = 0;
  let hurtCautious = 0;
  let neutralCautious = 0;
  let unknownCount = 0;
  let helpedGenerous = 0;
  let hurtGenerous = 0;
  const cautiousVals = [];
  const generousVals = [];

  for (let i = 0; i < n; i += 1) {
    const row = extractor(accounts[i]);
    if (!row) continue;
    const fpo = Number(row.firesPerOrder ?? 0);
    firesPerOrder.push(fpo);
    totalSpoken += Number(row.spokenCount ?? row.triggers ?? 0);
    totalOrders += Number(accounts[i].totalOrders ?? 0);
    const c = parseDec(row.cautiousDelta ?? '0');
    const g = parseDec(row.generousDelta ?? '0');
    cautiousSum = add(cautiousSum, c);
    generousSum = add(generousSum, g);
    cautiousVals.push(Number(c) / 1e18);
    generousVals.push(Number(g) / 1e18);

    if (row.outcome === 'unknown') {
      unknownCount += 1;
    } else if (c > ZERO) {
      helpedCautious += 1;
    } else if (c < ZERO) {
      hurtCautious += 1;
    } else {
      neutralCautious += 1;
    }

    if (row.outcome !== 'unknown') {
      if (g > ZERO) helpedGenerous += 1;
      else if (g < ZERO) hurtGenerous += 1;
    }
  }

  firesPerOrder.sort((a, b) => a - b);
  cautiousVals.sort((a, b) => a - b);
  generousVals.sort((a, b) => a - b);

  const medianFiresPerOrder = quantile(firesPerOrder, 0.5);
  const p90FiresPerOrder = quantile(firesPerOrder, 0.9);
  const meanFiresPerOrder = totalOrders > 0 ? totalSpoken / totalOrders : 0;
  const ratioCautious = hurtCautious === 0 ? (helpedCautious > 0 ? Infinity : 0) : helpedCautious / hurtCautious;
  const ratioGenerous = hurtGenerous === 0 ? (helpedGenerous > 0 ? Infinity : 0) : helpedGenerous / hurtGenerous;

  return {
    accounts: n,
    totalSpoken,
    totalOrders,
    medianFiresPerOrder,
    medianFiresPer20Orders: medianFiresPerOrder * 20,
    p90FiresPer20Orders: p90FiresPerOrder * 20,
    meanFiresPer20Orders: meanFiresPerOrder * 20,
    cautiousTotalUsd: formatDec(cautiousSum),
    generousTotalUsd: formatDec(generousSum),
    cautiousTotalBig: cautiousSum,
    generousTotalBig: generousSum,
    medianCautiousUsd: quantile(cautiousVals, 0.5),
    medianGenerousUsd: quantile(generousVals, 0.5),
    helpedCautious,
    hurtCautious,
    neutralCautious,
    unknownCount,
    helpedGenerous,
    hurtGenerous,
    ratioCautious,
    ratioGenerous,
  };
}

/** Decide official verdict (`stays` | `change` | `out`) strictly by the brief's rules. */
export function judgeSentenceVerdict(agg, { isPrimaryUnknown = false } = {}) {
  if (isPrimaryUnknown || agg.unknownCount === agg.accounts) {
    return {
      verdict: 'change',
      reason: 'Unobservable from public Hyperliquid data (bills/outside cash unknown); an unknown is not a success.',
    };
  }
  const passesSilence = agg.medianFiresPerOrder <= MAX_MEDIAN_FIRES_PER_ORDER;
  const passesRatioCautious = agg.helpedCautious > 0 && agg.helpedCautious >= agg.hurtCautious * MIN_HELP_TO_HURT_RATIO;
  const passesRatioGenerous = agg.helpedGenerous > 0 && agg.helpedGenerous >= agg.hurtGenerous * MIN_HELP_TO_HURT_RATIO;
  const cautiousPositive = agg.cautiousTotalBig >= ZERO;

  if (passesSilence && passesRatioCautious && cautiousPositive) {
    return {
      verdict: 'stays',
      reason: `Speaks ${agg.medianFiresPer20Orders.toFixed(2)}× per 20 orders (median <= 1) and helps ${agg.helpedCautious} vs hurts ${agg.hurtCautious} (>= 2:1, cautious net ${formatUsd(agg.cautiousTotalBig)}).`,
    };
  }
  if (!passesSilence && passesRatioCautious && cautiousPositive) {
    return {
      verdict: 'change',
      reason: `Helps ${agg.helpedCautious} vs hurts ${agg.hurtCautious}, but speaks too often (${agg.medianFiresPer20Orders.toFixed(2)}× per 20 orders median > 1.0). Tighten trigger.`,
    };
  }
  if (passesSilence && passesRatioGenerous && agg.generousTotalBig > ZERO && (!passesRatioCautious || !cautiousPositive)) {
    return {
      verdict: 'change',
      reason: `Generous path helps (${agg.helpedGenerous}:${agg.hurtGenerous}, ${formatUsd(agg.generousTotalBig)}), but cautious carry-forward degrades to ${agg.helpedCautious}:${agg.hurtCautious} (${formatUsd(agg.cautiousTotalBig)}). Needs execution/sizing guard.`,
    };
  }
  return {
    verdict: 'out',
    reason: `Fails 2:1 help:hurt bar (cautious ${agg.helpedCautious}:${agg.hurtCautious}, net ${formatUsd(agg.cautiousTotalBig)}; generous ${agg.helpedGenerous}:${agg.hurtGenerous}, net ${formatUsd(agg.generousTotalBig)}).`,
  };
}

/** Pick the best variant for a sentence ONLY on the 300-account training set. */
function selectBestVariantOnTrain(trainAccounts, sentenceId, variantKeys) {
  let bestKey = variantKeys[0];
  let bestScore = -Infinity;

  for (let i = 0; i < variantKeys.length; i += 1) {
    const key = variantKeys[i];
    const agg = aggregateVariant(trainAccounts, (a) => a.sentences?.[sentenceId]?.[key]);
    const passesSilence = agg.medianFiresPerOrder <= MAX_MEDIAN_FIRES_PER_ORDER ? 1 : 0;
    const passesRatio = agg.helpedCautious > 0 && agg.helpedCautious >= agg.hurtCautious * 2 ? 1 : 0;
    const netSign = agg.cautiousTotalBig > ZERO ? 1 : agg.cautiousTotalBig === ZERO ? 0 : -1;
    const ratioCapped = Number.isFinite(agg.ratioCautious) ? Math.min(agg.ratioCautious, 20) : 20;
    // Composite preference: pass silence + pass 2:1 + positive cautious net + higher helped count
    const score = passesSilence * 1_000 + passesRatio * 500 + netSign * 200 + ratioCapped * 10 + Math.min(agg.helpedCautious, 100) * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestKey = key;
    }
  }
  return bestKey;
}

/** Aggregate THE GUARDIAN vs PLAIN STOP across full cohort, liquidated sub-cohort, and near-miss survivors. */
export function summarizeGuardian(accounts, { trainAccounts = null } = {}) {
  const calibSet = trainAccounts && trainAccounts.length >= 20 ? trainAccounts : accounts;
  // Lock best Guardian variant on train set ONLY
  let bestGuardianId = GUARDIAN_GRID[0].id;
  let bestScore = -Infinity;
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const id = GUARDIAN_GRID[i].id;
    const agg = aggregateVariant(calibSet, (a) => a.guardian?.guardians?.[id]);
    const net = Number(agg.cautiousTotalBig) / 1e18;
    const score =
      (agg.helpedCautious >= agg.hurtCautious * 2 ? 1000 : 0) + (agg.helpedCautious - agg.hurtCautious) * 5 + Math.tanh(net / 10000) * 50;
    if (score > bestScore) {
      bestScore = score;
      bestGuardianId = id;
    }
  }

  const allGuardians = {};
  for (let i = 0; i < GUARDIAN_GRID.length; i += 1) {
    const id = GUARDIAN_GRID[i].id;
    allGuardians[id] = summarizeGuardianSlice(accounts, (a) => a.guardian?.guardians?.[id]);
  }
  const allPlainStops = {};
  for (let i = 0; i < PLAIN_STOP_GRID.length; i += 1) {
    const id = PLAIN_STOP_GRID[i].id;
    allPlainStops[id] = summarizeGuardianSlice(accounts, (a) => a.guardian?.plainStops?.[id]);
  }

  const liquidatedAccounts = accounts.filter((a) => (a.guardian?.baselineLiquidations ?? 0) > 0);
  const nonLiquidatedAccounts = accounts.filter((a) => (a.guardian?.baselineLiquidations ?? 0) === 0);

  // Head-to-head: best Guardian minus Pre-Liq 100% Plain Stop (same trigger!) and minus Entry Plain Stop (5% & shield)
  const matchingPreLiqId = bestGuardianId.includes('2pct')
    ? 'pre_liq_stop_2pct'
    : bestGuardianId.includes('3pct')
      ? 'pre_liq_stop_3pct'
      : 'pre_liq_stop_5pct';

  const comparePair = (slice, getA, getB) => {
    let diffCautious = ZERO;
    let diffGenerous = ZERO;
    let aBeatsBCautious = 0;
    let bBeatsACautious = 0;
    for (let i = 0; i < slice.length; i += 1) {
      const a = getA(slice[i]);
      const b = getB(slice[i]);
      if (!a || !b) continue;
      const dc = sub(parseDec(a.cautiousDelta), parseDec(b.cautiousDelta));
      const dg = sub(parseDec(a.generousDelta), parseDec(b.generousDelta));
      diffCautious = add(diffCautious, dc);
      diffGenerous = add(diffGenerous, dg);
      if (dc > ZERO) aBeatsBCautious += 1;
      else if (dc < ZERO) bBeatsACautious += 1;
    }
    return {
      cautiousDiffUsd: formatDec(diffCautious),
      generousDiffUsd: formatDec(diffGenerous),
      guardianWinsCautious: aBeatsBCautious,
      plainStopWinsCautious: bBeatsACautious,
    };
  };

  return {
    lockedBestGuardianId: bestGuardianId,
    matchingPreLiqStopId: matchingPreLiqId,
    cohortCounts: {
      total: accounts.length,
      liquidated: liquidatedAccounts.length,
      nonLiquidated: nonLiquidatedAccounts.length,
    },
    bestGuardianAll: allGuardians[bestGuardianId],
    bestGuardianOnLiquidated: summarizeGuardianSlice(liquidatedAccounts, (a) => a.guardian?.guardians?.[bestGuardianId]),
    bestGuardianOnSurvivors: summarizeGuardianSlice(nonLiquidatedAccounts, (a) => a.guardian?.guardians?.[bestGuardianId]),
    allGuardians,
    allPlainStops,
    headToHead: {
      vsMatchingPreLiqStopAll: comparePair(
        accounts,
        (a) => a.guardian?.guardians?.[bestGuardianId],
        (a) => a.guardian?.plainStops?.[matchingPreLiqId],
      ),
      vsMatchingPreLiqStopLiquidated: comparePair(
        liquidatedAccounts,
        (a) => a.guardian?.guardians?.[bestGuardianId],
        (a) => a.guardian?.plainStops?.[matchingPreLiqId],
      ),
      vsEntryStop5pctAll: comparePair(
        accounts,
        (a) => a.guardian?.guardians?.[bestGuardianId],
        (a) => a.guardian?.plainStops?.entry_stop_5pct,
      ),
      vsEntryStopShieldAll: comparePair(
        accounts,
        (a) => a.guardian?.guardians?.[bestGuardianId],
        (a) => a.guardian?.plainStops?.entry_stop_shield,
      ),
    },
  };
}

function summarizeGuardianSlice(accounts, extractor) {
  const base = aggregateVariant(accounts, extractor);
  let trueRescues = 0;
  let nearMisses = 0;
  let gapFailures = 0;
  let baselineLiqs = 0;
  let simLiqsCautious = 0;
  let simLiqsGenerous = 0;
  for (let i = 0; i < accounts.length; i += 1) {
    const r = extractor(accounts[i]);
    if (!r) continue;
    trueRescues += r.trueLiqRescues ?? 0;
    nearMisses += r.nearMissTriggers ?? 0;
    gapFailures += r.gapThroughFailures ?? 0;
    baselineLiqs += r.baselineLiquidations ?? 0;
    simLiqsCautious += r.simLiquidationsCautious ?? 0;
    simLiqsGenerous += r.simLiquidationsGenerous ?? 0;
  }
  return {
    ...base,
    trueLiqRescues: trueRescues,
    nearMissTriggers: nearMisses,
    gapThroughFailures: gapFailures,
    baselineLiquidations: baselineLiqs,
    simLiquidationsCautious: simLiqsCautious,
    simLiquidationsGenerous: simLiqsGenerous,
    falseTriggerRate: trueRescues + nearMisses > 0 ? nearMisses / (trueRescues + nearMisses) : 0,
  };
}

/** Aggregate the `your-last-year.html` assumption audit across all accounts (SYSTEM request). */
export function summarizeLastYearPageAudit(accounts) {
  let total = 0;
  let has8Losses = 0;
  let strictUsualCount = 0;
  let clusterUsualCount = 0;
  let bodyClusterUsualCount = 0;
  let steadyAcrossHalvesCount = 0;
  let hasSteadyUsualPointCount = 0;
  let totalLosingLossSum = ZERO;
  let lossPast1xSum = ZERO;
  let lossPast15xSum = ZERO;
  let lossPast15xOnSteadySum = ZERO;
  let totalLosingLossOnSteadySum = ZERO;
  let winnersChecked = 0;
  let winnersDipped = 0;
  let winnersDippedProfitSum = ZERO;
  let takerWith1m = 0;
  let takerRetTouch = 0;
  let takerRetStrict = 0;
  let extra1mTouchSum = ZERO;
  let extra1mStrictSum = ZERO;
  let totalTakerUpperSum = ZERO;
  const buckets = {};
  const p75ToP25s = [];
  const halfRatios = [];
  const medianLossPcts = [];

  for (let i = 0; i < accounts.length; i += 1) {
    const p = accounts[i].lastYear?.pageAudit;
    if (!p) continue;
    total += 1;
    buckets[p.pageBucket] = (buckets[p.pageBucket] ?? 0) + 1;
    if (p.losingCount >= 8) {
      has8Losses += 1;
      if (p.p75ToP25 !== null) p75ToP25s.push(p.p75ToP25);
      if (p.halfToHalfRatio !== null) halfRatios.push(p.halfToHalfRatio);
      if (p.p50LossPct > 0) medianLossPcts.push(p.p50LossPct);
    }
    if (p.strictUsualExists) strictUsualCount += 1;
    if (p.clusterUsualExists) clusterUsualCount += 1;
    if (p.bodyClusterUsualExists) bodyClusterUsualCount += 1;
    if (p.steadyAcrossHalves) steadyAcrossHalvesCount += 1;
    if (p.hasSteadyUsualPoint) {
      hasSteadyUsualPointCount += 1;
      totalLosingLossOnSteadySum = add(totalLosingLossOnSteadySum, parseDec(p.totalLosingTradeLossUsd));
      lossPast15xOnSteadySum = add(lossPast15xOnSteadySum, parseDec(p.lossPastUsual15xUsd));
    }
    totalLosingLossSum = add(totalLosingLossSum, parseDec(p.totalLosingTradeLossUsd));
    lossPast1xSum = add(lossPast1xSum, parseDec(p.lossPastUsual1xUsd));
    lossPast15xSum = add(lossPast15xSum, parseDec(p.lossPastUsual15xUsd));
    winnersChecked += p.winnersCheckedWithCandles ?? 0;
    winnersDipped += p.winnersDippedPastUsual ?? 0;
    winnersDippedProfitSum = add(winnersDippedProfitSum, parseDec(p.winnersDippedProfitUsd ?? '0'));
    takerWith1m += p.takerOrdersWith1m ?? 0;
    takerRetTouch += p.takerReturned1mTouch ?? 0;
    takerRetStrict += p.takerReturned1mStrict ?? 0;
    extra1mTouchSum = add(extra1mTouchSum, parseDec(p.extraFee1mTouchUsd ?? '0'));
    extra1mStrictSum = add(extra1mStrictSum, parseDec(p.extraFee1mStrictUsd ?? '0'));
    totalTakerUpperSum = add(totalTakerUpperSum, parseDec(p.totalTakerExtraUpperBoundUsd ?? '0'));
  }

  p75ToP25s.sort((a, b) => a - b);
  halfRatios.sort((a, b) => a - b);
  medianLossPcts.sort((a, b) => a - b);

  return {
    accountsAudited: total,
    accountsWithAtLeast8Losses: has8Losses,
    strictUsualStopExists: strictUsualCount,
    clusterUsualExists: clusterUsualCount,
    bodyClusterUsualExists: bodyClusterUsualCount,
    steadyAcrossHalves: steadyAcrossHalvesCount,
    hasSteadyUsualPoint: hasSteadyUsualPointCount,
    medianLossExitPct: quantile(medianLossPcts, 0.5),
    medianP75ToP25SpreadRatio: quantile(p75ToP25s, 0.5),
    medianHalfToHalfDriftRatio: quantile(halfRatios, 0.5),
    totalLosingTradeLossUsd: formatDec(totalLosingLossSum),
    lossPastUsual1xUsd: formatDec(lossPast1xSum),
    lossPastUsual15xUsd: formatDec(lossPast15xSum),
    shareOfAllLossPast15x: totalLosingLossSum > ZERO ? Number(lossPast15xSum) / Number(totalLosingLossSum) : 0,
    shareOfSteadyAccountsLossPast15x:
      totalLosingLossOnSteadySum > ZERO ? Number(lossPast15xOnSteadySum) / Number(totalLosingLossOnSteadySum) : 0,
    winnersCheckedWithCandles: winnersChecked,
    winnersDippedPastUsual: winnersDipped,
    winnersDippedShare: winnersChecked > 0 ? winnersDipped / winnersChecked : null,
    winnersDippedProfitUsd: formatDec(winnersDippedProfitSum),
    takerOrdersWith1mCandles: takerWith1m,
    takerReturned1mTouchCount: takerRetTouch,
    takerReturned1mStrictCount: takerRetStrict,
    returnRate1mTouch: takerWith1m > 0 ? takerRetTouch / takerWith1m : null,
    returnRate1mStrict: takerWith1m > 0 ? takerRetStrict / takerWith1m : null,
    extraFee1mTouchUsd: formatDec(extra1mTouchSum),
    extraFee1mStrictUsd: formatDec(extra1mStrictSum),
    totalTakerExtraUpperBoundUsd: formatDec(totalTakerUpperSum),
    pageBuckets: buckets,
  };
}

/**
 * Full end-to-end scoring across the deduplicated cohort:
 * 300-account train calibration -> 700-account unseen holdout verdicts + Guardian + Last Year + 100 Ideas.
 */
export function buildFullReport(accountSummaries, { trainCount = 300, roundNumber = 1, previousVerdicts = null } = {}) {
  assertAnonymizedForPublicRepo(accountSummaries, 'accountSummaries');

  const { train, test } = stratifiedTrainTestSplit(accountSummaries, { trainCount });
  const evalCohort = test.length > 0 ? test : accountSummaries;

  // 1. Calibrate each of the 7 sentences on train, then judge on unseen holdout
  const sentenceRows = [];
  const currentVerdicts = {};
  for (let i = 0; i < PLAN_SENTENCES.length; i += 1) {
    const meta = PLAN_SENTENCES[i];
    const sample = train[0]?.sentences?.[meta.id] ?? accountSummaries[0]?.sentences?.[meta.id] ?? {};
    const keys = Object.keys(sample);
    const lockedKey = keys.length > 0 ? selectBestVariantOnTrain(train, meta.id, keys) : 'default';
    const trainAgg = aggregateVariant(train, (a) => a.sentences?.[meta.id]?.[lockedKey]);
    const testAgg = aggregateVariant(evalCohort, (a) => a.sentences?.[meta.id]?.[lockedKey]);
    const judged = judgeSentenceVerdict(testAgg, { isPrimaryUnknown: meta.id === 'S1_start' });
    currentVerdicts[meta.id] = judged.verdict;

    sentenceRows.push({
      id: meta.id,
      moment: meta.moment,
      sentence: meta.sentence,
      button: meta.button,
      lockedVariant: lockedKey,
      train: sanitizeAgg(trainAgg),
      holdout: sanitizeAgg(testAgg),
      verdict: judged.verdict,
      reason: judged.reason,
      observable: meta.observable,
      unobservable: meta.unobservable,
    });
  }

  // 2. THE GUARDIAN vs PLAIN STOP (calibrated on train, evaluated on unseen holdout!)
  const guardian = summarizeGuardian(evalCohort, { trainAccounts: train });

  // 3. YOUR LAST YEAR: select 20 diverse anonymized examples (spanning sizes, winners, losers, liquidated)
  const eligibleLastYear = accountSummaries
    .filter((a) => a.lastYear?.eligible && typeof a.lastYear.sentence === 'string' && a.lastYear.sentence.length > 0)
    .sort((a, b) => Math.abs(Number(b.lastYear.avoidableTotal)) - Math.abs(Number(a.lastYear.avoidableTotal)));
  const lastYearExamples = pickDiverse20(eligibleLastYear).map((a, idx) => ({
    example: idx + 1,
    sizeBucket: a.sizeBucket,
    fate: a.fate,
    tradesBucket: a.lastYear.tradesBucket ?? `${a.lastYear.tradesCount ?? 0} trades`,
    truncated: a.lastYear.truncated,
    sentence: a.lastYear.sentence,
  }));

  // 4. ALL 100 IDEAS ranking (non-plan measurable ideas ranked against the plan!)
  const nonPlanIdeaRows = [];
  for (let i = 0; i < HUNDRED_IDEAS.length; i += 1) {
    const idea = HUNDRED_IDEAS[i];
    if (idea.inPlan || !idea.measurable) continue;
    const agg = aggregateVariant(evalCohort, (a) => a.ideas?.[idea.id]);
    const judged = judgeSentenceVerdict(agg);
    nonPlanIdeaRows.push({
      id: idea.id,
      name: idea.name,
      section: idea.section,
      line: idea.line,
      ...sanitizeAgg(agg),
      verdict: judged.verdict,
    });
  }
  nonPlanIdeaRows.sort((a, b) => Number(b.cautiousTotalUsd) - Number(a.cautiousTotalUsd));

  // Empirical open-position stop rate from live snapshots
  let liveOpenTotal = 0;
  let liveWithoutStop = 0;
  for (let i = 0; i < accountSummaries.length; i += 1) {
    const s = accountSummaries[i].liveSnapshot;
    if (s) {
      liveOpenTotal += s.openPositions ?? 0;
      liveWithoutStop += s.withoutStop ?? 0;
    }
  }

  // Cohort composition breakdown
  const byBucket = {};
  const byFate = {};
  const bySource = {};
  let truncatedCount = 0;
  for (let i = 0; i < accountSummaries.length; i += 1) {
    const a = accountSummaries[i];
    byBucket[a.sizeBucket] = (byBucket[a.sizeBucket] ?? 0) + 1;
    byFate[a.fate] = (byFate[a.fate] ?? 0) + 1;
    bySource[a.discoverySource ?? 'unknown'] = (bySource[a.discoverySource ?? 'unknown'] ?? 0) + 1;
    if (a.fillsTruncated) truncatedCount += 1;
  }

  const verdictsUnchangedFromPrev =
    previousVerdicts !== null && Object.keys(currentVerdicts).every((k) => previousVerdicts[k] === currentVerdicts[k]);

  const report = {
    roundNumber,
    totalAccounts: accountSummaries.length,
    trainCount: train.length,
    holdoutCount: evalCohort.length,
    cohortBreakdown: {
      byBucket,
      byFate,
      bySource,
      fillsTruncatedCount: truncatedCount,
      liveOpenPositionsObserved: liveOpenTotal,
      liveOpenPositionsWithoutStop: liveWithoutStop,
      empiricalNoStopRate: liveOpenTotal > 0 ? liveWithoutStop / liveOpenTotal : null,
    },
    sentences: sentenceRows,
    currentVerdicts,
    verdictsUnchangedFromPrev,
    guardian: stripBigInts(guardian),
    lastYearExamples,
    lastYearPageAudit: summarizeLastYearPageAudit(accountSummaries),
    nonPlanIdeasRanked: nonPlanIdeaRows,
    unmeasurableIdeas: HUNDRED_IDEAS.filter((i) => !i.measurable).map((i) => ({
      id: i.id,
      name: i.name,
      section: i.section,
      reason: i.unmeasurableReason,
    })),
  };

  assertAnonymizedForPublicRepo(report, 'report');
  return report;
}

function sanitizeAgg(agg) {
  const { cautiousTotalBig: _c, generousTotalBig: _g, ...rest } = agg;
  return rest;
}

function stripBigInts(obj) {
  return JSON.parse(JSON.stringify(obj, (_, v) => (typeof v === 'bigint' ? formatDec(v) : v)));
}

function pickDiverse20(sortedEligible) {
  if (sortedEligible.length <= 20) return sortedEligible;
  const chosen = [];
  const used = new Set();
  // Pick stratified across quantiles and fates so examples aren't all top whales
  const buckets = ['micro (<$500)', 'small ($500-$5k)', 'mid ($5k-$50k)', 'large ($50k+)'];
  for (const b of buckets) {
    const pool = sortedEligible.filter((a) => a.sizeBucket === b);
    for (let k = 0; k < 5 && k < pool.length; k += 1) {
      const idx = Math.floor((k * pool.length) / Math.min(5, pool.length));
      const item = pool[idx];
      if (item && !used.has(item.id)) {
        used.add(item.id);
        chosen.push(item);
      }
    }
  }
  for (let i = 0; i < sortedEligible.length && chosen.length < 20; i += 1) {
    if (!used.has(sortedEligible[i].id)) {
      used.add(sortedEligible[i].id);
      chosen.push(sortedEligible[i]);
    }
  }
  return chosen.slice(0, 20);
}

/** Render the complete Markdown report matching the brief's exact requested structure. */
export function renderMarkdownReport(report) {
  const lines = [];
  lines.push(`# One Line Replay Report — Round ${report.roundNumber} (${report.totalAccounts} real hand-traded Hyperliquid accounts)`);
  lines.push('');
  lines.push(
    `**Split:** ${report.trainCount} train (rules settled here only) · **${report.holdoutCount} unseen holdout** (verdicts judged here).${report.zeroTriggerDriftCount !== undefined ? ` · **Zero-trigger drift audit:** ${report.zeroTriggerDriftCount} (must be 0).` : ''}`,
  );
  lines.push(
    `**Cohort mix:** Buckets ${JSON.stringify(report.cohortBreakdown.byBucket)} · Fates ${JSON.stringify(report.cohortBreakdown.byFate)} · Truncated at 2,000-fill cap: ${report.cohortBreakdown.fillsTruncatedCount}/${report.totalAccounts}.`,
  );
  if (report.cohortBreakdown.liveOpenPositionsObserved > 0) {
    lines.push(
      `**Empirical live open-order stop check:** ${report.cohortBreakdown.liveOpenPositionsWithoutStop}/${report.cohortBreakdown.liveOpenPositionsObserved} open positions (${(report.cohortBreakdown.empiricalNoStopRate * 100).toFixed(1)}%) currently have NO exchange stop resting on the book.`,
    );
  }
  lines.push('');
  lines.push('## 1. Sentence Verdicts (Unseen Holdout)');
  lines.push('');
  lines.push(
    '| Sentence | Locked Rule | Median Fires / 20 Orders | Helped : Hurt (Cautious) | Cautious Net $ | Generous Net $ | Verdict |',
  );
  lines.push('|---|---|---:|---:|---:|---:|---|');
  for (const s of report.sentences) {
    const h = s.holdout;
    const fires = h.medianFiresPer20Orders.toFixed(2);
    const hh = s.id === 'S1_start' ? `unknown (${h.unknownCount})` : `${h.helpedCautious} : ${h.hurtCautious}`;
    const cUsd = formatUsd(parseDec(h.cautiousTotalUsd));
    const gUsd = formatUsd(parseDec(h.generousTotalUsd));
    lines.push(`| ${s.sentence} \`[${s.button}]\` | \`${s.lockedVariant}\` | ${fires} | ${hh} | ${cUsd} | ${gUsd} | **${s.verdict}** |`);
  }
  lines.push('');

  lines.push('## 2. THE GUARDIAN vs. Plain Stop');
  lines.push('');
  const g = report.guardian;
  const bg = g.bestGuardianAll;
  const bgl = g.bestGuardianOnLiquidated;
  const bgs = g.bestGuardianOnSurvivors;
  lines.push(
    `- **Locked Guardian config (from train):** \`${g.lockedBestGuardianId}\` (vs matching pre-liq plain stop \`${g.matchingPreLiqStopId}\`)`,
  );
  lines.push(
    `- **All holdout accounts (${g.cohortCounts.total}):** Cautious ${formatUsd(parseDec(bg.cautiousTotalUsd))} / Generous ${formatUsd(parseDec(bg.generousTotalUsd))} · Helped:Hurt = ${bg.helpedCautious}:${bg.hurtCautious} · True rescues=${bg.trueLiqRescues}, Near-miss false triggers=${bg.nearMissTriggers} (${(bg.falseTriggerRate * 100).toFixed(1)}%), Gap-through failures=${bg.gapThroughFailures}`,
  );
  lines.push(
    `- **Liquidated accounts (${g.cohortCounts.liquidated}):** Cautious ${formatUsd(parseDec(bgl.cautiousTotalUsd))} / Generous ${formatUsd(parseDec(bgl.generousTotalUsd))} · Helped:Hurt = ${bgl.helpedCautious}:${bgl.hurtCautious}`,
  );
  lines.push(
    `- **Non-liquidated accounts (${g.cohortCounts.nonLiquidated}):** Cautious ${formatUsd(parseDec(bgs.cautiousTotalUsd))} / Generous ${formatUsd(parseDec(bgs.generousTotalUsd))} · Helped:Hurt = ${bgs.helpedCautious}:${bgs.hurtCautious}`,
  );
  lines.push(
    `- **Guardian minus Pre-Liq 100% Plain Stop (All):** Cautious ${formatUsd(parseDec(g.headToHead.vsMatchingPreLiqStopAll.cautiousDiffUsd))} / Generous ${formatUsd(parseDec(g.headToHead.vsMatchingPreLiqStopAll.generousDiffUsd))} (Guardian wins ${g.headToHead.vsMatchingPreLiqStopAll.guardianWinsCautious} vs Plain Stop wins ${g.headToHead.vsMatchingPreLiqStopAll.plainStopWinsCautious})`,
  );
  lines.push(
    `- **Guardian minus Entry Plain Stop 5% (All):** Cautious ${formatUsd(parseDec(g.headToHead.vsEntryStop5pctAll.cautiousDiffUsd))} / Generous ${formatUsd(parseDec(g.headToHead.vsEntryStop5pctAll.generousDiffUsd))}`,
  );
  lines.push(
    `- **Guardian minus Shield Entry Stop (All):** Cautious ${formatUsd(parseDec(g.headToHead.vsEntryStopShieldAll.cautiousDiffUsd))} / Generous ${formatUsd(parseDec(g.headToHead.vsEntryStopShieldAll.generousDiffUsd))}`,
  );
  lines.push('');

  lines.push('## 3. YOUR LAST YEAR — 20 Anonymized Real Examples & Page Assumption Audit');
  lines.push('');
  if (report.lastYearPageAudit) {
    const a = report.lastYearPageAudit;
    lines.push('### `your-last-year.html` Assumption Audit ("Usual Loss-Exit Point" & 1-Minute Return)');
    lines.push('');
    lines.push(`- **Accounts audited:** ${a.accountsAudited} (with >= 8 losing trades: ${a.accountsWithAtLeast8Losses})`);
    lines.push(
      `- **Does a usual loss-exit point exist?** Strict \`usual-stop.ts\` (±25% on last 8): **${a.strictUsualStopExists}/${a.accountsAudited}** (${((a.strictUsualStopExists / Math.max(1, a.accountsAudited)) * 100).toFixed(1)}%) · Tight cluster (p75/p25 <= 2.2): **${a.clusterUsualExists}/${a.accountsAudited}** (${((a.clusterUsualExists / Math.max(1, a.accountsAudited)) * 100).toFixed(1)}%) · Steady body + tail ("One Night"): **${a.bodyClusterUsualExists}/${a.accountsAudited}** (${((a.bodyClusterUsualExists / Math.max(1, a.accountsAudited)) * 100).toFixed(1)}%) · Steady across halves (<= 1.5x drift) AND clustered: **${a.hasSteadyUsualPoint}/${a.accountsAudited}** (${((a.hasSteadyUsualPoint / Math.max(1, a.accountsAudited)) * 100).toFixed(1)}%)`,
    );
    lines.push(
      `- **Steadiness metrics (>= 8 losses):** median loss exit = ${(a.medianLossExitPct * 100).toFixed(2)}%, median p75/p25 spread ratio = ${a.medianP75ToP25SpreadRatio.toFixed(2)}x, median half-to-half drift = ${a.medianHalfToHalfDriftRatio.toFixed(2)}x`,
    );
    lines.push(
      `- **Share of losing-trade loss lying past usual exit:** >1.5x usual = **${(a.shareOfAllLossPast15x * 100).toFixed(1)}%** across all accounts (${formatUsd(parseDec(a.lossPastUsual15xUsd))} / ${formatUsd(parseDec(a.totalLosingTradeLossUsd))}), **${(a.shareOfSteadyAccountsLossPast15x * 100).toFixed(1)}%** among accounts with a steady usual point`,
    );
    if (a.winnersCheckedWithCandles > 0) {
      lines.push(
        `- **Whipsaw check on winning trades:** ${a.winnersDippedPastUsual}/${a.winnersCheckedWithCandles} winning trades (**${(a.winnersDippedShare * 100).toFixed(1)}%**, worth ${formatUsd(parseDec(a.winnersDippedProfitUsd))}) first dipped past that trader's usual loss-exit point before recovering to win!`,
      );
    }
    if (a.takerOrdersWith1mCandles > 0) {
      lines.push(
        `- **1-minute return-to-price (\`extra\` fee on 1m-covered taker orders):** touched within 1m = ${a.takerReturned1mTouchCount}/${a.takerOrdersWith1mCandles} (**${(a.returnRate1mTouch * 100).toFixed(1)}%**, ${formatUsd(parseDec(a.extraFee1mTouchUsd))}), strictly crossed = ${a.takerReturned1mStrictCount}/${a.takerOrdersWith1mCandles} (**${(a.returnRate1mStrict * 100).toFixed(1)}%**, ${formatUsd(parseDec(a.extraFee1mStrictUsd))}). Note: Hyperliquid's public 1m candle API only reaches back ~3.4 days (5,000 bars), so 1-minute return over a full year cannot be verified from public candles alone!`,
      );
    }
    lines.push(`- **Page outcome buckets:** ${JSON.stringify(a.pageBuckets)}`);
    lines.push('');
  }
  for (const ex of report.lastYearExamples) {
    lines.push(`${ex.example}. [${ex.sizeBucket}, ${ex.fate}, ${ex.tradesBucket}] ${ex.sentence}`);
  }
  lines.push('');

  lines.push('## 4. Top Non-Plan Ideas from the Hundred Ideas (Ranked by Cautious Holdout Net $)');
  lines.push('');
  lines.push('| Rank | Idea | Section | Median Fires / 20 Orders | Helped : Hurt (Cautious) | Cautious Net $ | Generous Net $ | Verdict |');
  lines.push('|---:|---|---|---:|---:|---:|---:|---|');
  for (let i = 0; i < Math.min(20, report.nonPlanIdeasRanked.length); i += 1) {
    const r = report.nonPlanIdeasRanked[i];
    lines.push(
      `| ${i + 1} | **${r.name}** | ${r.section} | ${r.medianFiresPer20Orders.toFixed(2)} | ${r.helpedCautious} : ${r.hurtCautious} | ${formatUsd(parseDec(r.cautiousTotalUsd))} | ${formatUsd(parseDec(r.generousTotalUsd))} | ${r.verdict} |`,
    );
  }
  lines.push('');

  lines.push('## 5. What Nobody Can Know From Public Hyperliquid Data');
  lines.push('');
  for (const s of report.sentences) {
    lines.push(`- **${s.id} (${s.sentence})**: *Known:* ${s.observable} *Unknown:* ${s.unobservable}`);
  }
  lines.push(
    `- **Unmeasurable ideas (${report.unmeasurableIdeas.length}/100):** require off-exchange bank/rent/tax/card data, deleted/moved stops, or historical L2 order-book depth.`,
  );
  return lines.join('\n');
}
