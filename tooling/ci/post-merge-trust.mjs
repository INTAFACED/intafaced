#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isJourneyFile, readReport } from './journey-verdict.mjs';
import { githubFetch } from './github-fetch.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const JOURNEYS_WORKFLOW = 'Real-app journeys';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;
const COUNTED = new Set(['success', 'failure', 'timed_out']);
const TIME_LIMIT = /exceeded the maximum execution time|journeys reached their time limit/i;
const CANCELLED_LOOKUPS = 20;

export function stepStates(report) {
  const states = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (!m) continue;
      const key = `${m[1]}#${Number(m[2])}`;
      const tests = spec.tests ?? [];
      const state =
        tests.length && tests.every((t) => t.status === 'skipped')
          ? 'skipped'
          : tests.length && tests.every((t) => t.status === 'expected')
            ? 'passed'
            : 'failed';
      const had = states.get(key);
      states.set(key, had === 'failed' || state === 'failed' ? 'failed' : had === 'passed' || state === 'passed' ? 'passed' : 'skipped');
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report?.suites ?? []) walk(suite);
  return states;
}

export function newlyBrokenTests(before, now) {
  const was = readReport(before).tests;
  return Object.entries(readReport(now).tests)
    .filter(([k, s]) => s === 'failed' && (was[k] === 'passed' || was[k] === 'flaky'))
    .map(([k]) => k)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

const sortKeys = (keys) => [...keys].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

export function stepChanges(before, now) {
  const newlyPassing = [];
  const newlyFailing = [];
  for (const [key, state] of now) {
    if (state === 'passed' && before.get(key) === 'failed') newlyPassing.push(key);
    if (state === 'failed' && before.get(key) === 'passed') newlyFailing.push(key);
  }
  return { newlyPassing: sortKeys(newlyPassing), newlyFailing: sortKeys(newlyFailing) };
}

export const RUN_FILE_ISSUE_PREFIX = 'Run file red on main: ';
export const runFileIssueTitle = (file) => `${RUN_FILE_ISSUE_PREFIX}${file}`;

export function runFileStates(report) {
  const red = [];
  const green = [];
  for (const [file, byTitle] of Object.entries(readReport(report).runTests ?? {})) {
    if (isJourneyFile(file)) continue;
    const failing = Object.entries(byTitle)
      .filter(([, x]) => x !== 'passed')
      .map(([title, x]) => ({ title, status: x.status, first: x.first }));
    if (failing.length) red.push({ file, failing: failing.sort((a, b) => a.title.localeCompare(b.title, 'en')) });
    else green.push(file);
  }
  const byName = (a, b) => a.localeCompare(b, 'en');
  return { red: red.sort((a, b) => byName(a.file, b.file)), green: green.sort(byName) };
}

export function runFileIssueActions({ red, green }, issues) {
  const openBy = new Map(
    issues.filter((i) => i.title.startsWith(RUN_FILE_ISSUE_PREFIX)).map((i) => [i.title.slice(RUN_FILE_ISSUE_PREFIX.length), i]),
  );
  const journey = [...openBy].filter(([file]) => isJourneyFile(file)).map(([file, issue]) => ({ file, issue, journey: true }));
  return {
    open: red.filter((r) => !openBy.has(r.file)),
    close: [...green.filter((f) => openBy.has(f)).map((file) => ({ file, issue: openBy.get(file) })), ...journey],
  };
}

export function runFileIssueBody({ file, failing }, { sha, runId, runUrl }, max = 20) {
  const line = (t) => `- \`${t.title}\` (${t.status})${t.first ? `: ${t.first.slice(0, 200)}` : ''}`;
  return [
    `\`${file}\` has ${failing.length} failing test${failing.length === 1 ? '' : 's'} on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})), each on every try. It holds no journey step, so the run's verdict does not count it and the run can read green.`,
    '',
    ...failing.slice(0, max).map(line),
    ...(failing.length > max ? [`- and ${failing.length - max} more (the run's report has them all)`] : []),
    '',
    'Until it is green, the seal holds every pull request that edits this file. Fix the file or the code it reads; never skip a test to get past it.',
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the first run on main where every test in this file passes._',
  ].join('\n');
}

export function decideCheck({ conclusion, attempt, previous }) {
  if (conclusion === 'success') return 'green';
  if (conclusion !== 'failure' && conclusion !== 'timed_out') return 'ignore';
  if (previous !== 'success') return 'still-red';
  return attempt <= 1 ? 'rerun' : 'broken';
}

export function timedOutJobNames(jobs) {
  return jobs.filter((j) => (j.annotations ?? []).some((a) => TIME_LIMIT.test(a.message ?? ''))).map((j) => j.name);
}

export const runConclusion = (conclusion, timedOut) => (conclusion === 'cancelled' && timedOut.length ? 'timed_out' : conclusion);

const OUTSIDE_CAUSES = {
  'PR checks':
    'If the red job is Dependency audit, the cause is usually a new advisory on a dependency nobody changed: the job log names it. Fix that with a dependency update (or a KNOWN entry with its reason), not a revert. A red Gitleaks is the commit: revert or fix it.',
};
export const outsideCause = (check) => (OUTSIDE_CAUSES[check] ? ['', OUTSIDE_CAUSES[check]] : []);

export const checkIssueTitle = (check) => `Broken on main: ${check}`;

export const MONEY_CHECK = 'Customer Money browser checks';
export const MONEY_WORKFLOW_FILE = '.github/workflows/customer-money-browser.yml';
export const MONEY_ROLLUP_STEP = 'Every part passed';

export function browserCheckSteps(workflowText) {
  const steps = new Map();
  let name = null;
  for (const line of String(workflowText).split('\n')) {
    const n = /^\s*- name:\s*(.+?)\s*$/.exec(line);
    if (n) {
      name = n[1].replace(/^(['"])(.*)\1$/, '$2');
      continue;
    }
    const r = /^\s*run:\s*pnpm exec playwright test --config (\S+)\s*$/.exec(line);
    if (r && name) steps.set(name, r[1]);
  }
  return steps;
}

export function failingBrowserChecks(jobs, steps) {
  const all = [...new Set(steps.values())];
  const failed = (jobs ?? [])
    .flatMap((j) => (j.steps ?? []).filter((s) => s.conclusion === 'failure').map((s) => s.name))
    .filter((n) => n !== MONEY_ROLLUP_STEP);
  const named = failed.map((n) => steps.get(n));
  return failed.length && named.every(Boolean) ? [...new Set(named)] : all;
}

export const moneyBisectDispatch = ({ good, bad, configs, runId }) => ({
  ref: 'main',
  inputs: { good, bad, tests: configs.join('\n'), red_run: String(runId) },
});

async function startMoneyBisect({ repo, runId, sha }, good) {
  const steps = browserCheckSteps(readFileSync(MONEY_WORKFLOW_FILE, 'utf8'));
  const jobs = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json);
  const configs = failingBrowserChecks(jobs, steps);
  if (!configs.length) return `bisect not started: ${MONEY_WORKFLOW_FILE} runs no Playwright config`;
  const r = await gh(
    'POST',
    `/repos/${repo}/actions/workflows/main-bisect.yml/dispatches`,
    moneyBisectDispatch({ good, bad: sha, configs, runId }),
  );
  return [204, 0].includes(r.status)
    ? `bisect started between ${good.slice(0, 10)} and ${sha.slice(0, 10)} on ${configs.join(', ')}`
    : `bisect not started: HTTP ${r.status}`;
}
export const timeLimitIssueTitle = (check) => `Broken on main: ${check} (time limit)`;
export const journeyIssueTitle = (journey) => `Journey broken on main: ${journey}`;
export const setAsideIssueTitle = (row) => `Set aside on main until ${String(row.until).slice(0, 10)}: ${row.step.replace('#', ' #')}`;

export function setAsideIssueBody(row, runUrl) {
  const until = String(row.until).slice(0, 16).replace('T', ' ');
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main (first in run ${row.since}; this issue comes from [this run](${runUrl})), so the machine set it aside until ${until} UTC (tooling/ci/journey-verdict.mjs).`,
    '',
    `- Owner: ${row.owner} (its journey's module in docs/roadmap/journeys.json).`,
    '- Until then it still runs and each run shows its result, it does not count as proven, and its failure does not turn main red, unless it fails outright in two runs in a row (broken, not flaky).',
    `- After ${until} UTC, a failure on every try turns main's journeys verdict red again; a pass only on its retry is a pass with its own \`flaky\` issue.`,
    `- Fix the test or the code it checks, never by weakening the test${row.file ? `: apps/customer/tests/real-app/${row.file}` : ''}.`,
    '',
    `<!-- set-aside: ${row.step} -->`,
    '_Opened by tooling/ci/post-merge-trust.mjs. A money step is never set aside._',
  ].join('\n');
}

export function setAsideIssueActions(rows, issues) {
  const byTitle = new Map((issues ?? []).map((i) => [i.title, i]));
  const ok = (rows ?? []).filter((r) => typeof r?.step === 'string');
  return {
    open: ok.filter((r) => r.active && !byTitle.has(setAsideIssueTitle(r))),
    close: ok
      .filter((r) => !r.active && byTitle.get(setAsideIssueTitle(r))?.state === 'open')
      .map((r) => ({ row: r, issue: byTitle.get(setAsideIssueTitle(r)) })),
  };
}
export const flakyIssueTitle = (row) => `Flaky step on main: ${row.step.replace('#', ' #')}`;
const oldFlakyIssueTitle = (row) => `Flaky money step on main: ${row.step.replace('#', ' #')}`;
export const MONEY_FLAKY_CAUSE_NOTE =
  'Money step (project-state decision PR #5008): never set aside while unexplained. Read the failure screenshot from the run first, check for a wrong amount, missing or double payment, duplicate order, or action on the wrong item, and write the cause in this issue before treating it as a test race.';

export function flakyIssueBody(row, runUrl, sha) {
  const money = row.money !== false;
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main in [this run](${runUrl}) (tooling/ci/journey-verdict.mjs).`,
    '',
    `- Owner: ${row.owner ?? 'no area named: its journey names no module in docs/roadmap/journeys.json'}.`,
    "- It is a pass: it doesn't turn main red (the lead's decision of 12 Nov 2026 under OWNER 296 and 297), but it never counts as proven from that run.",
    '- Failing on every try on main still bisects and reverts the commit that broke it.',
    ...(money ? [`- ${MONEY_FLAKY_CAUSE_NOTE}`] : []),
    `- Fix the race in the test or the code it checks, never by weakening the test${row.file ? `: apps/customer/tests/real-app/${row.file}` : ''}. A rare real bug can look like this.`,
    '',
    `<!-- flaky-step: ${row.step} -->`,
    ...(sha ? [`<!-- flaky-since: ${sha} -->`] : []),
    ...(money ? [`<!-- money-flaky: ${row.step} -->`] : []),
    '_Opened by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

export function flakyIssueActions(rows, issues) {
  const open = new Map((issues ?? []).filter((i) => i.state === 'open').map((i) => [i.title, i]));
  const seen = new Set();
  const acts = { open: [], comment: [] };
  for (const r of rows ?? []) {
    if (typeof r?.step !== 'string' || seen.has(r.step)) continue;
    seen.add(r.step);
    const issue = open.get(flakyIssueTitle(r)) ?? open.get(oldFlakyIssueTitle(r));
    if (issue) acts.comment.push({ row: r, issue });
    else acts.open.push(r);
  }
  return acts;
}

const flakyAgainMark = (row, runId) => `<!-- flaky-again: ${row.step} run ${runId} -->`;

export function flakyAgainBody({ row, runId, runUrl, attempt }) {
  return [
    `\`${row.step.replace('#', ' #')}\` failed, then passed on its retry, on main in [run ${runId}](${runUrl})${attempt ? `, attempt ${attempt}` : ''}.`,
    '',
    flakyAgainMark(row, runId),
    '_Written by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

export function flakyAgainPosted(comments, row, runId) {
  const mark = flakyAgainMark(row, runId);
  return (comments ?? []).some((c) => typeof c?.body === 'string' && c.body.includes(mark));
}

const FLAKY_MARK = /<!-- (?:money-)?flaky(?:-step)?: (J-[\w-]+?#\d+) -->/g;
const FLAKY_TITLE_STEPS = /^Flaky (?:money )?step on main: (J-[\w-]+)((?: #\d+)+)\s*$/;

export function flakyIssueSteps(issue) {
  const marked = [...String(issue?.body ?? '').matchAll(FLAKY_MARK)].map((m) => m[1]);
  if (marked.length) return [...new Set(marked)];
  const t = FLAKY_TITLE_STEPS.exec(String(issue?.title ?? ''));
  return t
    ? t[2]
        .trim()
        .split(/\s+/)
        .map((n) => `${t[1]}${n}`)
    : [];
}

export function flakyIssueBase(issue) {
  const body = String(issue?.body ?? '');
  const settle = /<!-- journeys-settle v1 (\{.*?\}) -->/.exec(body);
  let sha = /<!-- flaky-since: ([0-9a-f]{7,40}) -->/.exec(body)?.[1] ?? null;
  if (!sha && settle) {
    try {
      sha = JSON.parse(settle[1]).sha ?? null;
    } catch {
      sha = null;
    }
  }
  return sha ? { sha } : { at: issue?.created_at ?? null };
}

export async function flakyPromotions({ issues, now, prev, nowRun, prevRun, newer }) {
  if (!prevRun || !nowRun) return [];
  const out = [];
  for (const issue of issues ?? []) {
    const labels = (issue.labels ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
    if (issue.state !== 'open' || issue.pull_request || !labels.includes('flaky') || labels.includes('regression')) continue;
    const step = flakyIssueSteps(issue).find((s) => now[s] === 'failed' && prev[s] === 'failed');
    if (!step) continue;
    const base = flakyIssueBase(issue);
    if ((await newer(base, prevRun)) && (await newer(base, nowRun))) out.push({ issue, step });
  }
  return out;
}

export function flakyPromotionBody({ step, nowRun, prevRun }) {
  const s = step.replace('#', ' #');
  return [
    `\`${s}\` failed outright, on every try, in two full runs on main in a row since this issue was filed: [run ${prevRun.id}](${prevRun.html_url}) on \`${prevRun.head_sha.slice(0, 10)}\` and [run ${nowRun.id}](${nowRun.html_url}) on \`${nowRun.head_sha.slice(0, 10)}\`. That is broken, not flaky: it is now a \`regression\` and goes out first, like any red on main.`,
    '',
    'Find what makes it fail in the full run (often an earlier test changing shared state), and fix it there; never by weakening the test.',
    '',
    '_Posted by tooling/ci/post-merge-trust.mjs._',
  ].join('\n');
}

const CHECK_RED = /failed twice on `([0-9a-f]{7,40})`/g;
const STEPS_MARK = /<!-- steps: ([^>]*) -->/g;

export function checkRedShas(texts) {
  return [...new Set(texts.flatMap((t) => [...(t ?? '').matchAll(CHECK_RED)].map((m) => m[1])))];
}

export function issueSteps(texts) {
  return sortKeys(
    new Set(
      texts.flatMap((t) =>
        [...(t ?? '').matchAll(STEPS_MARK)].flatMap((m) =>
          m[1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        ),
      ),
    ),
  );
}

export function commitLines(commits, max = 30) {
  const lines = commits.slice(-max).map((c) => {
    const subject = (c.commit?.message ?? '').split('\n')[0];
    const who = c.author?.login ? ` by ${c.author.login}` : '';
    return `- \`${c.sha.slice(0, 10)}\` ${subject}${who}`;
  });
  if (commits.length > max) lines.unshift(`- … ${commits.length - max} older commits (see the compare link)`);
  return lines;
}

export function breakingCommitLines(commits, url) {
  if (commits.length === 0)
    return ['No commit changed between these runs, so no commit broke it: the step is flaky or something outside the code changed.'];
  return [
    commits.length === 1 ? 'The breaking commit:' : `The breaking commit is one of these ${commits.length} ([compare](${url})):`,
    ...commitLines(commits),
  ];
}

async function gh(method, path, body, { alreadyRunningOk = false } = {}) {
  if (process.env.DRY_RUN === '1' && method !== 'GET') {
    console.log(`DRY_RUN ${method} ${path}${body ? `\n${JSON.stringify(body, null, 2)}` : ''}`);
    return { status: 0, json: null };
  }
  const res = await githubFetch(path, {
    method,
    headers: {
      ...(process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {}),
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (alreadyRunningOk && res.status === 403 && /already running/i.test(text)) return { status: 403, json: null, alreadyRunning: true };
  if (res.status === 403 || res.status === 429) {
    throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying`);
  }
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const newer = (a, b) => (Date.parse(a.created_at) - Date.parse(b.created_at) || a.id - b.id) > 0;

export function newestArtifacts(artifacts) {
  const byName = new Map();
  for (const a of artifacts ?? []) if (!a.expired && (!byName.has(a.name) || newer(a, byName.get(a.name)))) byName.set(a.name, a);
  return [...byName.values()];
}

const SHARD_JOB = /^Journeys \(shard (\d+) of (\d+)\)$/;
const SHARD_ARTIFACT = /^real-app-journeys-shard-(\d+)$/;

export function shardsWithoutReport(jobs, artifacts) {
  const totals = (jobs ?? []).map((j) => SHARD_JOB.exec(j?.name ?? '')?.[2]).filter(Boolean);
  if (!totals.length) return [];
  const total = Math.max(...totals.map(Number));
  const sent = new Set((artifacts ?? []).map((n) => SHARD_ARTIFACT.exec(n)?.[1]).filter(Boolean));
  return Array.from({ length: total }, (_, i) => String(i + 1))
    .filter((n) => !sent.has(n))
    .map((n) => `shard ${n} of ${total}`);
}

export const rerunTaken = (r) => Boolean(r?.alreadyRunning) || (Number.isInteger(r?.status) && r.status >= 200 && r.status < 300);

export function shardRerun({ attempt, conclusion, jobs, missing }) {
  if (!(attempt <= 1 && conclusion === 'failure' && missing.length > 0)) return { rerun: false };
  const shardName = (j) => {
    const m = SHARD_JOB.exec(j?.name ?? '');
    return m ? `shard ${m[1]} of ${m[2]}` : null;
  };
  const withJob = new Set((jobs ?? []).map(shardName).filter(Boolean));
  if (!missing.every((m) => withJob.has(m)))
    return { rerun: false, why: 'a shard with no report has no job (abandoned), so only a person may re-run the whole run' };
  const failed = (jobs ?? []).filter((j) => shardName(j) && j.conclusion && j.conclusion !== 'success' && j.conclusion !== 'skipped');
  if (!failed.every((j) => missing.includes(shardName(j))))
    return { rerun: false, why: 'a failed shard also sent a report, and a re-run would replace it' };
  return { rerun: true };
}

async function missingShardReports(repo, runId) {
  const jobs = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json);
  const { json: arts } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`);
  if (!Array.isArray(jobs) || !Array.isArray(arts?.artifacts)) throw new Error(`could not read run ${runId}'s jobs or artifacts`);
  const missing = shardsWithoutReport(
    jobs,
    arts.artifacts.filter((a) => !a.expired).map((a) => a.name),
  );
  return { missing, jobs };
}

async function timedOutJobs(repo, runId) {
  const all = await runJobs(`/repos/${repo}/actions/runs/${runId}/jobs`, async (p) => (await gh('GET', p)).json);
  const jobs = [];
  for (const job of all ?? []) {
    if (job.conclusion === 'success' || job.conclusion === 'skipped') continue;
    const { json: annotations } = await gh('GET', `/repos/${repo}/check-runs/${job.id}/annotations?per_page=50`);
    jobs.push({ name: job.name, annotations: annotations ?? [] });
  }
  return timedOutJobNames(jobs);
}

const MAIN_EVENTS = new Set(['push', 'workflow_dispatch', 'schedule']);

export function newerGreenRun(runs, runId, createdAt) {
  return (
    (runs ?? [])
      .filter(
        (r) =>
          r.id !== Number(runId) &&
          r.created_at > createdAt &&
          MAIN_EVENTS.has(r.event) &&
          (!r.status || r.status === 'completed') &&
          r.conclusion === 'success',
      )
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  );
}

async function completedMainRuns(repo, workflowId) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&status=completed&per_page=100`);
  return json?.workflow_runs ?? [];
}

async function earlierRuns(repo, workflowId, runId, createdAt, want, completed) {
  const all = completed ?? (await completedMainRuns(repo, workflowId));
  const runs = all
    .filter((r) => r.id !== Number(runId) && r.created_at < createdAt && MAIN_EVENTS.has(r.event))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const out = [];
  let lookups = 0;
  for (const r of runs) {
    if (out.length >= want) break;
    if (COUNTED.has(r.conclusion)) out.push(r);
    else if (r.conclusion === 'cancelled' && lookups++ < CANCELLED_LOOKUPS && (await timedOutJobs(repo, r.id)).length)
      out.push({ ...r, conclusion: 'timed_out' });
  }
  return out;
}

async function findOpenIssue(repo, title) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  return (json?.items ?? []).find((i) => i.title === title) ?? null;
}

async function openIssuesTitled(repo, prefix) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${prefix.trim()}"`);
  const { json } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  return (json?.items ?? []).filter((i) => i.title.startsWith(prefix));
}

async function issueTexts(repo, issue) {
  const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  return [issue.body, ...(comments ?? []).map((c) => c.body)];
}

export const ISSUE_LABELS = { break: ['regression'], setAside: ['flaky'] };

export const newIssuePayload = (title, body, labels = []) => ({ title, body, ...(labels.length ? { labels } : {}) });

async function upsertIssue(repo, title, body, labels = []) {
  const existing = await findOpenIssue(repo, title);
  if (existing) {
    await gh('POST', `/repos/${repo}/issues/${existing.number}/comments`, { body });
    if (labels.length) await gh('POST', `/repos/${repo}/issues/${existing.number}/labels`, { labels });
    return `commented on #${existing.number}`;
  }
  const { json } = await gh('POST', `/repos/${repo}/issues`, newIssuePayload(title, body, labels));
  return `opened #${json?.number}`;
}

async function closeIssue(repo, issue, body) {
  await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  await gh('PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
}

async function between(repo, from, to) {
  const { json } = await gh('GET', `/repos/${repo}/compare/${from}...${to}`);
  return { commits: json?.commits ?? [], url: `https://github.com/${repo}/compare/${from.slice(0, 10)}...${to.slice(0, 10)}` };
}

async function journeyReport(repo, runId, file = 'report.json') {
  const { json } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?name=${JOURNEYS_ARTIFACT}&per_page=5`);
  const artifact = newestArtifacts(json?.artifacts).find((a) => a.name === JOURNEYS_ARTIFACT);
  if (!artifact) return null;
  const res = await githubFetch(artifact.archive_download_url, {
    headers: process.env.GH_TOKEN ? { authorization: `Bearer ${process.env.GH_TOKEN}` } : {},
  });
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on the artifact of run ${runId}: stopping`);
  if (!res.ok) return null;
  const dir = mkdtempSync(join(tmpdir(), 'journeys-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith(`journeys/${file}`) || e === file);
    if (!entry) return null;
    return JSON.parse(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function summary(lines) {
  const text = `${lines.join('\n')}\n`;
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

async function wholeRunCheck(ctx) {
  const { repo, name, runId, attempt, conclusion, sha, runUrl, earlier, newerGreen } = ctx;
  const prev = earlier[0];
  const action = decideCheck({ conclusion, attempt, previous: prev?.conclusion });
  console.log(`${name} run ${runId} attempt ${attempt}: ${conclusion} (previous: ${prev?.conclusion ?? 'none'}) -> ${action}`);
  if (newerGreen && (action === 'rerun' || action === 'broken' || action === 'still-red')) {
    console.log(
      `${name} run ${runId} attempt ${attempt}: ${conclusion}, superseded by newer green run ${newerGreen.id} (${newerGreen.head_sha.slice(0, 10)}); no re-run or issue`,
    );
    return;
  }
  if (action === 'rerun') {
    const r = await gh('POST', `/repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`, undefined, { alreadyRunningOk: true });
    console.log(
      r.alreadyRunning
        ? 'a re-run of this run is already in progress; no further action until it finishes'
        : `re-run of failed jobs requested (${r.status}); no further action until it finishes`,
    );
    return;
  }
  if (action === 'broken') {
    const { commits, url } = await between(repo, prev.head_sha, sha);
    const body = [
      `\`${name}\` failed twice on \`${sha.slice(0, 10)}\` (the failed jobs were re-run once): [run ${runId}](${runUrl}). It passed on \`${prev.head_sha.slice(0, 10)}\` ([run ${prev.id}](${prev.html_url})).`,
      '',
      ...breakingCommitLines(commits, url),
      ...outsideCause(name),
      ...(name === MONEY_CHECK
        ? ['', 'Main bisect searches these commits for the one that broke it and opens its revert, which merges by itself.']
        : []),
      '',
      '_Opened by tooling/ci/post-merge-trust.mjs. Nothing is skipped or blocked; fix or revert the commit._',
    ].join('\n');
    console.log(await upsertIssue(repo, checkIssueTitle(name), body, ISSUE_LABELS.break));
    if (name === MONEY_CHECK) console.log(await startMoneyBisect(ctx, prev.head_sha));
    return;
  }
  if (action === 'still-red') {
    if (!prev) return;
    const open = await findOpenIssue(repo, checkIssueTitle(name));
    if (open) return console.log(`#${open.number} already tracks it`);
    const lastGreen = (await earlierRuns(repo, ctx.workflowId, runId, ctx.createdAt, 100, ctx.completed)).find(
      (r) => r.conclusion === 'success',
    );
    const range = lastGreen ? await between(repo, lastGreen.head_sha, sha) : null;
    console.log(
      await upsertIssue(
        repo,
        checkIssueTitle(name),
        untrackedRedBody({ name, sha, runId, runUrl, prev, lastGreen, range }),
        ISSUE_LABELS.break,
      ),
    );
  }
  if (action === 'green') {
    const issue = await findOpenIssue(repo, checkIssueTitle(name));
    if (!issue) return console.log(`no open "${checkIssueTitle(name)}" issue`);
    const reds = checkRedShas(await issueTexts(repo, issue));
    const statuses = [];
    for (const red of reds) statuses.push((await gh('GET', `/repos/${repo}/compare/${red}...${sha}`)).json?.status);
    if (!statuses.length || !statuses.every((s) => s === 'ahead' || s === 'identical'))
      return console.log(`#${issue.number} stays open (${reds.join(', ') || 'no red commit named'}: ${statuses.join(', ')})`);
    await closeIssue(
      repo,
      issue,
      `\`${name}\` passes again on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    console.log(`closed #${issue.number}`);
  }
}

export function untrackedRedBody({ name, sha, runId, runUrl, prev, lastGreen, range }) {
  return [
    `\`${name}\` failed twice on \`${sha.slice(0, 10)}\`: [run ${runId}](${runUrl}), and the run before it on \`${prev.head_sha.slice(0, 10)}\` ([run ${prev.id}](${prev.html_url})). No open issue tracked it.`,
    '',
    ...(lastGreen
      ? [
          `It last passed on \`${lastGreen.head_sha.slice(0, 10)}\` ([run ${lastGreen.id}](${lastGreen.html_url})). The breaking commit is one of these ${range.commits.length} ([compare](${range.url})):`,
          ...commitLines(range.commits),
        ]
      : ['No green run in the last 100 finished runs on main, so no commit range can be named.']),
    ...outsideCause(name),
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. Nothing is skipped or blocked; it closes itself when the check passes again._',
  ].join('\n');
}

export const LOST_SHARD_TITLE = 'Broken on main: Real-app journeys (shard lost)';

export function lostShardBody({ missing, sha, runId, runUrl, attempt, why }) {
  return [
    `${missing.map((m) => `\`${m}\``).join(', ')} sent no report on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl}), attempt ${attempt}${why ? `; ${why}` : ', after its one re-run'}), so ${missing.length === 1 ? 'its' : 'their'} journeys count as not passing.`,
    '',
    "Read the shard job's log for the step that died before the tests (a runner lost, a package mirror down, the stack not starting); never skip a journey to get past it.",
    '',
    '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the next run where every shard reports._',
  ].join('\n');
}

async function lostShardCheck({ repo, runId, sha, runUrl, attempt }, missing, why) {
  if (missing.length) {
    const body = lostShardBody({ missing, sha, runId, runUrl, attempt, why });
    return `- Shards with no report: ${missing.join(', ')}: ${await upsertIssue(repo, LOST_SHARD_TITLE, body, ISSUE_LABELS.break)}`;
  }
  const issue = await findOpenIssue(repo, LOST_SHARD_TITLE);
  if (!issue) return null;
  await closeIssue(
    repo,
    issue,
    `Every shard of [run ${runId}](${runUrl}) on \`${sha.slice(0, 10)}\` sent its report. Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
  );
  return `- Shards with no report: none, closed #${issue.number}`;
}

async function timeLimitCheck({ repo, name, runId, sha, runUrl, timedOut, newerGreen }) {
  const title = timeLimitIssueTitle(name);
  if (timedOut.length) {
    if (newerGreen)
      return `- Time limit: ${timedOut.join(', ')}: superseded by newer green [run ${newerGreen.id}](${newerGreen.html_url}) on \`${newerGreen.head_sha.slice(0, 10)}\`, no issue opened`;
    const body = [
      `${timedOut.map((j) => `\`${j}\``).join(', ')} hit a time limit on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})), so ${timedOut.length === 1 ? 'its' : 'their'} journeys did not finish and count as not passing.`,
      '',
      'Find the step that hangs, or give the journeys more shards (MAX_SHARDS in tooling/scripts/journey-shards.mjs); never shorten or skip a journey to fit.',
      '',
      '_Opened by tooling/ci/post-merge-trust.mjs. It closes itself on the next run where no job hits its limit._',
    ].join('\n');
    return `- Time limit: ${timedOut.join(', ')}: ${await upsertIssue(repo, title, body, ISSUE_LABELS.break)}`;
  }
  const issue = await findOpenIssue(repo, title);
  if (!issue) return null;
  await closeIssue(
    repo,
    issue,
    `No job hit its time limit on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
  );
  return `- Closed #${issue.number} (no job hit its time limit)`;
}

async function setAsideCheck({ repo, runId, runUrl }) {
  const list = await journeyReport(repo, runId, 'set-aside.json');
  if (!list?.steps?.length) return null;
  const q = encodeURIComponent(`repo:${repo} is:issue in:title "Set aside on main until"`);
  const { json: found } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  const { open, close } = setAsideIssueActions(list.steps, found?.items ?? []);
  const lines = [];
  for (const row of open) {
    const { json } = await gh(
      'POST',
      `/repos/${repo}/issues`,
      newIssuePayload(setAsideIssueTitle(row), setAsideIssueBody(row, runUrl), ISSUE_LABELS.setAside),
    );
    lines.push(`- ${row.step} set aside until ${row.until} (owner: ${row.owner}): opened #${json?.number}`);
  }
  for (const { row, issue } of close) {
    await closeIssue(
      repo,
      issue,
      `The set-aside of ${row.step.replace('#', ' #')} ended on ${row.until}: a failure on every try now turns main's journeys verdict red, and a pass only on its retry opens its own \`flaky\` issue ([run](${runUrl})).\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(`- ${row.step}: set-aside ended, closed #${issue.number}`);
  }
  return lines;
}

async function flakyCheck({ repo, runId, runUrl, sha, attempt, createdAt }) {
  const list = await journeyReport(repo, runId, 'set-aside.json');
  const rows = list?.flaky ?? list?.moneyFlaky ?? [];
  if (!rows.length) return null;
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "on main" Flaky`);
  const { json: found } = await gh('GET', `/search/issues?q=${q}&per_page=100`);
  const lines = [];
  const acts = flakyIssueActions(rows, found?.items ?? []);
  for (const { row, issue } of acts.comment) {
    const since = createdAt ? `&since=${encodeURIComponent(createdAt)}` : '';
    const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100${since}`);
    if (!Array.isArray(comments)) {
      lines.push(`- ${row.step} passed only on its retry again: #${issue.number}'s comments not read, so none written`);
      continue;
    }
    if (flakyAgainPosted(comments, row, runId)) continue;
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: flakyAgainBody({ row, runId, runUrl, attempt }) });
    lines.push(`- ${row.step} passed only on its retry again: commented on #${issue.number}`);
  }
  for (const row of acts.open) {
    const { json } = await gh('POST', `/repos/${repo}/issues`, {
      title: flakyIssueTitle(row),
      body: flakyIssueBody(row, runUrl, sha),
      labels: ['flaky'],
    });
    lines.push(`- ${row.step} passed only on its retry (owner: ${row.owner ?? 'none named'}): opened #${json?.number}`);
  }
  return lines;
}

async function promoteFlaky({ repo, runId, sha, createdAt }, now, prev, prevRun) {
  const { json: issues } = await gh('GET', `/repos/${repo}/issues?labels=flaky&state=open&per_page=100`);
  if (!Array.isArray(issues)) return ['- Flaky issues not read, so none was checked for a regression.'];
  const nowRun = { id: runId, head_sha: sha, created_at: createdAt, html_url: `https://github.com/${repo}/actions/runs/${runId}` };
  const seen = new Map();
  const newer = async (base, run) => {
    if (!base.sha) return Boolean(base.at && run.created_at > base.at);
    const k = `${base.sha}...${run.head_sha}`;
    if (!seen.has(k)) seen.set(k, (await gh('GET', `/repos/${repo}/compare/${k}?per_page=1`)).json?.status === 'ahead');
    return seen.get(k);
  };
  const lines = [];
  const promoted = await flakyPromotions({ issues, now: readReport(now).states, prev: readReport(prev).states, nowRun, prevRun, newer });
  for (const { issue, step } of promoted) {
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: flakyPromotionBody({ step, nowRun, prevRun }) });
    await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: ['regression'] });
    lines.push(`- #${issue.number} (${step}) failed outright in two full runs in a row: now a regression`);
  }
  return lines;
}

async function runFileCheck({ repo, runId, sha, runUrl }, report) {
  const states = runFileStates(report);
  if (!states.red.length && !states.green.length) return null;
  const { json: issues } = await gh(
    'GET',
    `/search/issues?q=${encodeURIComponent(`repo:${repo} is:issue is:open in:title "${RUN_FILE_ISSUE_PREFIX.trim()}"`)}&per_page=100`,
  );
  if (!Array.isArray(issues?.items)) return ['- Open run-file issues not read, so none was opened or closed.'];
  const { open, close } = runFileIssueActions(states, issues.items);
  const lines = [];
  for (const row of open) {
    const { json } = await gh(
      'POST',
      `/repos/${repo}/issues`,
      newIssuePayload(runFileIssueTitle(row.file), runFileIssueBody(row, { sha, runId, runUrl }), ISSUE_LABELS.break),
    );
    lines.push(`- ${row.file}: ${row.failing.length} failing, opened #${json?.number}`);
  }
  const tracked = new Set(issues.items.map((i) => i.title));
  for (const row of states.red)
    if (tracked.has(runFileIssueTitle(row.file))) lines.push(`- ${row.file}: ${row.failing.length} failing, its issue is open`);
  for (const { file, issue, journey } of close) {
    await closeIssue(
      repo,
      issue,
      journey
        ? `\`${file}\` is a journey file: the verdict judges its tests with no step title once they have passed on main, and one that never passed is work not built yet (#14211). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`
        : `Every test in \`${file}\` passes on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(journey ? `- ${file}: a journey file, closed #${issue.number}` : `- ${file}: green again, closed #${issue.number}`);
  }
  return lines;
}

async function journeysCheck(ctx) {
  const timeLine = await timeLimitCheck(ctx);
  if (timeLine) summary(['### Journeys time limit', '', timeLine]);
  const asideLines = await setAsideCheck(ctx);
  if (asideLines?.length) summary(['### Set aside by the machine', '', ...asideLines]);
  const flakyLines = await flakyCheck(ctx);
  if (flakyLines?.length) summary(['### Steps that passed only on their retry', '', ...flakyLines]);
  const { missing, jobs } = await missingShardReports(ctx.repo, ctx.runId);
  if (missing.length && ctx.newerGreen) {
    summary([
      '### Shards with no report',
      '',
      `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Superseded by newer green [run ${ctx.newerGreen.id}](${ctx.newerGreen.html_url}) on \`${ctx.newerGreen.head_sha.slice(0, 10)}\`, so no re-run and no issue.`,
    ]);
  } else {
    const again = shardRerun({ attempt: ctx.attempt, conclusion: ctx.conclusion, jobs, missing });
    if (again.rerun) {
      const r = await gh('POST', `/repos/${ctx.repo}/actions/runs/${ctx.runId}/rerun-failed-jobs`, undefined, { alreadyRunningOk: true });
      if (rerunTaken(r))
        return summary([
          '### Shards with no report',
          '',
          `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Re-ran the failed jobs once (${r.status}); no shard that reported is re-run, and the next attempt is judged instead.`,
        ]);
      summary([
        '### Shards with no report',
        '',
        `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. GitHub didn't take the re-run (${r.status}), so this attempt is judged as it is: their journeys count as not passing.`,
        await lostShardCheck(ctx, missing, `GitHub didn't take its re-run (${r.status})`),
      ]);
    } else if (missing.length)
      summary([
        '### Shards with no report',
        '',
        `${missing.length} shard(s) sent no report on attempt ${ctx.attempt}: ${missing.join(', ')}. Their journeys count as not passing${again.why ? `; not re-run: ${again.why}` : ''}.`,
        await lostShardCheck(ctx, missing, again.why ? `not re-run: ${again.why}` : null),
      ]);
    else {
      const closed = await lostShardCheck(ctx, [], null);
      if (closed) summary(['### Shards with no report', '', closed]);
    }
  }
  const { repo, runId, sha, runUrl, earlier } = ctx;
  const now = await journeyReport(repo, runId);
  if (!now)
    return summary([`### Journeys against earlier runs`, '', `Run ${runId} kept no journey report, so there is nothing to compare.`]);
  const nowStates = stepStates(now);
  const fileLines = await runFileCheck(ctx, now);
  if (fileLines?.length) summary(['### Run files with no journey steps', '', ...fileLines]);
  const [prevRun] = earlier;
  const prev = prevRun ? await journeyReport(repo, prevRun.id) : null;
  const lines = ['### Journeys against earlier runs', ''];
  if (!prev) {
    lines.push('No earlier finished run kept a journey report, so nothing is compared yet.');
    return summary(lines);
  }
  const prevStates = stepStates(prev);
  const { newlyPassing, newlyFailing } = stepChanges(prevStates, nowStates);
  lines.push(`Against [run ${prevRun.id}](${prevRun.html_url}) (\`${prevRun.head_sha.slice(0, 10)}\`):`, '');
  lines.push(`- Newly passing (${newlyPassing.length}): ${newlyPassing.join(', ') || 'none'}`);
  lines.push(
    `- Newly broken (${newlyFailing.length}): ${newlyFailing.join(', ') || 'none'}${newlyFailing.length ? ' (the journeys revert decides each one)' : ''}`,
  );
  const testsBroken = newlyBrokenTests(prev, now);
  lines.push(
    `- Tests with no step title newly broken (${testsBroken.length}): ${testsBroken.map((k) => `\`${k.split('#test ')[1]}\``).join(', ') || 'none'}${testsBroken.length ? " (the run's verdict judges them; no revert starts for them)" : ''}`,
  );

  lines.push(...(await promoteFlaky(ctx, now, prev, prevRun)));

  for (const issue of await openIssuesTitled(repo, journeyIssueTitle(''))) {
    const journey = issue.title.slice(journeyIssueTitle('').length);
    const steps = issueSteps(await issueTexts(repo, issue));
    if (!steps.length || !steps.every((s) => nowStates.get(s) === 'passed')) continue;
    await closeIssue(
      repo,
      issue,
      `${steps.join(', ')} pass again on \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). Closing.\n\n_Closed by tooling/ci/post-merge-trust.mjs._`,
    );
    lines.push(`- Closed #${issue.number} (${journey} passes again)`);
  }

  summary(lines);
}

