#!/usr/bin/env node
import { downloadReport, isMainRun, JOURNEYS_FILE } from './journey-verdict.mjs';
import { refusalDetail } from './refusal.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const MAX_ATTEMPT = 5;
export const WAIT_MINUTES = { 1: 30, 2: 60, 3: 120, 4: 240 };
export const WINDOW_HOURS = 24;
export const REPORT_BYTES = 64 * 1024;

export const ISSUE_LABELS = ['regression'];

export const issueTitle = (run) => `Journeys run on main has no report: run ${run.run_number}`;

export function candidates(runs, { repo, now }) {
  const since = now - WINDOW_HOURS * 3600_000;
  const mainRuns = runs.filter((r) => isMainRun(r, repo));
  const latestGreen = mainRuns
    .filter((r) => r.status === 'completed' && r.conclusion === 'success' && Number.isFinite(r.run_number))
    .reduce((max, r) => Math.max(max, r.run_number), -1);
  return mainRuns
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped', 'success'].includes(r.conclusion))
    .filter((r) => Date.parse(r.created_at) >= since)
    .filter((r) => latestGreen < 0 || r.run_number > latestGreen)
    .sort((a, b) => a.run_number - b.run_number);
}

export function decide(run, now) {
  const attempt = Number(run.run_attempt || 1);
  if (attempt >= MAX_ATTEMPT) return 'name';
  const endedAgo = (now - Date.parse(run.updated_at)) / 60_000;
  return endedAgo >= WAIT_MINUTES[attempt] ? 'rerun' : 'wait';
}

export function issueBody(run, repo) {
  return [
    `Real-app journeys [run ${run.run_number}](https://github.com/${repo}/actions/runs/${run.id}) on main (\`${String(run.head_sha).slice(0, 10)}\`) has no \`report.json\` after ${run.run_attempt} attempts, the last ending ${run.updated_at}.`,
    '',
    "Until it has one, main's journeys verdict can't be read. Main trust re-ran its failed jobs with growing waits (tooling/ci/journeys-revive.mjs) and stops here.",
    '',
    "Next: read why its shards died before their tests. When the cause is gone, re-run the run's failed jobs; a run that can never report is settled only by rewriting the baseline from a newer run (docs/runbooks/regression-issue-state.md).",
  ].join('\n');
}

export async function tick({ repo, now, io, lazy = false }) {
  const out = [];
  for (const run of candidates(await io.listRuns(), { repo, now })) {
    if (lazy && decide(run, now) === 'wait') continue;
    if (lazy && (await io.reportLikely(run))) continue;
    if (await io.hasReport(run)) continue;
    const action = decide(run, now);
    const name = `run ${run.run_number} (${run.id}) attempt ${run.run_attempt}`;
    if (action === 'wait') {
      out.push(`${name}: no report, waiting ${WAIT_MINUTES[run.run_attempt]} min after it ended`);
      continue;
    }
    let why = 'after its last try';
    if (action === 'rerun') {
      const r = await io.rerun(run);
      if (r.ok) {
        out.push(`${name}: no report, re-run of failed jobs requested`);
        continue;
      }
      why = `and GitHub did not take its re-run (${r.status})`;
    }
    if (await io.openIssue(issueTitle(run))) out.push(`${name}: no report ${why}, issue already open`);
    else {
      await io.createIssue(issueTitle(run), issueBody(run, repo));
      out.push(`${name}: no report ${why}, issue opened`);
    }
  }
  return out;
}

async function gh(method, path, body) {
  const res = await githubFetch(path, {
    method,
    headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (res.status === 403 && /already running/i.test(text)) return { status: 201, json: null };
  if (res.status === 403 || res.status === 429)
    throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying${refusalDetail(res.headers, text)}`);
  if (method === 'GET' && !res.ok) throw new Error(`GitHub ${res.status} on ${method} ${path}`);
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const githubIo = (repo) => ({
  listRuns: async () =>
    (await gh('GET', `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&per_page=100`)).json.workflow_runs,
  reportLikely: async (run) => {
    const a = (await gh('GET', `/repos/${repo}/actions/runs/${run.id}/artifacts?name=real-app-journeys&per_page=20`)).json.artifacts ?? [];
    const newest = a.filter((x) => !x.expired).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
    return Boolean(newest && newest.size_in_bytes >= REPORT_BYTES);
  },
  hasReport: async (run) => downloadReport(repo, run.id, 'report.json', true) !== null,
  rerun: async (run) => {
    const { status } = await gh('POST', `/repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`);
    return { ok: status >= 200 && status < 300, status };
  },
  openIssue: async (title) => {
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
    return (await gh('GET', `/search/issues?q=${q}`)).json.items.find((i) => i.title === title) ?? null;
  },
  createIssue: (title, body) => gh('POST', `/repos/${repo}/issues`, { title, body, labels: ISSUE_LABELS }),
});

if (isEntry(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY;
  const lines = await tick({ repo, now: Date.now(), io: githubIo(repo), lazy: true });
  console.log(lines.length ? lines.join('\n') : 'every finished journeys run on main in the window has a report');
}
