#!/usr/bin/env node
/**
 * Parallel GitHub-runner shard worker:
 *   1. Discovers diverse public Hyperliquid accounts via:
 *      - Live `trades` WebSocket across rotating slices of majors, mid-caps, and high-beta alts/memes
 *      - 1-hop `moves().other` transfer counterparties & `others()` sub-accounts (explicitly
 *        capturing dormant, left, and force-closed accounts to defeat survivorship bias!)
 *   2. Pre-screens with `fills()` + `classifyAccount()` to reject bots, market makers, vaults,
 *      and inactive addresses BEFORE spending rate weight on full history.
 *   3. Reconstructs & evaluates EVERY confirmed hand-traded human account IN-MEMORY:
 *      - THE GUARDIAN vs. Plain Stop grid
 *      - All 7 sentences from the shared plan (`project-state#5690`)
 *      - YOUR LAST YEAR exact non-overlapping breakdown
 *      - All measurable non-plan ideas from `ideas.html`
 *   4. Strips EVERY address, raw fill, order ID, counterparty, and tx hash IN-MEMORY and asserts
 *      `assertAnonymizedForPublicRepo()` before writing the shard's summary JSON.
 *
 * Refuses to run outside GitHub Actions (`GITHUB_ACTIONS=true`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { assertAnonymizedForPublicRepo, classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { evaluateGuardianOnAccount } from './guardian.mjs';
import { evaluateMeasurableNonPlanIdeas } from './ideas100.mjs';
import { computeYourLastYear } from './last-year.mjs';
import { abs, add, buildMarginTiers, formatDec, formatUsd, parseDec, ZERO } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { evaluateAllSentencesOnAccount } from './sentences.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;

/** Diverse 45-coin discovery pool spanning majors, mid-caps, and volatile retail alts/memes. */
const DISCOVERY_POOL = [
  'BTC',
  'ETH',
  'SOL',
  'HYPE',
  'XRP',
  'DOGE',
  'SUI',
  'BNB',
  'AVAX',
  'LINK',
  'ADA',
  'LTC',
  'AAVE',
  'ARB',
  'OP',
  'UNI',
  'NEAR',
  'APT',
  'SEI',
  'INJ',
  'TIA',
  'WIF',
  'ONDO',
  'ENA',
  'JUP',
  'kPEPE',
  'kBONK',
  'kSHIB',
  'FARTCOIN',
  'POPCAT',
  'PNUT',
  'WLD',
  'PENDLE',
  'TAO',
  'ZEC',
  'TRUMP',
  'PENGU',
  'VIRTUAL',
  'DOT',
  'BCH',
  'TON',
  'FIL',
  'ATOM',
  'RENDER',
  'TRX',
];

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms))]);
}

function stripBigIntFields(obj) {
  return JSON.parse(
    JSON.stringify(obj, (key, val) => {
      if (key.endsWith('Big')) return undefined;
      return typeof val === 'bigint' ? formatDec(val) : val;
    }),
  );
}

/**
 * Coarsen a per-account dollar string before writing to a public CI artifact so exact-cent
 * on-chain amounts cannot be fingerprinted back to a wallet while preserving exact sign (>0/<0/0)
 * and >99.9% aggregate accuracy across cohorts.
 */
