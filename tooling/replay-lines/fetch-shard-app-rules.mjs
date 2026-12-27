#!/usr/bin/env node
/**
 * One machine of the replay in `app-rules.mjs`: real people from the exchange's public list, in memory, only sums written.
 * Refuses to run outside GitHub's machines, whose addresses share no limit with the beta.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { APP_RULE_ARMS, FOLLOW_ARMS, moneyIn, rebuiltWell, startingMoney, walkTwoWorlds } from './app-rules.mjs';
import { count, createRollup, foldWalk, ownCheck } from './app-rules-rollup.mjs';
import { assertAnonymizedForPublicRepo, classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { abs, buildMarginTiers, formatDec, ZERO } from './money.mjs';
import { INTERVAL_MS, normalizeCandles, reconstructAccount } from './reconstruct.mjs';

/** The two sentences after which money leaves trading, with and without the smaller next order. */
const RUN = [...APP_RULE_ARMS, ...FOLLOW_ARMS].filter((a) => a.sentence !== 'day');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;
const within = (promise, ms) =>
  Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new Error(`no answer in ${ms} ms`)), ms).unref())]);

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners.');
const [candlesFile, moreCandles, outFile] = process.argv.slice(2);
const shard = Number(process.env.SHARD_INDEX);
const shards = Number(process.env.SHARD_TOTAL);
const target = Number(process.env.TARGET_PER_SHARD);
const PATIENCE_MS = 150_000;
const startedMs = Date.now();
const deadlineMs = startedMs + Number(process.env.MAX_MINUTES) * 60_000;

const bundle = JSON.parse(gunzipSync(fs.readFileSync(candlesFile)).toString('utf8'));
const more = JSON.parse(gunzipSync(fs.readFileSync(moreCandles)).toString('utf8'));
for (const [coin, by] of Object.entries(more)) bundle.candles[coin] = { ...bundle.candles[coin], ...by };
const marketMap = new Map(bundle.markets.map((m) => [m.coin, { ...m, tiers: buildMarginTiers(m.marginTiers, m.maxLeverage) }]));
const candlesByCoin = normalizeCandles(bundle.candles);

const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
const reader = practice.createPublicReplayReader({ warn: () => undefined, dedicatedWeightPerMin: 960 });
const rollup = createRollup();

const list = await (await fetch('https://stats-data.hyperliquid.xyz/Mainnet/leaderboard')).json();
const queue = [];
for (const row of list.leaderboardRows ?? []) {
  const addr = String(row.ethAddress ?? '').toLowerCase();
  const month = Object.fromEntries(row.windowPerformances ?? []).month;
  if (/^0x[0-9a-f]{40}$/.test(addr) && Number(month?.vlm) > 1000 && shardForAddress(addr, shards) === shard) queue.push(addr);
}
// The last eight characters of an address have nothing to do with how somebody did.
queue.sort((x, y) => (x.slice(-8) < y.slice(-8) ? -1 : 1));
// The second run begins at the other end, so it never meets anybody the first one looked at.
if (process.env.FROM_THE_END === 'true') queue.reverse();
console.log(`Machine ${shard} of ${shards}: ${queue.length} on the list, ${target} wanted`);

const rowOf = {
  fill: (f) => ({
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
  }),
  funding: (r) => ({ coin: r.coin, size: formatDec(r.size), rate: formatDec(r.rate), amount: formatDec(r.amount), atMs: r.atMs, samples: r.samples ?? 1 }),
  move: (m) => ({ what: m.what, coin: m.coin, amount: formatDec(m.amount), fee: formatDec(m.fee), worth: formatDec(m.worth), atMs: m.atMs }),
  point: (p) => ({ atMs: p.atMs, worth: formatDec(p.worth), made: formatDec(p.made) }),
};

