#!/usr/bin/env node
/**
 * Merges zero-per-person-row `cut_vs_stop_rollup_v1` shards into `cut-vs-stop-report.json` + `cut-vs-stop-report.md`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildReportFromCutVsStopRollups, renderCutVsStopMarkdown } from './cut-vs-stop-rollup.mjs';

function collectJsonFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsonFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.json')) out.push(full);
  }
  return out.sort();
}

function main() {
  const inputDir = process.argv[2];
  const outputDir = process.argv[3];
  if (!inputDir || !outputDir) {
    throw new Error('Usage: node aggregate-cvs.mjs <shards-dir> <output-dir>');
  }

  const files = collectJsonFiles(inputDir);
  const rollups = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (parsed?.kind === 'cut_vs_stop_rollup_v1') rollups.push(parsed);
    } catch (err) {
      console.error(`Skipping unreadable shard ${f}: ${err?.message ?? err}`);
    }
  }
  if (rollups.length === 0) throw new Error(`No cut_vs_stop_rollup_v1 shards found in ${inputDir}`);

  const report = buildReportFromCutVsStopRollups(rollups);
  const md = renderCutVsStopMarkdown(report);

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'cut-vs-stop-report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outputDir, 'cut-vs-stop-report.md'), md);

  console.log(md);
}

main();
