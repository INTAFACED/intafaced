#!/usr/bin/env node
/**
 * The people come from REPLAY's own selection (`tooling/replay-lines/fetch-shard.mjs`), changed only where it judged them: here each one's
 * year is counted by `count.mjs`. Nothing about a single account is written or logged. GitHub's runners only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { classifyAccount, shardForAddress } from '../replay-lines/classifier.mjs';
import { countOne, emptyCount } from './count.mjs';
import { assertAnonymizedForPublicRepo } from '../replay-lines/classifier.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;
const CONCURRENCY = 2; // people being chosen at once
const COUNTING = 2; // years being counted at once
const WAITING = 3; // chosen and not yet counted, at most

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
  const targetAlts = includeBtcEth ? 12 : 16;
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

  const outFile = process.argv[2];
  const shardIndex = Math.max(1, Number(process.env.SHARD_INDEX ?? '1'));
  const shardTotal = Math.max(1, Number(process.env.SHARD_TOTAL ?? '1'));
  const targetHumans = Math.max(5, Number(process.env.TARGET_PER_SHARD ?? '60'));
  const maxMinutes = Math.max(3, Number(process.env.MAX_MINUTES ?? '26'));

  if (!outFile) {
    throw new Error('Usage: node fetch-shard.mjs <candles-bundle.json.gz> <shard-out.json>');
  }

  const startedMs = Date.now();
  const deadlineMs = startedMs + maxMinutes * 60_000;

  const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
  const reader = practice.createPublicReplayReader({
    warn: () => undefined,
    dedicatedWeightPerMin: 380,
  });

  const listedSet = new Set((await reader.markets()).map((m) => m.coin));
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

  const rollup = { totalAccounts: 0 };
  const count = emptyCount();
  const errors = {};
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

  const chosen = [];
  let choosing = CONCURRENCY;
  const processCandidate = async (next) => {
    stats.candidatesTried += 1;
    try {
      let addr = next.addr;
      let fillsRes = await withTimeout(reader.fills(addr, 'person'), 240_000);
      if (fillsRes.lines.length === 0) {
        const role = await withTimeout(reader.role(addr), 240_000).catch(() => ({ is: 'never used' }));
        if (role.is === 'trading key') {
          const master = role.of.trim().toLowerCase();
          if (!seenAddr.has(master) && shardForAddress(master, shardTotal) === shardIndex) {
            seenAddr.add(master);
            addr = master;
            fillsRes = await withTimeout(reader.fills(addr, 'person'), 240_000);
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
            withTimeout(reader.others(addr), 240_000),
            withTimeout(reader.moves(addr, nowMs - 180 * DAY_MS, 'person'), 240_000),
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

      const [recordRes, movesRes, othersRes, liveRes] = await Promise.allSettled([
        withTimeout(reader.record(addr, 'person'), 240_000),
        withTimeout(reader.moves(addr, historySinceMs, 'person'), 240_000),
        withTimeout(reader.others(addr), 240_000),
        sampleLive ? withTimeout(reader.account(addr), 240_000) : Promise.resolve(null),
      ]);

      const record = recordRes.status === 'fulfilled' ? recordRes.value : null;
      const moves = movesRes.status === 'fulfilled' ? movesRes.value.lines : [];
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

      chosen.push({ addr, cls: finalCls, source: next.source });
    } catch (e) {
      failed('choosing', e);
    }
  };

  const failed = (where, e) => {
    const why = /timeout/.test(e?.message)
      ? 'timeout'
      : (/^(busy|no answer|a fee in another coin|not a number)/.exec(e?.message)?.[1] ?? 'other');
    errors[`${where}: ${why}`] = (errors[`${where}: ${why}`] ?? 0) + 1;
    stats.errorsSkipped += 1;
  };

  try {
    // Seed 2 initial live waves before launching concurrent workers
    await harvestLiveWave();
    if (liveQueue.length < 30) await harvestLiveWave();

    const workers = Array.from({ length: CONCURRENCY }, async () => {
      for (;;) {
        if (rollup.totalAccounts >= targetHumans || Date.now() >= deadlineMs) break;
        if (chosen.length >= WAITING) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        const next = await popNext();
        if (!next) break;
        await processCandidate(next);
      }
      choosing -= 1;
    });
    // A year that was begun is always finished, however big: dropping the slow ones would leave only small accounts in the number.
    const counters = Array.from({ length: COUNTING }, async () => {
      while (rollup.totalAccounts < targetHumans && Date.now() < deadlineMs) {
        const who = chosen.shift();
        if (!who) {
          if (choosing === 0) break;
          await new Promise((r) => setTimeout(r, 500));
          continue;
        }
        rollup.totalAccounts += 1;
        try {
          await countOne(count, who.addr, who.cls);
          stats.humansAccepted += 1;
          stats.byDiscoverySource[who.source] = (stats.byDiscoverySource[who.source] ?? 0) + 1;
        } catch (e) {
          rollup.totalAccounts -= 1;
          failed('counting', e);
        }
      }
    });
    await Promise.all([...workers, ...counters]);
    stats.chosenButNoTimeLeft = chosen.length;
  } finally {
    reader.close();
  }

  delete stats.shardIndex;
  const output = { count, stats, errors, minutes: Math.round((Date.now() - startedMs) / 60_000) };
  assertAnonymizedForPublicRepo(output);
  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(output, null, 2));
  console.log(`Shard ${shardIndex} finished with ${rollup.totalAccounts} accounts`);
}

await main();
