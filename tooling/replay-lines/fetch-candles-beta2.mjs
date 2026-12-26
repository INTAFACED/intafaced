#!/usr/bin/env node
/**
 * Fetches shared public Hyperliquid market metadata (margin tiers) and strictly-causal
 * multi-resolution historical candles ONCE per GitHub runner workflow:
 *   - 1d: FULL 730 days (2 years) for top 50 perp coins -> guarantees ZERO look-ahead
 *         365-day worst-day and worst-week lookbacks for every trade over the past year!
 *   - 1h: 200 days (~4,800 bars) for top 35 coins
 *   - 15m: 48 days (~4,608 bars) for top 15 coins
 *   - 5m: 16 days (~4,608 bars) for top 10 majors
 *
 * Refuses to run outside GitHub Actions (`GITHUB_ACTIONS=true`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;

const PRIORITY_COINS = [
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
  'RUNE',
  'MKR',
  'LDO',
  'CRV',
  'FET',
  'RENDER',
  'TRX',
];

async function fetchCandlesWithRetry(reader, ask, maxTries = 6) {
  for (let attempt = 1; attempt <= maxTries; attempt += 1) {
    try {
      const rows = await reader.candles({ ...ask, turn: 'first' });
      return rows.map((r) => [r.openMs, r.open, r.high, r.low, r.close]);
    } catch (err) {
      if (attempt === maxTries) {
        process.stderr.write(`warn: candles failed ${ask.coin} ${ask.interval}: ${err?.message ?? err}\n`);
        return [];
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(10_000, 2_000 * attempt)));
    }
  }
  return [];
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners (GITHUB_ACTIONS=true).');
  }

  const outFile = process.argv[2] ?? path.join(REPO, 'candles-beta2.json.gz');
  const maxCoins = Math.max(10, Math.min(80, Number(process.env.CANDLE_COINS ?? '50')));
  const nowMs = Date.now();

  const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
  const reader = practice.createPublicReplayReader({
    warn: (msg) => process.stderr.write(`[reader] ${msg}\n`),
  });

  try {
    const allMarkets = await reader.markets();
    const perpMarkets = allMarkets.filter((m) => m.dex === null);
    const byCoin = new Map(perpMarkets.map((m) => [m.coin, m]));

    const selected = [];
    const seen = new Set();
    for (const c of PRIORITY_COINS) {
      if (byCoin.has(c) && !seen.has(c)) {
        seen.add(c);
        selected.push(c);
        if (selected.length >= maxCoins) break;
      }
    }
    for (const m of perpMarkets) {
      if (selected.length >= maxCoins) break;
      if (!seen.has(m.coin)) {
        seen.add(m.coin);
        selected.push(m.coin);
      }
    }

    const marketMeta = perpMarkets.map((m) => ({
      coin: m.coin,
      szDecimals: m.szDecimals,
      maxLeverage: m.maxLeverage,
      onlyIsolated: m.onlyIsolated,
      marginTiers: m.marginTiers,
    }));

    const candles = {};
    console.log(`Fetching 2-year causal 1d + intraday candles for ${selected.length} Hyperliquid perp coins...`);

    for (let i = 0; i < selected.length; i += 1) {
      const coin = selected[i];
      const entry = {};
      // FULL 730-day (2-year) 1d history so every trade in the past 365 days has a 100% causal 365-day prior window!
      entry['1d'] = await fetchCandlesWithRetry(reader, { coin, interval: '1d', startMs: nowMs - 730 * DAY_MS, endMs: nowMs });
      if (i < 35) {
        entry['1h'] = await fetchCandlesWithRetry(reader, { coin, interval: '1h', startMs: nowMs - 200 * DAY_MS, endMs: nowMs });
      }
      if (i < 15) {
        entry['15m'] = await fetchCandlesWithRetry(reader, { coin, interval: '15m', startMs: nowMs - 48 * DAY_MS, endMs: nowMs });
      }
      if (i < 10) {
        entry['5m'] = await fetchCandlesWithRetry(reader, { coin, interval: '5m', startMs: nowMs - 16 * DAY_MS, endMs: nowMs });
      }
      candles[coin] = entry;
      if ((i + 1) % 10 === 0 || i + 1 === selected.length) {
        console.log(
          `  [${i + 1}/${selected.length}] ${coin} (1d=${entry['1d'].length}, 1h=${entry['1h']?.length ?? 0}, 15m=${entry['15m']?.length ?? 0}, 5m=${entry['5m']?.length ?? 0})`,
        );
      }
    }

    const bundle = {
      generatedAt: new Date(nowMs).toISOString(),
      nowMs,
      markets: marketMeta,
      candleCoins: selected,
      candles,
    };

    const gz = gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'), { level: 6 });
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    fs.writeFileSync(outFile, gz);
    console.log(`Wrote ${outFile} (${(gz.length / 1024 / 1024).toFixed(2)} MB compressed) for ${selected.length} coins.`);
  } finally {
    reader.close();
  }
}

await main();
