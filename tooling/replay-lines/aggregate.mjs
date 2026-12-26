#!/usr/bin/env node
/**
 * Aggregates anonymized shard outputs from GitHub runners:
 *   - Combines disjointly-partitioned shards (each row carries an irreversible random row ID)
 *   - Enforces `assertAnonymizedForPublicRepo()` before writing any report
 *   - Runs stratified 300-train / 700-unseen-holdout calibration & verdict scoring
 *   - Outputs `report.json`, `report.md`, and writes the summary to `$GITHUB_STEP_SUMMARY`
 */
import fs from 'node:fs';
import path from 'node:path';
import { assertAnonymizedForPublicRepo } from './classifier.mjs';
import { buildFullReport, renderMarkdownReport } from './scorer.mjs';
import { buildReportFromRollups } from './shard-rollup.mjs';

function collectJsonFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJsonFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.json') && entry.name.startsWith('shard-')) out.push(full);
  }
  return out.sort();
}

function main() {
  const shardsDir = process.argv[2];
  const outDir = process.argv[3] ?? path.join(process.cwd(), 'replay-report');
  const roundNumber = Math.max(1, Number(process.env.ROUND_NUMBER ?? '1'));
  const trainCount = Math.max(10, Number(process.env.TRAIN_COUNT ?? '300'));

  if (!shardsDir) {
    throw new Error('Usage: node aggregate.mjs <shards-dir> [out-dir]');
  }

  const files = collectJsonFiles(shardsDir);
  if (files.length === 0) {
    throw new Error(`No shard-*.json files found under ${shardsDir}`);
  }

  const rollups = [];
  const dedup = new Map();
  const ingestionStats = {
    shardsLoaded: files.length,
    totalCandidatesTried: 0,
    totalBotsExcluded: 0,
    totalVaultsExcluded: 0,
    totalInsufficientExcluded: 0,
    totalErrorsSkipped: 0,
    duplicatesDropped: 0,
    botReasons: {},
  };

  for (const file of files) {
    const shard = JSON.parse(fs.readFileSync(file, 'utf8'));
    assertAnonymizedForPublicRepo(shard, file);
    ingestionStats.totalCandidatesTried += shard.stats?.candidatesTried ?? 0;
    ingestionStats.totalBotsExcluded += shard.stats?.botsExcluded ?? 0;
    ingestionStats.totalVaultsExcluded += shard.stats?.vaultsExcluded ?? 0;
    ingestionStats.totalInsufficientExcluded += shard.stats?.insufficientExcluded ?? 0;
    ingestionStats.totalErrorsSkipped += shard.stats?.errorsSkipped ?? 0;
    for (const [k, v] of Object.entries(shard.stats?.botReasons ?? {})) {
      ingestionStats.botReasons[k] = (ingestionStats.botReasons[k] ?? 0) + v;
    }
    if (shard.kind === 'shard_rollup_v1') {
      rollups.push(shard);
    } else {
      for (const row of shard.summaries ?? []) {
        if (dedup.has(row.id)) {
          ingestionStats.duplicatesDropped += 1;
        } else {
          dedup.set(row.id, row);
        }
      }
    }
  }

  let report;
  let totalAccepted;
  if (rollups.length > 0) {
    report = buildReportFromRollups(rollups, { roundNumber });
    totalAccepted = report.totalAccounts;
  } else {
    const accounts = [...dedup.values()];
    report = buildFullReport(accounts, { trainCount, roundNumber });
    totalAccepted = accounts.length;
  }
  report.ingestionStats = ingestionStats;
  assertAnonymizedForPublicRepo(report, 'final-report');

  const markdown = renderMarkdownReport(report);
  const fullMarkdown = [
    markdown,
    '',
    '## 6. Ingestion & Anti-Bot Audit',
    '',
    `- Shards merged: **${ingestionStats.shardsLoaded}**`,
    `- Candidate addresses screened: **${ingestionStats.totalCandidatesTried}**`,
    `- Accepted unique hand-traded human accounts: **${totalAccepted}** (cross-shard duplicates dropped: ${ingestionStats.duplicatesDropped})`,
    `- Excluded as bots/market-makers: **${ingestionStats.totalBotsExcluded}** (${JSON.stringify(ingestionStats.botReasons)})`,
    `- Excluded as vaults: **${ingestionStats.totalVaultsExcluded}** · Insufficient history: **${ingestionStats.totalInsufficientExcluded}** · Transient fetch errors: **${ingestionStats.totalErrorsSkipped}**`,
  ].join('\n');

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outDir, 'report.md'), fullMarkdown);

  console.log(fullMarkdown);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${fullMarkdown}\n`);
  }
}

main();