function coarsenUsdString(decStr, { sig2 = false } = {}) {
  const n = Number(decStr);
  if (!Number.isFinite(n) || n === 0) return '0';
  const sign = n < 0 ? -1 : 1;
  const a = Math.abs(n);
  let rounded;
  if (sig2) {
    if (a >= 10_000) rounded = Math.round(a / 500) * 500;
    else if (a >= 1_000) rounded = Math.round(a / 50) * 50;
    else if (a >= 100) rounded = Math.round(a / 10) * 10;
    else if (a >= 10) rounded = Math.round(a);
    else rounded = Math.max(1, Math.round(a));
  } else if (a >= 10) {
    rounded = Math.round(a);
  } else {
    rounded = Math.max(0.1, Math.round(a * 10) / 10);
  }
  return String(sign * rounded);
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

function scrubVariantMap(map) {
  const out = {};
  for (const [k, v] of Object.entries(map ?? {})) {
    out[k] = {
      ...v,
      cautiousDelta: coarsenUsdString(v.cautiousDelta),
      generousDelta: coarsenUsdString(v.generousDelta),
      ...(v.safeVaultUsd !== undefined ? { safeVaultUsd: coarsenUsdString(v.safeVaultUsd, { sig2: true }) } : {}),
      ...(v.keptSafeUsd !== undefined ? { keptSafeUsd: coarsenUsdString(v.keptSafeUsd, { sig2: true }) } : {}),
    };
  }
  return out;
}

function scrubRowForPublicArtifact(row, { includeExampleSentence = false } = {}) {
  const scrubbedGuardians = scrubVariantMap(row.guardian?.guardians);
  const scrubbedPlainStops = scrubVariantMap(row.guardian?.plainStops);
  const scrubbedSentences = {};
  for (const [sId, variants] of Object.entries(row.sentences ?? {})) {
    scrubbedSentences[sId] = scrubVariantMap(variants);
  }
  const scrubbedIdeas = scrubVariantMap(row.ideas);

  // Coarsen `lastYear` into 2-sig-fig rounded whole dollars so no exact fee/loss fingerprint exists
  const ly = row.lastYear;
  const feesR = parseDec(coarsenUsdString(ly.fees, { sig2: true }));
  const forcedR = parseDec(coarsenUsdString(ly.forcedCloses, { sig2: true }));
  const afterR = parseDec(coarsenUsdString(ly.afterLoss, { sig2: true }));
  const avoidR = add(add(feesR, forcedR), afterR);
  const netR = parseDec(coarsenUsdString(ly.netResult, { sig2: true }));

  let coarseSentence = null;
  if (includeExampleSentence && ly.eligible) {
    const period = coarseSpanPhrase(ly.spanDays ?? 0, Boolean(ly.truncated));
    const parts = `about ${formatUsd(feesR)} in fees, ${formatUsd(forcedR)} in forced closes, and ${formatUsd(afterR)} in trades right after a loss`;
    if (netR < ZERO) {
      const lostAbs = abs(netR);
      coarseSentence =
        avoidR <= lostAbs
          ? `${period}, trading cost about ${formatUsd(lostAbs)}; roughly ${formatUsd(avoidR)} of that was avoidable (${parts}).`
          : `${period}, trading cost about ${formatUsd(lostAbs)} net, after roughly ${formatUsd(avoidR)} in avoidable drag (${parts}).`;
    } else {
      coarseSentence = `${period}, this account made about ${formatUsd(netR)} net, after roughly ${formatUsd(avoidR)} in avoidable drag (${parts}).`;
    }
  }

  const pa = ly.pageAudit ?? {};
  const scrubbedPageAudit = {
    ...pa,
    totalLosingTradeLossUsd: coarsenUsdString(pa.totalLosingTradeLossUsd ?? '0', { sig2: true }),
    lossPastUsual1xUsd: coarsenUsdString(pa.lossPastUsual1xUsd ?? '0', { sig2: true }),
    lossPastUsual15xUsd: coarsenUsdString(pa.lossPastUsual15xUsd ?? '0', { sig2: true }),
    winnersDippedProfitUsd: coarsenUsdString(pa.winnersDippedProfitUsd ?? '0', { sig2: true }),
    extraFee1mTouchUsd: coarsenUsdString(pa.extraFee1mTouchUsd ?? '0'),
    extraFee1mStrictUsd: coarsenUsdString(pa.extraFee1mStrictUsd ?? '0'),
    totalTakerExtraUpperBoundUsd: coarsenUsdString(pa.totalTakerExtraUpperBoundUsd ?? '0', { sig2: true }),
  };

  return {
    id: row.id,
    sizeBucket: row.sizeBucket,
    fate: row.fate,
    discoverySource: row.discoverySource,
    fillsTruncated: row.fillsTruncated,
    equityAnchorKnown: row.equityAnchorKnown,
    totalOrders: Math.max(5, Math.round((row.totalOrders ?? 5) / 5) * 5),
    liveSnapshot: row.liveSnapshot,
    guardian: {
      baselineLiquidations: row.guardian?.baselineLiquidations ?? 0,
      totalOrders: Math.max(5, Math.round((row.guardian?.totalOrders ?? 5) / 5) * 5),
      guardians: scrubbedGuardians,
      plainStops: scrubbedPlainStops,
    },
    sentences: scrubbedSentences,
    lastYear: {
      eligible: Boolean(ly.eligible),
      truncated: Boolean(ly.truncated),
      tradesBucket: coarseTradesBucket(ly.tradesCount ?? 0),
      avoidableTotal: formatDec(avoidR),
      sentence: coarseSentence,
      pageAudit: scrubbedPageAudit,
    },
    ideas: scrubbedIdeas,
  };
}

/** Pick a broad coin mix so every shard sees enough live trades even when partitioning across 20 shards. */
function coinsForShard(shardIndex, shardTotal, listedSet) {
  const pool = DISCOVERY_POOL.filter((c) => listedSet.has(c));
  const chosen = [];
  // Always include top liquid majors so shard-ownership filtering (`1/shardTotal`) fills quickly
  const majors = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'].filter((c) => listedSet.has(c));
  for (const m of majors) chosen.push(m);
  const rest = pool.filter((c) => !chosen.includes(c));
  const altCount = shardTotal >= 10 ? 14 : 10;
  for (let i = 0; i < altCount && rest.length > 0; i += 1) {
    const pick = rest[((shardIndex - 1) * 3 + i * Math.max(1, Math.floor(rest.length / altCount))) % rest.length];
    if (!chosen.includes(pick)) chosen.push(pick);
  }
  return chosen;
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners (GITHUB_ACTIONS=true).');
  }

  const candlesFile = process.argv[2];
  const outFile = process.argv[3];
  const shardIndex = Math.max(1, Number(process.env.SHARD_INDEX ?? '1'));
  const shardTotal = Math.max(1, Number(process.env.SHARD_TOTAL ?? '1'));
  const targetHumans = Math.max(5, Number(process.env.TARGET_PER_SHARD ?? '65'));
  const maxMinutes = Math.max(3, Number(process.env.MAX_MINUTES ?? '22'));

  if (!candlesFile || !outFile) {
    throw new Error('Usage: node fetch-shard.mjs <candles-bundle.json.gz> <shard-out.json>');
  }

  const startedMs = Date.now();
  const deadlineMs = startedMs + maxMinutes * 60_000;

  const bundle = JSON.parse(gunzipSync(fs.readFileSync(candlesFile)).toString('utf8'));
  const marketMap = new Map(bundle.markets.map((m) => [m.coin, { ...m, tiers: buildMarginTiers(m.marginTiers, m.maxLeverage) }]));
  const listedSet = new Set(marketMap.keys());
  const candlesByCoin = normalizeCandles(bundle.candles);

  const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
  const reader = practice.createPublicReplayReader({
    warn: () => undefined,
  });

  const stats = {
    shardIndex,
    shardTotal,
    candidatesTried: 0,
    humansAccepted: 0,
    botsExcluded: 0,
    vaultsExcluded: 0,
    insufficientExcluded: 0,
    errorsSkipped: 0,
    botReasons: {},
    byDiscoverySource: { live_trades: 0, transfer_hop: 0, sub_account: 0 },
  };

  const summaries = [];
  let exampleSentencesKept = 0;
  const MAX_EXAMPLE_SENTENCES_PER_SHARD = 6;
  const seenAddr = new Set();
  // Interleaved queues so anti-survivorship hop accounts get evaluated alongside live traders!
  const hopQueue = [];
  const liveQueue = [];
  const coins = coinsForShard(shardIndex, shardTotal, listedSet);
  console.log(`Shard ${shardIndex}/${shardTotal}: target=${targetHumans} humans, budget=${maxMinutes}m, coins=[${coins.join(', ')}]`);

  const enqueue = (addr, source) => {
    if (typeof addr !== 'string') return;
    const norm = addr.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(norm) || seenAddr.has(norm)) return;
    seenAddr.add(norm);
    // Strict disjoint shard partitioning: only the single owning shard ever evaluates `norm`!
    if (shardForAddress(norm, shardTotal) !== shardIndex) return;
    if (source === 'live_trades') liveQueue.push({ addr: norm, source });
    else hopQueue.push({ addr: norm, source });
  };

  const harvestLiveWave = async () => {
    try {
      const found = await withTimeout(reader.traders(coins), 16_000);
      for (const a of found) enqueue(a, 'live_trades');
    } catch {
      // Transient WS hiccup; retry on next wave
    }
  };

  try {
    // Seed 2 initial live waves (20 seconds) across our shard's diverse coin mix
    await harvestLiveWave();
    if (liveQueue.length < 40) await harvestLiveWave();

    let turnCounter = 0;
    while (summaries.length < targetHumans && Date.now() < deadlineMs) {
      // Alternate: prioritize transfer-hop & sub-account addresses (anti-survivorship!) every other pick when available
      let next = null;
      if (hopQueue.length > 0 && (turnCounter % 2 === 1 || liveQueue.length === 0)) {
        next = hopQueue.shift();
      } else if (liveQueue.length > 0) {
        next = liveQueue.shift();
      } else {
        await harvestLiveWave();
        if (liveQueue.length === 0 && hopQueue.length === 0) break;
        continue;
      }
      turnCounter += 1;
      stats.candidatesTried += 1;

      try {
        let addr = next.addr;
        let fillsRes = await withTimeout(reader.fills(addr, 'person'), 35_000);
        if (fillsRes.lines.length === 0) {
          // Might be an agent/trading key — resolve master account only if this shard owns the master too!
          const role = await withTimeout(reader.role(addr), 25_000).catch(() => ({ is: 'never used' }));
          if (role.is === 'trading key') {
            const master = role.of.trim().toLowerCase();
            if (!seenAddr.has(master) && shardForAddress(master, shardTotal) === shardIndex) {
              seenAddr.add(master);
              addr = master;
              fillsRes = await withTimeout(reader.fills(addr, 'person'), 35_000);
            } else {
              stats.insufficientExcluded += 1;
              continue;
            }
          } else {
            stats.insufficientExcluded += 1;
            continue;
          }
        }

        // Fast pre-screen on fills BEFORE fetching record / moves / funding / live account!
        const nowMs = Date.now();
        const preCls = classifyAccount({
          fills: fillsRes.lines,
          fillsFromMs: fillsRes.fromMs,
          nowMs,
        });
        if (preCls.kind === 'bot') {
          stats.botsExcluded += 1;
          for (const r of preCls.reasons) stats.botReasons[r] = (stats.botReasons[r] ?? 0) + 1;
          continue;
        }
        if (preCls.kind === 'insufficient') {
          stats.insufficientExcluded += 1;
          continue;
        }

        // Confirmed human candidate — fetch full public record, moves (365d), funding (365d), sub-accounts, and live open orders
        const yearAgoMs = nowMs - 365 * DAY_MS;
        const firstFillMs = fillsRes.lines.length > 0 ? fillsRes.lines[0].atMs : yearAgoMs;
        const historySinceMs = Math.max(yearAgoMs, firstFillMs - 7 * DAY_MS);

        const [recordRes, movesRes, fundingRes, othersRes, liveRes] = await Promise.allSettled([
          withTimeout(reader.record(addr, 'person'), 30_000),
          withTimeout(reader.moves(addr, historySinceMs, 'person'), 35_000),
          withTimeout(reader.funding(addr, { fromMs: historySinceMs, untilMs: nowMs }, 'person'), 40_000),
          withTimeout(reader.others(addr), 25_000),
          // Sample live open orders for empirical stop-usage rate (0 REST weight, fast 4.5s cap)
          withTimeout(reader.account(addr), 4_500),
        ]);

        const record = recordRes.status === 'fulfilled' ? recordRes.value : null;
        const moves = movesRes.status === 'fulfilled' ? movesRes.value.lines : [];
        const funding = fundingRes.status === 'fulfilled' && fundingRes.value ? fundingRes.value : [];
        const subAccounts = othersRes.status === 'fulfilled' ? othersRes.value : [];
        const liveAcc = liveRes.status === 'fulfilled' ? liveRes.value : null;

        // Harvest anti-survivorship candidates from transfer counterparties & sub-accounts (never logged!)
        for (let m = 0; m < moves.length && hopQueue.length < 300; m += 1) {
          if (moves[m].other) enqueue(moves[m].other, 'transfer_hop');
        }
        for (let s = 0; s < subAccounts.length && hopQueue.length < 300; s += 1) {
          enqueue(subAccounts[s].address, 'sub_account');
        }

        // Compute live open-position stop coverage (empirical base rate for S7_leave!)
        let liveSnapshot = null;
        if (liveAcc) {
          const openPositions = liveAcc.lists.flatMap((l) => l.positions).filter((p) => p.size !== 0n);
          const stopCoins = new Set(liveAcc.orders.filter((o) => o.kind === 'stop' && o.closesOnly).map((o) => o.coin));
          let withoutStop = 0;
          for (const p of openPositions) {
            if (!stopCoins.has(p.coin)) withoutStop += 1;
          }
          liveSnapshot = { openPositions: openPositions.length, withoutStop };
        }

        const recordPoints = record?.points ?? [];
        const finalCls = classifyAccount({
          fills: fillsRes.lines,
          moves,
          recordPoints,
          fillsFromMs: fillsRes.fromMs,
          nowMs,
          openPositionCount: liveSnapshot?.openPositions ?? 0,
        });

        if (finalCls.kind === 'bot') {
          stats.botsExcluded += 1;
          for (const r of finalCls.reasons) stats.botReasons[r] = (stats.botReasons[r] ?? 0) + 1;
          continue;
        }
        if (finalCls.kind === 'vault') {
          stats.vaultsExcluded += 1;
          continue;
        }
        if (finalCls.kind !== 'human') {
          stats.insufficientExcluded += 1;
          continue;
        }

        // Convert BigInt fills/funding/moves to canonical string inputs for exact BigInt reconstructor
        // Use a cryptographically random row ID completely independent of any wallet address!
        const rowId = randomRowId();
        const rawForReplay = {
          id: rowId,
          fillsFromMs: fillsRes.fromMs,
          fills: fillsRes.lines.map((f) => ({
            orderId: f.orderId,
            coin: f.coin,
            side: f.side,
            price: formatDec(f.price),
            size: formatDec(f.size),
            before: formatDec(f.before),
            made: f.made === null ? null : formatDec(f.made),
            taker: f.taker,
            fee: formatDec(f.fee),
            feeCoin: f.feeCoin,
            liquidates: f.liquidates,
            atMs: f.atMs,
          })),
          funding: funding.map((r) => ({
            coin: r.coin,
            size: formatDec(r.size),
            rate: formatDec(r.rate),
            amount: formatDec(r.amount),
            atMs: r.atMs,
            samples: r.samples ?? 1,
          })),
          moves: moves.map((m) => ({
            what: m.what,
            coin: m.coin,
            amount: formatDec(m.amount),
            fee: formatDec(m.fee),
            worth: formatDec(m.worth),
            atMs: m.atMs,
          })),
          recordPoints: recordPoints.map((p) => ({
            atMs: p.atMs,
            worth: formatDec(p.worth),
            made: formatDec(p.made),
          })),
          liveSnapshot,
        };

        const acct = reconstructAccount(rawForReplay, { candlesByCoin, marketMap });
        if (!acct.equityAnchorKnown && acct.initialCash <= 0n) {
          stats.insufficientExcluded += 1;
          continue;
        }

        // Run ALL 4 replay workloads IN-MEMORY! Raw fills are discarded immediately afterwards!
        const guardian = evaluateGuardianOnAccount(acct);
        const sentences = evaluateAllSentencesOnAccount(acct);
        const lastYear = computeYourLastYear(acct, { nowMs });
        const ideas = evaluateMeasurableNonPlanIdeas(acct);

        const includeExampleSentence = lastYear.eligible && exampleSentencesKept < MAX_EXAMPLE_SENTENCES_PER_SHARD;
        if (includeExampleSentence) exampleSentencesKept += 1;

        const rawRow = stripBigIntFields({
          id: rowId,
          sizeBucket: finalCls.sizeBucket,
          fate: finalCls.fate,
          discoverySource: next.source,
          fillsTruncated: acct.fillsTruncated,
          equityAnchorKnown: acct.equityAnchorKnown,
          totalOrders: acct.totalOrders,
          liveSnapshot,
          guardian,
          sentences,
          lastYear,
          ideas,
        });
        const summaryRow = scrubRowForPublicArtifact(rawRow, { includeExampleSentence });

        summaries.push(summaryRow);
        stats.humansAccepted += 1;
        stats.byDiscoverySource[next.source] = (stats.byDiscoverySource[next.source] ?? 0) + 1;

        if (summaries.length % 10 === 0 || summaries.length === targetHumans) {
          const elapsedMin = ((Date.now() - startedMs) / 60_000).toFixed(1);
          console.log(
            `  Shard ${shardIndex}: ${summaries.length}/${targetHumans} humans (${elapsedMin}m elapsed; tried=${stats.candidatesTried}, bots=${stats.botsExcluded}, hopsQueued=${hopQueue.length})`,
          );
        }
      } catch {
        stats.errorsSkipped += 1;
      }
    }
  } finally {
    reader.close();
  }

  const output = {
    shardIndex,
    shardTotal,
    elapsedSec: Math.round((Date.now() - startedMs) / 1000),
    stats,
    summaries,
  };

  // Hard privacy gate: refuse to write if ANY raw 0x address or tx hash appears anywhere!
  assertAnonymizedForPublicRepo(output, `shard_${shardIndex}`);

  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2));
  console.log(`Shard ${shardIndex} finished: ${summaries.length} anonymized human accounts written to ${outFile}.`);
}

await main();
