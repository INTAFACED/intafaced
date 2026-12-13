#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { violationDedupKey } from './desk-invariants.mjs';

export function buildIssueDraft(violation, { runUrl = '' } = {}) {
  const key = violation.dedupKey || violationDedupKey(violation);
  let pathname = '/';
  try {
    pathname = new URL(violation.url).pathname;
  } catch {
    pathname = String(violation.url ?? '/');
  }
  const primary = violation.invariants?.[0]?.invariant ?? 'invariantViolation';
  const title = `fuzz(customer): ${primary} on ${pathname} (${violation.viewport ?? 'viewport'})`;
  const traceLines = (violation.minimalTrace ?? []).map((t) => `- step ${t.step} (${t.viewport} ${t.url}): ${t.action}`);
  const detailLines = (violation.invariants ?? []).map((inv) => `- **${inv.invariant}**: ${inv.detail}`);
  const body = [
    `Bombadil, driving the live trading desk as a funded TEST person, found a desk property violated.`,
    '',
    `<!-- fuzz-key: ${key} -->`,
    `fuzz-key: \`${key}\``,
    ...(runUrl ? [`Workflow run: ${runUrl}`] : []),
    '',
    '## Violation',
    ...detailLines,
    '',
    '## The actions before it (Bombadil trace, segment ' + (violation.segment ?? 0) + ', state ' + (violation.step ?? '?') + ')',
    ...traceLines,
    '',
    '## Reproduce',
    'Reproduce it on main before fixing: replay the actions above on a running stack (`pnpm local:stack verify launch`), or run Bombadil there again:',
    '```bash',
    'pnpm fuzz:desk --minutes 5',
    '```',
    ...(violation.screenshot ? [`The state's picture is ${violation.screenshot} in the run's nightly-fuzz-report artifact.`] : []),
    '',
  ].join('\n');
  return { key, title, body };
}

export function planFuzzIssues(report, existingIssueBodies = [], { runUrl = '', maxIssues = 5 } = {}) {
  const existingKeys = new Set();
  for (const body of existingIssueBodies) {
    for (const m of String(body ?? '').matchAll(/fuzz-key:\s*`?([^\s`<>]+)`?/g)) {
      existingKeys.add(m[1]);
    }
  }
  const unique = new Map();
  for (const v of report.uniqueViolations ?? report.violations ?? []) {
    const key = v.dedupKey || violationDedupKey(v);
    if (!unique.has(key) && !existingKeys.has(key)) {
      unique.set(key, buildIssueDraft({ ...v, dedupKey: key }, { runUrl }));
    }
    if (unique.size >= maxIssues) break;
  }
  return [...unique.values()];
}

function listOpenBugBodies(repo) {
  const raw = execFileSync(
    'gh',
    ['issue', 'list', '--repo', repo, '--label', 'bug', '--state', 'open', '--limit', '100', '--json', 'body'],
    { encoding: 'utf8' },
  );
  return JSON.parse(raw).map((i) => i.body ?? '');
}

function main() {
  const argv = process.argv.slice(2);
  const reportPath = argv.find((a) => !a.startsWith('--'));
  const dryRun = argv.includes('--dry-run');
  const repoIdx = argv.indexOf('--repo');
  const repo = repoIdx >= 0 ? argv[repoIdx + 1] : process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : '';

  if (!reportPath || !fs.existsSync(reportPath)) {
    throw new Error('Usage: node tooling/fuzz/report-fuzz-issues.mjs <fuzz-report.json> [--dry-run] [--repo owner/name]');
  }
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  if (!report.violationCount) {
    process.stdout.write('report-fuzz-issues: 0 violations; no issues filed.\n');
    return;
  }
  const existingBodies = dryRun ? [] : listOpenBugBodies(repo);
  const drafts = planFuzzIssues(report, existingBodies, { runUrl });
  if (drafts.length === 0) {
    process.stdout.write('report-fuzz-issues: all violations already tracked by open bug issues.\n');
    return;
  }
  for (const d of drafts) {
    if (dryRun) {
      process.stdout.write(`[dry-run] would file bug issue: ${d.title} (key=${d.key})\n`);
    } else {
      const url = execFileSync('gh', ['issue', 'create', '--repo', repo, '--label', 'bug', '--title', d.title, '--body', d.body], {
        encoding: 'utf8',
      }).trim();
      process.stdout.write(`filed bug issue: ${url} (key=${d.key})\n`);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main();
}
