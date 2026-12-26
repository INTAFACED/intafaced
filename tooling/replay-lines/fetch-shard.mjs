#!/usr/bin/env node
/**
 * Parallel GitHub-runner shard worker (ZERO per-person rows written to disk):
 *   1. Discovers diverse public Hyperliquid accounts via:
 *      - Live `trades` WebSocket across majors (shards 1-8) and retail alts/memes (shards 9-24)
 *      - Anti-survivorship 1-hop `moves().other` transfer counterparties & `others()` sub-accounts
 *        (explicitly capturing dormant, left, and force-closed accounts!)
 *   2. Partitions ownership strictly across shards via `shardForAddress(addr, shardTotal) === shardIndex`
 *      (sub-accounts of owned addresses stay owned by that same shard, preserving 100% disjointness!).
 *   3. Runs 4 concurrent workers sharing one polite 960 weight/min runner budget (20% headroom below
 *      Hyperliquid's 1,200/min IP ceiling, with automatic 429 backoff).
 *   4. Reconstructs & evaluates EVERY confirmed hand-traded human account IN-MEMORY and folds
 *      it straight into an additive shard-level rollup (`shard_rollup_v1`) — ZERO per-person
 *      rows, addresses, raw fills, order counts, or exact per-account figures ever leave RAM!
 *
 * Refuses to run outside GitHub Actions (`GITHUB_ACTIONS=true`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { evaluateGuardianOnAccount } from './guardian.mjs';
import { evaluateMeasurableNonPlanIdeas } from './ideas100.mjs';
import { computeYourLastYear } from './last-year.mjs';
import { buildMarginTiers, formatDec } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { evaluateAllSentencesOnAccount } from './sentences.mjs';
import { createShardRollup, finalizeShardRollup, foldAccountIntoRollup } from './shard-rollup.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;
const CONCURRENCY = 3;

const MAJORS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'];
const RETAIL_ALTS = [
  'SOL',
  'HYPE',
  'DOGE',
  'XRP',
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

/**
 * Diversified coin selection across shards:
 *   - First third of shards include BTC/ETH majors (ensuring mid/large accounts are well represented)
 *   - Remaining two thirds focus on high-activity retail alts/memes (much higher human:bot ratio!)
 */
