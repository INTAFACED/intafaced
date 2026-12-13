#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { violationDedupKey } from './desk-invariants.mjs';

export function screenViolations(report) {
  return (report.screens ?? [])
    .filter((s) => !s.passed)
    .map((s) => {
      const spacelessKind = (v) =>
        v
          .split(/[:("]/)[0]
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
      const kinds = [...new Set(s.violations.filter((v) => !v.startsWith('...')).map(spacelessKind))].sort();
      return {
        source: 'verify-screens',
        url: s.sampleUrl,
        viewport: report.viewport,
        screenId: s.id,
        signedIn: s.signedIn,
        landedUrl: s.landedUrl,
        invariants: s.violations.map((detail) => ({ invariant: 'screenHealth', detail })),
        dedupKey: `screen:${s.id}:${report.viewport}:${kinds.join('+')}`,
        screenshot: s.screenshot ? `screens/${report.viewport}/${s.id}.png` : null,
      };
    });
}

export function reportViolations(report) {
  return report.screens ? screenViolations(report) : (report.uniqueViolations ?? report.violations ?? []);
}

function screenIssueDraft(v, key, runUrl) {
  const title = `screens(customer): ${v.screenId} unhealthy on the real stack (${v.viewport})`;
  const body = [
    `verify-screens, driving beta screen ${v.screenId} (${v.url}) on the real stack ${v.signedIn ? 'signed in as a verified, funded TEST person' : 'signed out'}, found it unhealthy.`,
    '',
    `<!-- fuzz-key: ${key} -->`,
    `fuzz-key: \`${key}\``,
    ...(runUrl ? [`Workflow run: ${runUrl}`] : []),
    '',
    '## What failed',
    `Landed on \`${v.landedUrl ?? '?'}\`.`,
    ...v.invariants.map((inv) => `- ${inv.detail}`),
    '',
    '## Reproduce',
    'Reproduce it on main before fixing, on a checkout that owns a running stack:',
    '```bash',
    `node tooling/verify/control-intafaced.mjs --checkout --viewport ${v.viewport} verify-screens --filter ${v.screenId}`,
    '```',
    ...(v.screenshot ? [`The screen's picture is ${v.screenshot} in the run's nightly-screens-report artifact.`] : []),
    '',
  ].join('\n');
  return { key, title, body };
}

export function buildIssueDraft(violation, { runUrl = '' } = {}) {
  const key = violation.dedupKey || violationDedupKey(violation);
  if (violation.source === 'verify-screens') return screenIssueDraft(violation, key, runUrl);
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
  for (const v of reportViolations(report)) {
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
  const repoIdx = argv.indexOf('--repo');
  const reportPaths = argv.filter((a, i) => !a.startsWith('--') && !(repoIdx >= 0 && i === repoIdx + 1));
  const dryRun = argv.includes('--dry-run');
  const repo = repoIdx >= 0 ? argv[repoIdx + 1] : process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced';
  const runUrl =
    process.env.GITHUB_SERVER_URL && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID
      ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
      : '';

  if (!reportPaths.length || !reportPaths.every((p) => fs.existsSync(p))) {
    throw new Error(
      'Usage: node tooling/fuzz/report-fuzz-issues.mjs <fuzz-report.json | screens-report-<WxH>.json>... [--dry-run] [--repo owner/name]',
    );
  }
  const violations = reportPaths.flatMap((p) => reportViolations(JSON.parse(fs.readFileSync(p, 'utf8'))));
  const report = { violations };
  if (!violations.length) {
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
