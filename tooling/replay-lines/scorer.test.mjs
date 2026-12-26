/**
 * Unit tests for stratified 300/700 train-holdout splitting, verdict rules,
 * Guardian vs. Plain Stop aggregation, and anonymized Markdown report generation.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateGuardianOnAccount } from './guardian.mjs';
import { evaluateMeasurableNonPlanIdeas } from './ideas100.mjs';
import { computeYourLastYear } from './last-year.mjs';
import { buildMarginTiers } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { buildFullReport, judgeSentenceVerdict, renderMarkdownReport, stratifiedTrainTestSplit } from './scorer.mjs';
import { buildReportFromRollups, createShardRollup, finalizeShardRollup, foldAccountIntoRollup } from './shard-rollup.mjs';
import { evaluateAllSentencesOnAccount } from './sentences.mjs';

const HOUR = 3_600_000;
const DAY = 86_400_000;
const T0 = Date.UTC(2026, 9, 1, 0, 0, 0);

function makeSyntheticSummary(idx, { sizeBucket, fate, losesRevenge }) {
  const marketMap = new Map([
    ['BTC', { coin: 'BTC', maxLeverage: 40, tiers: buildMarginTiers([{ from: '0', maxLeverage: 40 }], 40) }],
    ['ETH', { coin: 'ETH', maxLeverage: 25, tiers: buildMarginTiers([{ from: '0', maxLeverage: 25 }], 25) }],
  ]);
  const fills = [
    {
      orderId: 'o1',
      coin: 'ETH',
      side: 'buy',
      price: '2000',
      size: '2',
      before: '0',
      made: null,
      taker: true,
      fee: '2',
      feeCoin: 'USDC',
      liquidates: false,
      atMs: T0,
    },
    {
      orderId: 'o2',
      coin: 'ETH',
      side: 'sell',
      price: '1800',
      size: '2',
      before: '2',
      made: '-400',
      fee: '2',
      feeCoin: 'USDC',
      liquidates: false,
      atMs: T0 + HOUR,
    },
    {
      orderId: 'o3',
      coin: 'BTC',
      side: 'buy',
      price: '100000',
      size: '0.1',
      before: '0',
      made: null,
      taker: true,
      fee: '4',
      feeCoin: 'USDC',
      liquidates: false,
      atMs: T0 + HOUR + 10 * 60_000,
    },
    {
      orderId: 'o4',
      coin: 'BTC',
      side: 'sell',
      price: losesRevenge ? '94000' : '103000',
      size: '0.1',
      before: '0.1',
      made: losesRevenge ? '-600' : '300',
      fee: '4',
      feeCoin: 'USDC',
      liquidates: fate === 'liquidated_and_left',
      atMs: T0 + 2 * HOUR,
    },
  ];
  // Pad to 30 distinct orders across calm days so silence gate (<= 1/20 orders) is exercised properly
  for (let k = 0; k < 13; k += 1) {
    const baseMs = T0 + (k + 2) * DAY;
    fills.push(
      {
        orderId: `c${k}a`,
        coin: 'BTC',
        side: 'buy',
        price: '100000',
        size: '0.01',
        before: '0',
        made: null,
        taker: false,
        fee: '0.1',
        feeCoin: 'USDC',
        liquidates: false,
        atMs: baseMs,
      },
      {
        orderId: `c${k}b`,
        coin: 'BTC',
        side: 'sell',
        price: '100500',
        size: '0.01',
        before: '0.01',
        made: '5',
        fee: '0.1',
        feeCoin: 'USDC',
        liquidates: false,
        atMs: baseMs + HOUR,
      },
    );
  }
  const candles = normalizeCandles({
    BTC: { '1h': [[T0 + HOUR, '100000', '103500', '93500', losesRevenge ? '94000' : '103000']] },
    ETH: { '1h': [[T0, '2000', '2010', '1790', '1800']] },
  });
  const acct = reconstructAccount(
    { id: `acct_synth_${idx}`, initialCash: '3000', fills, funding: [], moves: [] },
    { candlesByCoin: candles, marketMap },
  );
  return {
    id: acct.id,
    sizeBucket,
    fate,
    discoverySource: idx % 2 === 0 ? 'live_trades' : 'transfer_hop',
    fillsTruncated: false,
    equityAnchorKnown: true,
    totalOrders: acct.totalOrders,
    totalFacts: acct.facts.length,
    spanDays: 20,
    liveSnapshot: { openPositions: 1, withoutStop: idx % 3 === 0 ? 0 : 1 },
    guardian: evaluateGuardianOnAccount(acct),
    sentences: evaluateAllSentencesOnAccount(acct),
    lastYear: computeYourLastYear(acct, { nowMs: T0 + 20 * DAY }),
    ideas: evaluateMeasurableNonPlanIdeas(acct),
  };
}

describe('Scorer — stratified train/holdout split, verdict logic, and anonymized report', () => {
  it('enforces exact 1-in-20 silence and 2:1 help:hurt gates in judgeSentenceVerdict', () => {
    const stays = judgeSentenceVerdict({
      accounts: 100,
      unknownCount: 0,
      medianFiresPerOrder: 0.04,
      medianFiresPer20Orders: 0.8,
      helpedCautious: 40,
      hurtCautious: 15,
      helpedGenerous: 45,
      hurtGenerous: 12,
      cautiousTotalBig: 1000n * 10n ** 18n,
      generousTotalBig: 1200n * 10n ** 18n,
    });
    assert.equal(stays.verdict, 'stays');

    const tooNoisy = judgeSentenceVerdict({
      accounts: 100,
      unknownCount: 0,
      medianFiresPerOrder: 0.12,
      medianFiresPer20Orders: 2.4,
      helpedCautious: 50,
      hurtCautious: 10,
      helpedGenerous: 55,
      hurtGenerous: 8,
      cautiousTotalBig: 2000n * 10n ** 18n,
      generousTotalBig: 2200n * 10n ** 18n,
    });
    assert.equal(tooNoisy.verdict, 'change');

    const failsRatio = judgeSentenceVerdict({
      accounts: 100,
      unknownCount: 0,
      medianFiresPerOrder: 0.02,
      medianFiresPer20Orders: 0.4,
      helpedCautious: 20,
      hurtCautious: 15,
      helpedGenerous: 22,
      hurtGenerous: 14,
      cautiousTotalBig: -100n * 10n ** 18n,
      generousTotalBig: -50n * 10n ** 18n,
    });
    assert.equal(failsRatio.verdict, 'out');
  });

  it('produces a clean stratified split and complete anonymized Markdown report', () => {
    const accounts = [];
    const buckets = ['micro (<$500)', 'small ($500-$5k)', 'mid ($5k-$50k)', 'large ($50k+)'];
    const fates = ['active_surviving', 'liquidated_and_left', 'dormant_left', 'liquidated_active'];
    for (let i = 0; i < 40; i += 1) {
      accounts.push(
        makeSyntheticSummary(i, {
          sizeBucket: buckets[i % buckets.length],
          fate: fates[i % fates.length],
          losesRevenge: i % 4 !== 0, // 75% lose on revenge -> S4_day helps 3:1!
        }),
      );
    }

    const { train, test } = stratifiedTrainTestSplit(accounts, { trainCount: 12 });
    assert.equal(train.length, 12);
    assert.equal(test.length, 28);

    const report = buildFullReport(accounts, { trainCount: 12, roundNumber: 1 });
    assert.equal(report.sentences.length, 7);
    assert.equal(report.lastYearExamples.length, 20);
    const s4 = report.sentences.find((s) => s.id === 'S4_day');
    assert.equal(s4.verdict, 'stays', '3:1 helped:hurt with <= 1/20 median fires must earn stays verdict');

    const md = renderMarkdownReport(report);
    assert.match(md, /## 1\. Sentence Verdicts/);
    assert.match(md, /## 2\. THE GUARDIAN vs\. Plain Stop/);
    assert.match(md, /## 3\. YOUR LAST YEAR/);
    assert.match(md, /## 4\. Top Non-Plan Ideas/);
    assert.match(md, /## 5\. What Nobody Can Know/);
    assert.ok(!/0x[0-9a-fA-F]{40}/.test(md), 'Report must contain zero raw wallet addresses');
  });

  it('merges zero-per-person-row shard rollups accurately across parallel shards', () => {
    const buckets = ['micro (<$500)', 'small ($500-$5k)', 'mid ($5k-$50k)', 'large ($50k+)'];
    const fates = ['active_surviving', 'liquidated_and_left', 'dormant_left', 'liquidated_active'];
    const shard1 = createShardRollup({ shardIndex: 1, shardTotal: 2 });
    const shard2 = createShardRollup({ shardIndex: 2, shardTotal: 2 });

    for (let i = 0; i < 40; i += 1) {
      const item = makeSyntheticSummary(i, {
        sizeBucket: buckets[i % buckets.length],
        fate: fates[i % fates.length],
        losesRevenge: i % 4 !== 0,
      });
      foldAccountIntoRollup(i % 2 === 0 ? shard1 : shard2, item, { maxExamplesPerShard: 12 });
    }

    const fin1 = finalizeShardRollup(shard1, { elapsedSec: 10 });
    const fin2 = finalizeShardRollup(shard2, { elapsedSec: 11 });
    assert.equal(fin1.kind, 'shard_rollup_v1');
    assert.equal(fin1.summaries, undefined, 'Rollup artifact must NOT contain per-account rows');

    const report = buildReportFromRollups([fin1, fin2], { roundNumber: 1 });
    assert.equal(report.totalAccounts, 40);
    assert.equal(report.zeroTriggerDriftCount, 0, 'Zero-trigger variants must have zero phantom drift');
    assert.equal(report.trainCount + report.holdoutCount, 40);
    assert.ok(report.trainCount >= 10 && report.trainCount <= 16, `Expected ~30% train split, got ${report.trainCount}`);
    assert.equal(report.sentences.length, 7);
    const s4 = report.sentences.find((s) => s.id === 'S4_day');
    assert.equal(s4.verdict, 'stays');
    const md = renderMarkdownReport(report);
    assert.match(md, /## 2\. THE GUARDIAN vs\. Plain Stop/);
  });
});