async function main() {
  const {
    GITHUB_REPOSITORY: repo,
    WORKFLOW_ID: workflowId,
    WORKFLOW_NAME: name,
    RUN_ID: runId,
    RUN_ATTEMPT,
    CONCLUSION: rawConclusion,
    HEAD_SHA: sha,
  } = process.env;
  if (!repo || !workflowId || !name || !runId || !rawConclusion || !sha)
    throw new Error('GITHUB_REPOSITORY, WORKFLOW_ID, WORKFLOW_NAME, RUN_ID, CONCLUSION and HEAD_SHA are required');
  const attempt = Number(RUN_ATTEMPT || 1);
  const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${runId}`);
  if (!run?.created_at) throw new Error(`could not read run ${runId}`);
  const timedOut = COUNTED.has(rawConclusion) || rawConclusion === 'cancelled' ? await timedOutJobs(repo, runId) : [];
  const conclusion = runConclusion(rawConclusion, timedOut);
  if (!COUNTED.has(conclusion)) return console.log(`${name} run ${runId}: ${conclusion}, nothing to compare`);
  const journeys = name === JOURNEYS_WORKFLOW;
  const completed = await completedMainRuns(repo, workflowId);
  const earlier = await earlierRuns(repo, workflowId, runId, run.created_at, 1, completed);
  const newerGreen = newerGreenRun(completed, runId, run.created_at);
  const ctx = {
    repo,
    name,
    runId,
    attempt,
    conclusion,
    sha,
    runUrl,
    earlier,
    completed,
    newerGreen,
    timedOut,
    workflowId,
    createdAt: run.created_at,
  };
  return journeys ? journeysCheck(ctx) : wholeRunCheck(ctx);
}

if (isEntry(import.meta.url)) {
  main().catch((e) => {
    console.error(`✖ post-merge-trust: ${e.message}`);
    process.exit(1);
  });
}
