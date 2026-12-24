import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';

/**
 * Each shard's own `report.json` under `dir`. The only artifact of a run lies there without a folder of its own; a re-run's
 * newest result (shard-download.mjs) comes in a folder, and then counts instead.
 */
export function shardReports(dir) {
  const all = readdirSync(dir, { recursive: true })
    .map((f) => String(f).split(sep).join('/'))
    .filter((f) => /(^|\/)report\.json$/.test(f))
    .sort();
  const foldered = all.filter((f) => f.includes('/'));
  return (foldered.length ? foldered : all).map((f) => join(dir, f));
}

/** One Playwright JSON report of several. A walk file runs whole on one machine, so its suite is in exactly one of them. */
export function mergeReports(reports) {
  const whole = { config: reports[0].config, suites: [], errors: [], stats: {} };
  const seen = new Set();
  for (const { suites, errors, stats } of reports) {
    if (!Array.isArray(suites) || !stats) throw new Error('a shard sent something that is no Playwright report');
    for (const suite of suites) {
      if (seen.has(suite.file)) throw new Error(`two shards sent a result of ${suite.file}, so neither can be trusted`);
      seen.add(suite.file);
      whole.suites.push(suite);
    }
    whole.errors.push(...(errors ?? []));
    for (const count of ['expected', 'skipped', 'unexpected', 'flaky'])
      whole.stats[count] = (whole.stats[count] ?? 0) + (stats[count] ?? 0);
  }
  const from = Math.min(...reports.map((r) => Date.parse(r.stats.startTime)));
  const to = Math.max(...reports.map((r) => Date.parse(r.stats.startTime) + r.stats.duration));
  whole.stats = { startTime: new Date(from).toISOString(), duration: to - from, ...whole.stats };
  whole.suites.sort((a, b) => (a.file < b.file ? -1 : 1));
  return whole;
}

if (isEntry(import.meta.url)) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) {
    console.error('usage: shard-merge.mjs <shards dir> <merged report.json>');
    process.exit(2);
  }
  mkdirSync(dir, { recursive: true });
  const files = shardReports(dir);
  console.log(`shard reports found: ${files.length} of ${process.env.SHARD_COUNT}`);
  if (files.length) {
    const merged = mergeReports(files.map((f) => JSON.parse(readFileSync(f, 'utf8'))));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(merged));
  }
  // Counted only once every one of them could be read: the step after this turns the run red when one is missing.
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `found=${files.length}\n`);
}
