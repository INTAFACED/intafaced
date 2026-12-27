#!/usr/bin/env node
/**
 * One machine of the replay in `app-rules.mjs`: real people from the exchange's public list, in memory, only sums written.
 * Refuses to run outside GitHub's machines, whose addresses share no limit with the beta.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { afterOwnWithdrawals, APP_RULE_ARMS, firstTradeOf, FIRST_ORDER_ARMS, moneyIn, rebuiltWell, startingMoney, walkFirstOrder, walkTwoWorlds } from './app-rules.mjs';
import { count, createRollup, foldWalk, ownCheck } from './app-rules-rollup.mjs';
import { assertAnonymizedForPublicRepo, classifyAccount, randomRowId, shardForAddress } from './classifier.mjs';
import { abs, buildMarginTiers, formatDec, ZERO } from './money.mjs';
import { INTERVAL_MS, normalizeCandles, reconstructAccount } from './reconstruct.mjs';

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

/** The finest candles the exchange still has for that time. */
async function candlesAround(coin, from, to, nowMs) {
  const since = from - 2 * DAY_MS;
  const age = nowMs - since;
  for (const [iv, days] of [['5m', 16], ['15m', 50], ['1h', 205], ['4h', 830], ['1d', 4900]]) {
    const step = INTERVAL_MS[iv];
    const until = Math.min(nowMs, to + step);
    if (age > days * DAY_MS || (until - since) / step > 4_900) continue;
    const rows = await within(reader.candles({ coin, interval: iv, startMs: since, endMs: until, turn: 'person' }), 60_000);
    if (rows.length === 0) continue;
    const bars = normalizeCandles({ [coin]: { [iv]: rows.map((r) => [r.openMs, r.open, r.high, r.low, r.close].map((v) => (typeof v === 'bigint' ? formatDec(v) : v))) } });
    return { step, bars: bars.get(coin)?.get(iv) ?? [] };
  }
  return null;
}

async function one(addr) {
  count(rollup.seen, 'tried');
  const fillsRes = await within(reader.fills(addr, 'person'), PATIENCE_MS);
  const nowMs = Date.now();
  const whole = fillsRes.fromMs === null;
  const first = classifyAccount({ fills: fillsRes.lines, fillsFromMs: fillsRes.fromMs, nowMs });
  if (first.kind !== 'human') return count(rollup.seen, first.kind);
  // Once there are enough people for the first three, only somebody with a first order is still of use.
  const enough = rollup.people >= target;
  if (enough && !whole) return count(rollup.seen, 'enough, and no first order');
  const yearAgo = nowMs - YEAR_MS;
  const lines = fillsRes.lines;
  const since = Math.max(yearAgo, lines[0].atMs - 7 * DAY_MS);
  const [record, moves, funding] = await Promise.all([
    within(reader.record(addr, 'person'), PATIENCE_MS),
    within(reader.moves(addr, whole ? 0 : since, 'person'), PATIENCE_MS),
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

  // Sentences 1 to 3: the last year of them.
  const year = enough ? null : reconstructAccount({ ...raw, fills: raw.fills.filter((f) => f.atMs >= yearAgo) }, { candlesByCoin, marketMap });
  if (year === null) count(rollup.seen, 'only for the first order');
  else if (year.fills.length > 0 && startingMoney(year) > ZERO) {
    if (!rebuiltWell(year).good) count(rollup.leftOut, 'own sums miss by over 1 %');
    else {
      rollup.people += 1;
      count(rollup.bySize, size);
      count(rollup.byFate, cls.fate);
      const last = year.recordPoints.at(-1);
      const near = last !== undefined && abs(walkTwoWorlds(year, null).endReal - last.worth) * 20n <= moneyIn(year);
      if (near) rollup.nearExchange += 1;
      for (const arm of APP_RULE_ARMS) {
        const walk = walkTwoWorlds(year, arm);
        foldWalk(rollup, arm.id, walk, { orders: year.totalOrders, size });
        if (near) foldWalk(rollup, arm.id, walk, { orders: year.totalOrders, size }, rollup.near[arm.id]);
      }
      const took = afterOwnWithdrawals(year);
      if (took.same + took.smaller > 0) {
        count(rollup.tookOut, took.same > took.smaller ? 'same' : took.smaller > took.same ? 'smaller' : 'even');
        count(rollup.tookOut.times, 'same', took.same);
        count(rollup.tookOut.times, 'smaller', took.smaller);
      }
    }
  } else count(rollup.leftOut, 'no trade this year or no starting money');

  // Sentence 4: only somebody whose whole record is public has a first order.
  if (!whole) return count(rollup.leftOut, 'first order not public');
  const ever = reconstructAccount(raw, { candlesByCoin, marketMap });
  const trade = firstTradeOf(ever);
  const market = trade && marketMap.get(trade.coin);
  if (!market) return count(rollup.leftOut, 'first order with a hole or on a market of others');
  if (trade.from < since) {
    const older = await within(reader.funding(addr, { fromMs: trade.from, untilMs: Math.min(nowMs, trade.to) }, 'person'), PATIENCE_MS);
    if (older === null) return count(rollup.leftOut, 'first order’s funding not told');
    ever.funding = reconstructAccount({ ...raw, funding: older.map(rowOf.funding) }, { candlesByCoin, marketMap }).funding;
  }
  const around = await candlesAround(trade.coin, trade.from, trade.to, nowMs);
  if (!around || around.bars.length === 0) return count(rollup.leftOut, 'no prices around the first order');
  if (moves.fromMs > 0) return count(rollup.leftOut, 'a move before the first order nobody knows');
  let money = ZERO;
  for (const m of ever.moves) if (m.atMs <= trade.from) money += m.worth;
  if (money <= ZERO) return count(rollup.leftOut, 'money before the first order not told');
  rollup.firstOrders += 1;
  for (const arm of FIRST_ORDER_ARMS)
    foldWalk(rollup, arm.id, walkFirstOrder(ever, trade, { money, ...around, sizeDecimals: market.szDecimals }, arm), { orders: ever.totalOrders, size });
}

try {
  // Somebody half read when the time is up isn't counted: one person is folded in without a pause in between.
  const over = new Promise((done) => setTimeout(done, deadlineMs + 180_000 - Date.now()));
  await Promise.race([over, Promise.all(
    Array.from({ length: 3 }, async () => {
      while ((rollup.people < target || rollup.firstOrders < target) && Date.now() < deadlineMs && queue.length > 0) {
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
console.log(`Machine ${shard}: ${rollup.people} people, ${rollup.firstOrders} first orders, own check ${ownCheck(rollup)}, ${rollup.seconds} s, left out ${JSON.stringify(rollup.leftOut)}, seen ${JSON.stringify(rollup.seen)}`);
process.exit(0);