function coinsForShard(shardIndex, shardTotal, listedSet) {
  const chosen = [];
  const includeBtcEth = shardTotal <= 4 || shardIndex <= Math.ceil(shardTotal / 3);
  const seedMajors = (includeBtcEth ? MAJORS : ['SOL', 'HYPE', 'XRP', 'DOGE']).filter((c) => listedSet.has(c));
  for (const m of seedMajors) chosen.push(m);
  const pool = RETAIL_ALTS.filter((c) => listedSet.has(c) && !chosen.includes(c));
  const targetAlts = shardTotal >= 40 ? 20 : includeBtcEth ? 12 : 16;
  for (let i = 0; i < targetAlts && pool.length > 0; i += 1) {
    const pick = pool[((shardIndex - 1) * 5 + i * Math.max(1, Math.floor(pool.length / targetAlts))) % pool.length];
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
  const targetHumans = Math.max(5, Number(process.env.TARGET_PER_SHARD ?? '60'));
  const maxMinutes = Math.max(3, Number(process.env.MAX_MINUTES ?? '26'));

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
    dedicatedWeightPerMin: 960,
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

  const rollup = createShardRollup({ shardIndex, shardTotal });
  const maxExamplesPerShard = Math.max(2, Math.ceil(32 / shardTotal));
  const seenAddr = new Set();
  const hopQueue = [];
  const liveQueue = [];
  const coins = coinsForShard(shardIndex, shardTotal, listedSet);
  console.log(
    `Shard ${shardIndex}/${shardTotal}: target=${targetHumans} humans, budget=${maxMinutes}m, concurrency=${CONCURRENCY}, coins=[${coins.join(', ')}]`,
  );

  const enqueue = (addr, source, { ownedByParent = false } = {}) => {
    if (typeof addr !== 'string') return;
    const norm = addr.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(norm) || seenAddr.has(norm)) return;
    seenAddr.add(norm);
    // Strict disjoint shard partitioning: sub-accounts of an already-owned master stay on this shard!
    if (!ownedByParent && shardForAddress(norm, shardTotal) !== shardIndex) return;
    if (source === 'live_trades') liveQueue.push({ addr: norm, source });
    else hopQueue.push({ addr: norm, source });
  };

  let harvestPromise = null;
  const harvestLiveWave = async () => {
    if (harvestPromise) return harvestPromise;
    harvestPromise = (async () => {
      try {
        const found = await withTimeout(reader.traders(coins), 15_000);
        for (const a of found) enqueue(a, 'live_trades');
      } catch {
        // Transient WS hiccup; next wave retries cleanly
      } finally {
        harvestPromise = null;
      }
    })();
    return harvestPromise;
  };

  let turnCounter = 0;
  let botProbeCounter = 0;
  let liveAccountCounter = 0;

  const popNext = async () => {
    while (rollup.totalAccounts < targetHumans && Date.now() < deadlineMs) {
      turnCounter += 1;
      if (hopQueue.length > 0 && (turnCounter % 2 === 1 || liveQueue.length === 0)) {
        return hopQueue.shift();
      }
      if (liveQueue.length > 0) {
        return liveQueue.shift();
      }
      await harvestLiveWave();
      if (liveQueue.length === 0 && hopQueue.length === 0) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    return null;
  };

  const processCandidate = async (next) => {
    stats.candidatesTried += 1;
    try {
      let addr = next.addr;
      let fillsRes = await withTimeout(reader.fills(addr, 'person'), 75_000);
      if (fillsRes.lines.length === 0) {
        const role = await withTimeout(reader.role(addr), 45_000).catch(() => ({ is: 'never used' }));
        if (role.is === 'trading key') {
          const master = role.of.trim().toLowerCase();
          if (!seenAddr.has(master) && shardForAddress(master, shardTotal) === shardIndex) {
            seenAddr.add(master);
            addr = master;
            fillsRes = await withTimeout(reader.fills(addr, 'person'), 75_000);
          } else {
            stats.insufficientExcluded += 1;
            return;
          }
        } else {
          stats.insufficientExcluded += 1;
          return;
        }
      }

      const nowMs = Date.now();
      const preCls = classifyAccount({
        fills: fillsRes.lines,
        fillsFromMs: fillsRes.fromMs,
        nowMs,
      });
      if (preCls.kind === 'bot') {
        stats.botsExcluded += 1;
        for (const r of preCls.reasons) stats.botReasons[r] = (stats.botReasons[r] ?? 0) + 1;
        // Periodically harvest sub-accounts/transfer counterparties from excluded active traders when hopQueue is thin!
        botProbeCounter += 1;
        if (hopQueue.length < 30 && botProbeCounter % 4 === 0 && Date.now() < deadlineMs - 60_000) {
          const [subs, mvs] = await Promise.allSettled([
            withTimeout(reader.others(addr), 15_000),
            withTimeout(reader.moves(addr, nowMs - 180 * DAY_MS, 'person'), 20_000),
          ]);
          if (subs.status === 'fulfilled') {
            for (const s of subs.value) enqueue(s.address, 'sub_account', { ownedByParent: true });
          }
          if (mvs.status === 'fulfilled') {
            for (const m of mvs.value.lines) {
              if (m.other) enqueue(m.other, 'transfer_hop');
            }
          }
        }
        return;
      }
      if (preCls.kind === 'insufficient') {
        stats.insufficientExcluded += 1;
        return;
      }

      const yearAgoMs = nowMs - 365 * DAY_MS;
      const firstFillMs = fillsRes.lines.length > 0 ? fillsRes.lines[0].atMs : yearAgoMs;
      const historySinceMs = Math.max(yearAgoMs, firstFillMs - 7 * DAY_MS);

      liveAccountCounter += 1;
      const sampleLive = liveAccountCounter % 3 === 1;

      const [recordRes, movesRes, fundingRes, othersRes, liveRes] = await Promise.allSettled([
        withTimeout(reader.record(addr, 'person'), 60_000),
        withTimeout(reader.moves(addr, historySinceMs, 'person'), 65_000),
        withTimeout(reader.funding(addr, { fromMs: historySinceMs, untilMs: nowMs }, 'person'), 75_000),
        withTimeout(reader.others(addr), 50_000),
        sampleLive ? withTimeout(reader.account(addr), 5_000) : Promise.resolve(null),
      ]);

      const record = recordRes.status === 'fulfilled' ? recordRes.value : null;
      const moves = movesRes.status === 'fulfilled' ? movesRes.value.lines : [];
      const funding = fundingRes.status === 'fulfilled' && fundingRes.value ? fundingRes.value : [];
      const subAccounts = othersRes.status === 'fulfilled' ? othersRes.value : [];
      const liveAcc = liveRes.status === 'fulfilled' ? liveRes.value : null;

      // Harvest anti-survivorship counterparties & sub-accounts (never logged!)
      for (let m = 0; m < moves.length && hopQueue.length < 300; m += 1) {
        if (moves[m].other) enqueue(moves[m].other, 'transfer_hop');
      }
      for (let s = 0; s < subAccounts.length && hopQueue.length < 300; s += 1) {
        enqueue(subAccounts[s].address, 'sub_account', { ownedByParent: true });
      }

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
        return;
      }
      if (finalCls.kind === 'vault') {
        stats.vaultsExcluded += 1;
        return;
      }
      if (finalCls.kind !== 'human') {
        stats.insufficientExcluded += 1;
        return;
      }

      const rawForReplay = {
        id: randomRowId(),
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
        return;
      }

      if (rollup.totalAccounts >= targetHumans) return;

      const guardian = evaluateGuardianOnAccount(acct);
      const sentences = evaluateAllSentencesOnAccount(acct);
      const lastYear = computeYourLastYear(acct, { nowMs });
      const ideas = evaluateMeasurableNonPlanIdeas(acct);

      foldAccountIntoRollup(
        rollup,
        {
          sizeBucket: finalCls.sizeBucket,
          fate: finalCls.fate,
          discoverySource: next.source,
          fillsTruncated: acct.fillsTruncated,
          totalOrders: acct.totalOrders,
          liveSnapshot,
          guardian,
          sentences,
          lastYear,
          ideas,
        },
        { maxExamplesPerShard },
      );

      stats.humansAccepted += 1;
      stats.byDiscoverySource[next.source] = (stats.byDiscoverySource[next.source] ?? 0) + 1;

      if (rollup.totalAccounts % 10 === 0 || rollup.totalAccounts === targetHumans) {
        const elapsedMin = ((Date.now() - startedMs) / 60_000).toFixed(1);
        console.log(
          `  Shard ${shardIndex}: ${rollup.totalAccounts}/${targetHumans} humans (${elapsedMin}m elapsed; tried=${stats.candidatesTried}, bots=${stats.botsExcluded}, hopsQueued=${hopQueue.length}, drift=${rollup.zeroTriggerDriftCount})`,
        );
      }
    } catch {
      stats.errorsSkipped += 1;
    }
  };

  try {
    // Seed 2 initial live waves before launching concurrent workers
    await harvestLiveWave();
    if (liveQueue.length < 30) await harvestLiveWave();

    const workers = Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        if (rollup.totalAccounts >= targetHumans || Date.now() >= deadlineMs) break;
        const next = await popNext();
        if (!next) break;
        await processCandidate(next);
      }
    });
    await Promise.all(workers);
  } finally {
    reader.close();
  }

  const output = finalizeShardRollup(rollup, {
    elapsedSec: Math.round((Date.now() - startedMs) / 1000),
    stats,
  });

  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2));
  console.log(
    `Shard ${shardIndex} finished: folded ${rollup.totalAccounts} human accounts (zeroTriggerDrift=${rollup.zeroTriggerDriftCount}, hops=${stats.byDiscoverySource.transfer_hop + stats.byDiscoverySource.sub_account}) into ${outFile}.`,
  );
}

await main();
