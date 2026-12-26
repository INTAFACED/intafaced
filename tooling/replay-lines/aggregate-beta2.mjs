#!/usr/bin/env node
/**
 * Merges zero-per-person-row `beta_two_rollup_v1` shards into `beta-two-report.json` + `beta-two-report.md`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildReportFromBetaTwoRollups, renderBetaTwoMarkdown } from './beta-two-rollup.mjs';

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
    throw new Error('Usage: node aggregate-beta2.mjs <shards-dir> <output-dir>');
  }

  const files = collectJsonFiles(inputDir);
  const rollups = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (parsed?.kind === 'beta_two_rollup_v1') rollups.push(parsed);
    } catch (err) {
      console.error(`Skipping unreadable shard ${f}: ${err?.message ?? err}`);
    }
  }
  if (rollups.length === 0) throw new Error(`No beta_two_rollup_v1 shards found in ${inputDir}`);

  const report = buildReportFromBetaTwoRollups(rollups);
  const md = renderBetaTwoMarkdown(report);

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'beta-two-report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outputDir, 'beta-two-report.md'), md);

  console.log(md);
}

main();
