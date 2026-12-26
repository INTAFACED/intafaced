#!/usr/bin/env node
/**
 * Merges zero-per-person-row `settle_three_rollup_v1` shards into `settle-three-report.json` + `settle-three-report.md`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { mergeSettleThreeRollups, renderSettleThreeMarkdown } from './settle-three-rollup.mjs';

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
    throw new Error('Usage: node aggregate-settle3.mjs <shards-dir> <output-dir>');
  }

  const files = collectJsonFiles(inputDir);
  const rollups = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (parsed?.kind === 'settle_three_rollup_v1') rollups.push(parsed);
    } catch (err) {
      console.error(`Skipping unreadable shard ${f}: ${err?.message ?? err}`);
    }
  }
  if (rollups.length === 0) throw new Error(`No settle_three_rollup_v1 shards found in ${inputDir}`);

  const merged = mergeSettleThreeRollups(rollups);
  const md = renderSettleThreeMarkdown(merged);

  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(path.join(outputDir, 'settle-three-report.json'), JSON.stringify(merged, null, 2));
  fs.writeFileSync(path.join(outputDir, 'settle-three-report.md'), md);

  console.log(md);
}

main();