async function one(addr) {
  count(rollup.seen, 'tried');
  const fillsRes = await within(reader.fills(addr, 'person'), PATIENCE_MS);
  const nowMs = Date.now();
  const first = classifyAccount({ fills: fillsRes.lines, fillsFromMs: fillsRes.fromMs, nowMs });
  if (first.kind !== 'human') return count(rollup.seen, first.kind);
  const yearAgo = nowMs - YEAR_MS;
  const lines = fillsRes.lines;
  const since = Math.max(yearAgo, lines[0].atMs - 7 * DAY_MS);
  const [record, moves, funding] = await Promise.all([
    within(reader.record(addr, 'person'), PATIENCE_MS),
    within(reader.moves(addr, since, 'person'), PATIENCE_MS),
    within(reader.funding(addr, { fromMs: since, untilMs: nowMs }, 'person'), PATIENCE_MS),
  ]);
  const cls = classifyAccount({ fills: lines, moves: moves.lines, recordPoints: record.points, fillsFromMs: fillsRes.fromMs, nowMs, openPositionCount: 0 });
  if (cls.kind !== 'human') return count(rollup.seen, cls.kind);
  if (funding === null) return count(rollup.leftOut, 'funding not told');
  const size = cls.sizeBucket;
  const raw = {
    id: randomRowId(),
    fillsFromMs: fillsRes.fromMs,
    fills: lines.map(rowOf.fill),
    funding: funding.map(rowOf.funding),
    moves: moves.lines.map(rowOf.move),
    recordPoints: record.points.map(rowOf.point),
  };

  const year = reconstructAccount({ ...raw, fills: raw.fills.filter((f) => f.atMs >= yearAgo) }, { candlesByCoin, marketMap });
  if (year.fills.length > 0 && startingMoney(year) > ZERO) {
    if (!rebuiltWell(year).good) count(rollup.leftOut, 'own sums miss by over 1 %');
    else {
      rollup.people += 1;
      count(rollup.bySize, size);
      count(rollup.byFate, cls.fate);
      const last = year.recordPoints.at(-1);
      const near = last !== undefined && abs(walkTwoWorlds(year, null).endReal - last.worth) * 20n <= moneyIn(year);
      if (near) rollup.nearExchange += 1;
      for (const arm of RUN) {
        const walk = walkTwoWorlds(year, arm);
        foldWalk(rollup, arm.id, walk, { orders: year.totalOrders, size });
        if (near) foldWalk(rollup, arm.id, walk, { orders: year.totalOrders, size }, rollup.near[arm.id]);
      }
    }
  } else count(rollup.leftOut, 'no trade this year or no starting money');
}

try {
  // Somebody half read when the time is up isn't counted: one person is folded in without a pause in between.
  const over = new Promise((done) => setTimeout(done, deadlineMs + 180_000 - Date.now()));
  await Promise.race([over, Promise.all(
    Array.from({ length: 3 }, async () => {
      while (rollup.people < target && Date.now() < deadlineMs && queue.length > 0) {
        try {
          await one(queue.shift());
        } catch (error) {
          count(rollup.leftOut, `error: ${error instanceof Error ? error.constructor.name : 'unknown'}`);
          if (!(rollup.told >= 3)) {
            rollup.told = (rollup.told ?? 0) + 1;
            // A line of our own code, never an answer: that could hold an address.
            console.log(String(error?.stack ?? '').split('\n').filter((l) => l.includes('replay-lines')).slice(0, 2).join(' | ') || error?.name);
          }
        }
      }
    }),
  )]);
} finally {
  reader.close();
}
delete rollup.told;
rollup.seconds = Math.round((Date.now() - startedMs) / 1000);
assertAnonymizedForPublicRepo(rollup);
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, JSON.stringify(rollup));
console.log(`Machine ${shard}: ${rollup.people} people, own check ${ownCheck(rollup)}, ${rollup.seconds} s, left out ${JSON.stringify(rollup.leftOut)}, seen ${JSON.stringify(rollup.seen)}`);
process.exit(0);
