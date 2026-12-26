#!/usr/bin/env node
/**
 * Fetches shared public Hyperliquid market metadata (margin tiers) and multi-resolution
 * historical candles ONCE per workflow run on a GitHub Actions runner, writing a compressed
 * bundle (`candles-bundle.json.gz`) consumed by all parallel replay shards.
 *
 * Refuses to run outside GitHub Actions (`GITHUB_ACTIONS=true`) so Nino's Mac and Linux box
 * NEVER make Hyperliquid calls while sharing an internet line with the beta.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Core high-volume + volatile retail perp markets always prioritized first. */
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
  'ORDI',
  'STX',
  'IMX',
  'GALA',
  'SAND',
  'MANA',
  'DYDX',
  'GMX',
  'SNX',
  'COMP',
  'BLUR',
  'PYTH',
  'JTO',
  'STRK',
  'MEME',
  'MOODENG',
  'GOAT',
  'AI16Z',
  'MELANIA',
  'BERA',
  'KAITO',
  'IP',
  'LTC',
  'ETC',
  'XLM',
  'HBAR',
  'ALGO',
  'VET',
  'ICP',
  'KAS',
];

async function fetchCandlesWithRetry(reader, ask, maxTries = 8) {
  for (let attempt = 1; attempt <= maxTries; attempt += 1) {
    try {
      const rows = await reader.candles({ ...ask, turn: 'first' });
      return rows.map((r) => [r.openMs, r.open, r.high, r.low, r.close]);
    } catch (err) {
      if (attempt === maxTries) {
        process.stderr.write(`warn: candles failed ${ask.coin} ${ask.interval}: ${err?.message ?? err}\n`);
        return [];
      }
      await new Promise((resolve) => setTimeout(resolve, Math.min(12_000, 2_500 * attempt)));
    }
  }
  return [];
}

async function main() {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners (GITHUB_ACTIONS=true).');
  }

  const outFile = process.argv[2] ?? path.join(REPO, 'candles-bundle.json.gz');
  const maxCoins = Math.max(10, Math.min(120, Number(process.env.CANDLE_COINS ?? '65')));
  const nowMs = Date.now();

  const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
  const reader = practice.createPublicReplayReader({
    warn: (msg) => process.stderr.write(`[reader] ${msg}\n`),
  });

  try {
    const allMarkets = await reader.markets();
    const perpMarkets = allMarkets.filter((m) => m.dex === null);
    const byCoin = new Map(perpMarkets.map((m) => [m.coin, m]));

    // Select prioritized coins that are currently listed, then fill remaining slots up to maxCoins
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
    console.log(`Fetching multi-resolution candles for ${selected.length} Hyperliquid perp coins (of ${perpMarkets.length} listed)...`);

    for (let i = 0; i < selected.length; i += 1) {
      const coin = selected[i];
      const entry = {};
      // 1d: full 370-day year (~370 bars)
      entry['1d'] = await fetchCandlesWithRetry(reader, { coin, interval: '1d', startMs: nowMs - 370 * DAY_MS, endMs: nowMs });
      // 1h: 200 days (~4,800 bars, safely inside 5,000-bar cap)
      entry['1h'] = await fetchCandlesWithRetry(reader, { coin, interval: '1h', startMs: nowMs - 200 * DAY_MS, endMs: nowMs });
      // 15m: 48 days (~4,608 bars) for top 25 coins
      if (i < 25) {
        entry['15m'] = await fetchCandlesWithRetry(reader, { coin, interval: '15m', startMs: nowMs - 48 * DAY_MS, endMs: nowMs });
      }
      // 5m: 16 days (~4,608 bars) for top 18 coins (captures sharp pre-liq wicks & Guardian execution cleanly!)
      if (i < 18) {
        entry['5m'] = await fetchCandlesWithRetry(reader, { coin, interval: '5m', startMs: nowMs - 16 * DAY_MS, endMs: nowMs });
      }
      // 1m: 3.2 days (~4,608 bars) for top 18 majors (enables exact 1-minute return-to-price checks)
      if (i < 18) {
        entry['1m'] = await fetchCandlesWithRetry(reader, { coin, interval: '1m', startMs: nowMs - 76 * HOUR_MS, endMs: nowMs });
      }
      candles[coin] = entry;
      if ((i + 1) % 10 === 0 || i + 1 === selected.length) {
        console.log(
          `  [${i + 1}/${selected.length}] fetched ${coin} (1h=${entry['1h'].length}, 15m=${entry['15m']?.length ?? 0}, 5m=${entry['5m']?.length ?? 0})`,
        );
      }
    }

    const bundle = { fetchedAtMs: nowMs, markets: marketMeta, candleCoins: selected, candles };
    fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
    const gz = gzipSync(Buffer.from(JSON.stringify(bundle), 'utf8'));
    fs.writeFileSync(outFile, gz);
    console.log(`Wrote ${outFile} (${(gz.length / (1024 * 1024)).toFixed(2)} MB gzipped, ${selected.length} coins).`);
  } finally {
    reader.close();
  }
}

await main();
