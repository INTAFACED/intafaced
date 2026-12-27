#!/usr/bin/env node
/**
 * Parallel GitHub-runner shard worker for the final three-point settling replay:
 *   1. Exact S7 app stop (`dangers.ts` `shield` / `leave.ts:46` `proposeStop`) vs coin-scaled & 8% stops
 *   2. One-bad-day ruin promise (forced closes + >50% single-day trading loss + median hurt cost)
 *   3. Exact account-level carry-forward `Next Clip` and `Stop Ratchet` (live open size + ex-top-3)
 *
 * ZERO per-person rows, addresses, raw fills, or exact per-account figures ever leave RAM.
 * Refuses to run outside GitHub Actions (`GITHUB_ACTIONS=true`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { buildDailyIndex } from './beta-two.mjs';
import { classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { buildMarginTiers, formatDec } from './money.mjs';
import { normalizeCandles, reconstructAccount } from './reconstruct.mjs';
import { evaluateSettleThreeOnAccount } from './settle-three.mjs';
import { createSettleThreeRollup, finalizeSettleThreeRollup, foldSettleThreeIntoRollup } from './settle-three-rollup.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;
const CONCURRENCY = 3;

const COINS_POOL = [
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

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners (GITHUB_ACTIONS=true).');
  }

  const candlesFile = process.argv[2];
  const outFile = process.argv[3];
  const shardIndex = Math.max(1, Number(process.env.SHARD_INDEX ?? '1'));
  const shardTotal = Math.max(1, Number(process.env.SHARD_TOTAL ?? '1'));
  const targetHumans = Math.max(4, Number(process.env.TARGET_PER_SHARD ?? '20'));
  const maxMinutes = Math.max(3, Number(process.env.MAX_MINUTES ?? '16'));

  if (!candlesFile || !outFile) {
    throw new Error('Usage: node fetch-shard-settle3.mjs <candles-bundle.json.gz> <shard-out.json>');
  }

  const EARLIER_FROM_MS = Date.parse('2026-12-26T00:00:00Z');
  const EARLIER = [
    [EARLIER_FROM_MS, Date.parse('2026-12-26T05:28:30Z')],
    [Date.parse('2026-12-27T03:30:00Z'), Date.parse('2026-12-27T05:26:00Z')],
  ];
  const startedMs = Date.now();
  const deadlineMs = startedMs + maxMinutes * 60_000;

  const bundle = JSON.parse(gunzipSync(fs.readFileSync(candlesFile)).toString('utf8'));
  const marketMap = new Map(bundle.markets.map((m) => [m.coin, { ...m, tiers: buildMarginTiers(m.marginTiers, m.maxLeverage) }]));
  const listedSet = new Set(marketMap.keys());
  const candlesByCoin = normalizeCandles(bundle.candles);
  const dailyIndex = buildDailyIndex(candlesByCoin);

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
    seenBeforeExcluded: 0,
    errorsSkipped: 0,
    byDiscoverySource: { live_trades: 0, transfer_hop: 0, sub_account: 0 },
  };

  const rollup = createSettleThreeRollup({ shardIndex, shardTotal });
  const seenAddr = new Set();
  const hopQueue = [];
  const liveQueue = [];

  const coins = COINS_POOL.filter((c) => listedSet.has(c));
  // Everybody on the exchange's public list who traded this month, in an order that has nothing to do with how they did.
  const list = await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard')).json();
  for (const row of list.leaderboardRows ?? []) {
    const addr = String(row.ethAddress ?? '').toLowerCase();
    const month = Object.fromEntries(row.windowPerformances ?? []).month;
    if (!/^0x[0-9a-f]{40}$/.test(addr) || !(Number(month?.vlm) > 1000) || shardForAddress(addr, shardTotal) !== shardIndex) continue;
    seenAddr.add(addr);
    liveQueue.push({ addr, source: 'live_trades' });
  }
  liveQueue.sort((x, y) => (x.addr.slice(-8) < y.addr.slice(-8) ? -1 : 1));
  console.log(`  Shard ${shardIndex}: ${liveQueue.length} candidates from the public list`);
  console.log(
    `Settle-Three shard ${shardIndex}/${shardTotal}: target=${targetHumans} humans, budget=${maxMinutes}m, coins=${coins.length}`,
  );

  const enqueue = (addr, source, { ownedByParent = false } = {}) => {
    if (typeof addr !== 'string') return;
    const norm = addr.trim().toLowerCase();
    if (!/^0x[0-9a-f]{40}$/.test(norm) || seenAddr.has(norm)) return;
    seenAddr.add(norm);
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
        // transient WS hiccup
      } finally {
        harvestPromise = null;
      }
    })();
    return harvestPromise;
  };

  let turnCounter = 0;
  let botProbeCounter = 0;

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
      let fillsRes = await withTimeout(reader.fills(addr, 'person'), 65_000);
      if (fillsRes.lines.length === 0) {
        const role = await withTimeout(reader.role(addr), 35_000).catch(() => ({ is: 'never used' }));
        if (role.is === 'trading key') {
          const master = role.of.trim().toLowerCase();
          if (!seenAddr.has(master) && shardForAddress(master, shardTotal) === shardIndex) {
            seenAddr.add(master);
            addr = master;
            fillsRes = await withTimeout(reader.fills(addr, 'person'), 65_000);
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
      const preCls = classifyAccount({ fills: fillsRes.lines, fillsFromMs: fillsRes.fromMs, nowMs });
      if (preCls.kind === 'bot') {
        stats.botsExcluded += 1;
        botProbeCounter += 1;
        if (hopQueue.length < 24 && botProbeCounter % 4 === 0 && Date.now() < deadlineMs - 45_000) {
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
      // Only people the runs 51901053050, 52055839279 and 52059539432 cannot hold: they took whoever was trading at that moment.
      if (next.source === 'transfer_hop' ||
        next.source === 'sub_account' ||
        fillsRes.fromMs > EARLIER_FROM_MS ||
        fillsRes.lines.some((f) => EARLIER.some(([from, until]) => f.atMs >= from && f.atMs <= until))) {
        stats.seenBeforeExcluded += 1;
        return;
      }

      const yearAgoMs = nowMs - 365 * DAY_MS;
      const firstFillMs = fillsRes.lines.length > 0 ? fillsRes.lines[0].atMs : yearAgoMs;
      const historySinceMs = Math.max(yearAgoMs, firstFillMs - 7 * DAY_MS);

      const [recordRes, movesRes, fundingRes, othersRes] = await Promise.allSettled([
        withTimeout(reader.record(addr, 'person'), 50_000),
        withTimeout(reader.moves(addr, historySinceMs, 'person'), 55_000),
        withTimeout(reader.funding(addr, { fromMs: historySinceMs, untilMs: nowMs }, 'person'), 55_000),
        withTimeout(reader.others(addr), 20_000),
      ]);

      const record = recordRes.status === 'fulfilled' ? recordRes.value : null;
      const moves = movesRes.status === 'fulfilled' ? movesRes.value.lines : [];
      const funding = fundingRes.status === 'fulfilled' && Array.isArray(fundingRes.value) ? fundingRes.value : [];
      const subAccounts = othersRes.status === 'fulfilled' ? othersRes.value : [];

      for (let m = 0; m < moves.length && hopQueue.length < 200; m += 1) {
        if (moves[m].other) enqueue(moves[m].other, 'transfer_hop');
      }
      for (let s = 0; s < subAccounts.length && hopQueue.length < 200; s += 1) {
        enqueue(subAccounts[s].address, 'sub_account', { ownedByParent: true });
      }

      const recordPoints = record?.points ?? [];
      const finalCls = classifyAccount({
        fills: fillsRes.lines,
        moves,
        recordPoints,
        fillsFromMs: fillsRes.fromMs,
        nowMs,
        openPositionCount: 0,
      });

      if (finalCls.kind === 'bot') {
        stats.botsExcluded += 1;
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
      };

      const acct = reconstructAccount(rawForReplay, { candlesByCoin, marketMap });
      if (!acct.equityAnchorKnown && acct.initialCash <= 0n) {
        stats.insufficientExcluded += 1;
        return;
      }
      if (rollup.totalAccounts >= targetHumans) return;

      const evalResult = evaluateSettleThreeOnAccount(acct, dailyIndex);

      foldSettleThreeIntoRollup(rollup, {
        bucket: finalCls.sizeBucket,
        fate: finalCls.fate,
        discoverySource: next.source,
        fillsTruncated: acct.fillsTruncated,
        evalResult,
      });

      stats.humansAccepted += 1;
      stats.byDiscoverySource[next.source] = (stats.byDiscoverySource[next.source] ?? 0) + 1;

      if (rollup.totalAccounts % 5 === 0 || rollup.totalAccounts === targetHumans) {
        const elapsedMin = ((Date.now() - startedMs) / 60_000).toFixed(1);
        console.log(
          `  Shard ${shardIndex}: ${rollup.totalAccounts}/${targetHumans} humans (${elapsedMin}m; tried=${stats.candidatesTried}, bots=${stats.botsExcluded}, drift=${rollup.zeroTriggerDriftCount})`,
        );
      }
    } catch {
      stats.errorsSkipped += 1;
    }
  };

  try {
    await harvestLiveWave();
    if (liveQueue.length < 20) await harvestLiveWave();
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

  const output = finalizeSettleThreeRollup(rollup);
  output.elapsedSec = Math.round((Date.now() - startedMs) / 1000);
  output.shardStats = stats;
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2));
  console.log(`Shard ${shardIndex} finished: folded ${rollup.totalAccounts} humans (drift=${rollup.zeroTriggerDriftCount}).`);
}

await main();
