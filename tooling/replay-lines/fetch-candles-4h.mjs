#!/usr/bin/env node
/** Two years of four-hour candles beside the bundle the earlier rounds fetched, so a day long ago is more than one candle. GitHub's machines only. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Refused: live Hyperliquid fetches may run ONLY on GitHub Actions runners.');
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [bundleFile, outFile] = process.argv.slice(2);
const { candles } = JSON.parse(gunzipSync(fs.readFileSync(bundleFile)).toString('utf8'));
const practice = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-practice', 'dist', 'index.js')).href);
const reader = practice.createPublicReplayReader({ warn: (m) => console.log(m) });
const now = Date.now();
const out = {};
for (const coin of Object.keys(candles)) {
  for (let turn = 1; turn <= 6 && !out[coin]; turn += 1) {
    try {
      const rows = await reader.candles({ coin, interval: '4h', startMs: now - 730 * 86_400_000, endMs: now, turn: 'first' });
      out[coin] = { '4h': rows.map((r) => [r.openMs, r.open, r.high, r.low, r.close]) };
    } catch {
      await new Promise((go) => setTimeout(go, 2_000 * turn));
    }
  }
}
reader.close();
const short = Object.keys(candles).filter((c) => !out[c]);
console.log(`${Object.keys(out).length} markets, ${Object.values(out).reduce((n, x) => n + x['4h'].length, 0)} candles, missing: ${short.join(', ') || 'none'}`);
if (short.length > 5) throw new Error('too many markets without four-hour candles');
fs.writeFileSync(outFile, gzipSync(JSON.stringify(out)));
process.exit(0);
