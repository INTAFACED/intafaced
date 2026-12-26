import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createPublicReplayReader } from '../../packages/venue-practice/dist/replay/public-history.js';
import { assertAnonymizedForPublicRepo, classifyAccount, shardForAddress } from './classifier.mjs';
import { countAccount, referencePrices, totals } from './stop-outcome.mjs';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Needs a dedicated runner');
const shard = Number(process.env.SHARD);
const shards = 12;
if (!Number.isInteger(shard) || shard < 1 || shard > shards) throw new Error('Unknown shard');
const DAY = 86_400_000;
const { fetchedAtMs: asOf, candles } = JSON.parse(gunzipSync(readFileSync(process.argv[2])));
const from = asOf - 40 * DAY;
const coins = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE'];
const reader = createPublicReplayReader();
const summary = { ...totals(), excluded: 0, errors: 0, rateMarkets: 0 };
const seen = new Set();
const queue = [];
const enqueue = (address) => {
  if (seen.has(address) || shardForAddress(address, shards) !== shard) return;
  seen.add(address);
  queue.push(address);
};
// The reader's pacing waits are unreferenced in a server process. This standalone
// job must outlive them while respecting the same limits. A stalled run is a failure.
const hardLimit = setTimeout(() => {
  throw new Error('Study did not finish within 21 minutes');
}, 21 * 60_000);
try {
  const rates = {};
  for (const coin of coins) {
    try {
      rates[coin] = await reader.rates(coin, from - 3600000, asOf);
      if (rates[coin].length) summary.rateMarkets++;
    } catch {
      /* Missing hours exclude the relevant observations. */
    }
  }
  const markets = referencePrices(Object.fromEntries(coins.map((c) => [c, candles[c]])), rates);
  const deadline = Date.now() + 15 * 60_000;
  const visit = async (address) => {
    try {
      const { lines: fills, fromMs } = await reader.fills(address);
      const cls = { fills, fillsFromMs: fromMs, nowMs: Date.now() };
      if (classifyAccount(cls).kind !== 'human') {
        summary.excluded++;
        return;
      }
      const record = await reader.record(address);
      const moves = await reader.moves(address, from);
      for (const m of moves.lines) if (m.other && queue.length < 100) enqueue(m.other);
      if (classifyAccount({ ...cls, recordPoints: record.points, moves: moves.lines }).kind !== 'human') {
        summary.excluded++;
        return;
      }
      if (!fills.some((f) => f.atMs >= from && f.atMs <= asOf && markets.has(f.coin))) {
        summary.excluded++;
        return;
      }
      const history = await reader.filledOrders(address);
      const one = countAccount({ fills, history, markets, from, asOf });
      for (const [key, value] of Object.entries(one)) summary[key] += value;
    } catch {
      summary.errors++;
    }
  };
  while (Date.now() < deadline && summary.accounts < 90) {
    if (!queue.length) {
      try {
        for (const addr of await reader.traders(coins)) enqueue(addr);
      } catch {
        summary.errors++;
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
    await Promise.all(queue.splice(0, Math.min(4, 90 - summary.accounts)).map(visit));
  }
} finally {
  clearTimeout(hardLimit);
  reader.close();
}
assertAnonymizedForPublicRepo(summary);
if (!Object.values(summary).every((v) => Number.isSafeInteger(v) && v >= 0)) throw new Error('Invalid counts');
console.log('STUDY_COUNTS ' + JSON.stringify(summary));
if (!summary.accounts || !summary.rateMarkets) process.exitCode = 1;
