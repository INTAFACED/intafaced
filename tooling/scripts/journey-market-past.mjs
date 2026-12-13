#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const JOURNEYS_DIR = join(ROOT, 'apps/customer/tests/real-app');

export const READS_PAST = /candle|ohlcv|kline|chart|tape|\/trades\b|backtest|sparkline/i;

export function withoutComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
}

function relativeImports(src) {
  return [...src.matchAll(/(?:from\s+|import\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);
}

export function pastReads(file, { dir = JOURNEYS_DIR, read = (p) => readFileSync(p, 'utf8'), exists = existsSync } = {}) {
  const reasons = [];
  const seen = new Set();
  const walk = (p) => {
    if (seen.has(p)) return;
    seen.add(p);
    if (!exists(p)) {
      reasons.push(`${p}: can't be read`);
      return;
    }
    const src = read(p);
    const hit = READS_PAST.exec(p === start ? src : withoutComments(src));
    if (hit) reasons.push(`${p.slice(dir.length + 1)}: "${hit[0]}"`);
    for (const spec of relativeImports(src)) {
      const target = resolve(dirname(p), spec);
      if (target.endsWith(`${sep}local-test-market.mjs`)) reasons.push(`${p.slice(dir.length + 1)}: imports the TEST market script`);
      else if (target.startsWith(dir + sep) && /\.m?js$/.test(target)) walk(target);
    }
  };
  const start = resolve(dir, file);
  walk(start);
  return reasons;
}

export function historyFor(files, opts = {}) {
  const named = files.filter(Boolean);
  if (!named.length) return { history: 'journeys', reasons: ['no journey files named'] };
  const reasons = named.flatMap((f) => (/^[A-Za-z0-9._-]+\.pw\.mjs$/.test(f) ? pastReads(f, opts) : [`${f}: not a journey file name`]));
  return { history: reasons.length ? 'journeys' : 'none', reasons };
}

export function historyForShard(plan, n, opts = {}) {
  let shards;
  try {
    shards = JSON.parse(plan);
  } catch {
    return { history: 'journeys', reasons: ['the shard plan is not JSON'] };
  }
  const files = Array.isArray(shards) && Number.isInteger(n) && n >= 1 ? shards[n - 1] : undefined;
  if (typeof files !== 'string') return { history: 'journeys', reasons: [`the shard plan has no shard ${n}`] };
  return historyFor(files.split(' '), opts);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let out = { history: 'journeys', reasons: [] };
  try {
    const args = process.argv.slice(2);
    out =
      args[0] === '--shard'
        ? historyForShard(process.env.SHARDS ?? '', Number(args[1]))
        : historyFor(args.flatMap((a) => a.split(/[\s,]+/)));
  } catch (err) {
    out.reasons.push(`unreadable: ${err.message}`);
  }
  for (const r of out.reasons) console.error(`reads the past: ${r}`);
  console.log(out.history);
}
