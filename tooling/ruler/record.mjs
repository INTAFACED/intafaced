#!/usr/bin/env node
/**
 * RULER (branch only, never merged). Records the real market's public prices once, on a GitHub machine: what the play-money exchange's own reader
 * hears in some minutes, and the past that `active-account.mjs read` keeps. Every later run plays that back, so two runs measure the same market.
 *   record.mjs <folder> [minutes]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const [folder, minutes = '5'] = process.argv.slice(2);
if (!process.env.GITHUB_ACTIONS) throw new Error('refused: this machine shares its address with the beta, whose reads this would use up');
fs.mkdirSync(folder, { recursive: true });
const dist = (file) => import(pathToFileURL(path.join(REPO, 'packages/market-reader/dist', file)).href);
const { MarketReader } = await dist('index.js');
const { platformFetch, platformSocket } = await dist('door.js');

const asked = {};
const out = zlib.createGzip({ level: 6 });
out.pipe(fs.createWriteStream(path.join(folder, 'wire.jsonl.gz')));
let from = null;
let lines = 0;
const reader = new MarketReader({
  dexs: ['xyz'],
  events: { onBook() {}, onTrades() {}, onPrices() {}, onAway: (coins, why) => console.log('away', coins.length, why) },
  warn: (line) => console.error(line),
  async fetch(url, init) {
    const answer = await platformFetch(url, init);
    const text = await answer.text();
    const body = JSON.parse(init.body);
    if (answer.ok && ['perpDexs', 'metaAndAssetCtxs'].includes(body.type)) asked[init.body] ??= JSON.parse(text);
    return { ok: answer.ok, status: answer.status, headers: answer.headers, text: async () => text };
  },
  connect(url) {
    const real = platformSocket(url);
    const own = { onopen: null, onmessage: null, onclose: null, onerror: null, send: (data) => real.send(data), close: () => real.close() };
    real.onopen = () => own.onopen?.();
    real.onclose = () => own.onclose?.();
    real.onerror = () => own.onerror?.();
    real.onmessage = (event) => {
      if (from !== null) {
        lines += 1;
        out.write(`${Date.now() - from}\t${event.data}\n`);
      }
      own.onmessage?.(event);
    };
    return own;
  },
});
const markets = await reader.markets();
const alive = setInterval(() => {}, 1_000);
// The recording begins with the first message, so every book in it starts whole.
from = Date.now();
reader.watch(markets.map((m) => m.coin));
await new Promise((ok) => setTimeout(ok, Number(minutes) * 60_000));
const until = Date.now();
const status = reader.status();
reader.close();
clearInterval(alive);
await new Promise((ok) => out.end(ok));
fs.writeFileSync(path.join(folder, 'recorded.json'), JSON.stringify({ from, until, lines, asked }));
console.log({ minutes, lines, markets: markets.length, away: status.away.length, restarts: status.restarts });
process.exit(0);
