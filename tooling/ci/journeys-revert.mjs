#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JOURNEYS_ARTIFACT, JOURNEYS_WORKFLOW, MONEY_FLAKY_CAUSE_NOTE, newestArtifacts, stepStates } from './post-merge-trust.mjs';
import { journeyTouch } from './journey-touch.mjs';
import { SUBSCRIBES, loadMap, runsBehind } from './journey-reach-map.mjs';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { parseJobs, parseTests } from './bisect-main.mjs';
import { AUTO_REVERT_AUTHOR, AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { BASELINE_PATH, moneyGuardAt } from './journey-verdict.mjs';
import { nightSteps } from './night-tests.mjs';
import { budgetLine, isBudgetResponse } from './api-budget.mjs';
import { githubFetch } from './github-fetch.mjs';

const SHA = /^[0-9a-f]{40}$/;
const STEP = /^J-[a-z0-9-]+-\d+#\d+$/;
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;
const BASE = /^(?!.*\.\.)(?!\/)[A-Za-z0-9._/-]{1,200}$/;
export const REAL_APP = 'apps/customer/tests/real-app/';
export const LEAVE_OUT_ARTIFACT = 'real-app-journeys-leave-out';
export const MAX_COMMITS = 200;
export const BRANCH_PREFIX = 'revert/auto-';
export const REVERT_TOKEN = { repositories: ['intafaced'], permissions: { contents: 'write', pull_requests: 'write' } };

export function outrightFailures(report) {
  const out = new Map();
  const walk = (suite, file) => {
    const f = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (!m) continue;
      if ((spec.tests ?? []).some((t) => t.status === 'unexpected'))
        out.set(
          `${m[1]}#${Number(m[2])}`,
          String(spec.file ?? f ?? '')
            .split('/')
            .pop(),
        );
    }
    for (const child of suite.suites ?? []) walk(child, f);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file);
  return out;
}

export function outrightStates(report) {
  const states = stepStates(report);
  const failed = outrightFailures(report);
  for (const [k, v] of states) if (v === 'failed' && !failed.has(k)) states.set(k, 'flaky');
  return states;
}

export function revertSteps(previous, now, changed = null, leftOut = new Set(), unproven = new Set()) {
  const before = stepStates(previous);
  for (const key of unproven) if (before.get(key) === 'passed') before.set(key, 'failed');
  for (const key of leftOut) if (!before.has(key)) before.set(key, 'failed');
  const failed = outrightFailures(now);
  return [...outrightStates(now)]
    .filter(([key, state]) => state === 'failed' && (before.get(key) === 'passed' || (!before.has(key) && changed?.has(failed.get(key)))))
    .map(([key]) => key)
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function strengthenedSteps(text) {
  try {
    const steps = JSON.parse(String(text ?? '')).steps;
    return new Map(
      (Array.isArray(steps) ? steps : [])
        .filter((e) => e?.state === 'unbuilt' && SHA.test(String(e?.strengthenedBy ?? '')))
        .map((e) => [String(e.step), e.strengthenedBy]),
    );
  } catch {
    return new Map();
  }
}

export async function unprovenPasses(strengthened, prevSha, contains) {
  const out = new Set();
  const read = new Map();
  for (const [step, sha] of strengthened) {
    if (!read.has(sha)) read.set(sha, await contains(sha, prevSha));
    if (read.get(sha) === false) out.add(step);
  }
  return out;
}

export function leftOutSteps(text) {
  const out = new Set();
  for (const line of String(text ?? '').split('\n')) {
    const m = STEP_TITLE.exec(line.split(' › ').at(-1)?.trim() ?? '');
    if (m) out.add(`${m[1]}#${Number(m[2])}`);
  }
  return out;
}

export function journeyFilesChanged(files) {
  return new Set(
    (files ?? [])
      .filter((f) => f?.status !== 'removed')
      .map((f) => String(f?.filename ?? ''))
      .filter((f) => f.startsWith(REAL_APP) && f.endsWith('.pw.mjs'))
      .map((f) => f.split('/').pop()),
  );
}

export function parseSteps(text) {
  const steps = [
    ...new Set(
      String(text ?? '')
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  const bad = steps.filter((s) => !STEP.test(s));
  if (bad.length) throw new Error(`not a journey step (J-x-01#2): ${bad.join(', ')}`);
  return steps.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function commitReaches(paths, failingFiles, reach, atHead) {
  const t = journeyTouch(paths, atHead, reach);
  if (t.mode === 'full') return { reaches: true, why: t.full[0] ? `${t.full[0].path}: ${t.full[0].why}` : 'full' };
  const hit = t.files.filter((f) => failingFiles.includes(f));
  return hit.length
    ? { reaches: true, why: `reaches ${hit.join(', ')}` }
    : { reaches: false, why: `${t.mode}: ${t.files.join(', ') || 'no journey'}` };
}

export function narrow(commits, reachOf) {
  if (!commits.length) return { none: 'no commit lies between the good and the bad commit, so no commit broke it' };
  const lines = [];
  const kept = [];
  for (const sha of commits) {
    const r = reachOf(sha);
    lines.push(`\`${sha.slice(0, 10)}\`: ${r.reaches ? 'kept' : 'cannot reach the failing journeys'} (${r.why})`);
    if (r.reaches) kept.push(sha);
  }
  if (!kept.length) return { none: 'no commit in the range can reach the failing journeys', lines };
  return { probe: kept, lines };
}

export const subjectPr = (subject) => Number(/\(#(\d+)\)\s*$/.exec(String(subject ?? ''))?.[1]) || null;

export function refuseRevert({ subject, parents, files, pr }) {
  if (/^revert\b/i.test(String(subject ?? '').trim())) return 'it is itself a revert, and a revert is never reverted automatically';
  if (pr?.head?.ref?.startsWith('revert/')) return `its pull request #${pr.number} came from a revert branch`;
  if (parents !== 1) return `it has ${parents} parents (a merge commit), and only a squash commit is reverted automatically`;
  if (files.some((f) => f.startsWith('.github/workflows/')))
    return 'it changed .github/workflows, which the revert token may not push; revert it by hand';
  return null;
}

export const revertBranch = (sha) => `${BRANCH_PREFIX}${sha.slice(0, 10)}`;

export const CHECK_REVERTS = {
  ci: { what: "main's CI", workflow: 'ci.yml' },
  money: { what: "main's Customer Money browser checks", workflow: 'customer-money-browser.yml' },
};

export function revertTitle({ prNumber, sha, files, redRun, kind = 'journeys' }) {
  const what = prNumber ? `#${prNumber}` : `\`${sha.slice(0, 10)}\``;
  const base = `Revert ${what}, which turned ${CHECK_REVERTS[kind]?.what ?? 'the Real-app journeys'} red (run ${redRun})`;
  return gateFilesTouched(files).length ? `ci: ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base;
}

export function revertBody({ repo, sha, subject, prNumber, redRun, steps, base, failing, control = null }) {
  return [
    `Automatic revert by the revert on main (tooling/ci/journeys-revert.mjs, OWNER 249 (3): "a red main is reverted").`,
    '',
    `- Red run: https://github.com/${repo}/actions/runs/${redRun} on \`${base}\``,
    `- Failing: ${failing ?? steps.map((s) => `\`${s.replace('#', ' #')}\``).join(', ')}`,
    `- Culprit: ${prNumber ? `#${prNumber}` : 'no pull request found'}, commit \`${sha.slice(0, 10)}\` ${subject}`,
    ...(control
      ? [`- Control: \`${control.slice(0, 10)}\`, the last commit where these steps passed, passes again on the same kind of runner`]
      : []),
    '',
    `The commit was found between the last run where these steps passed and the run where they failed. This pull request is \`git revert ${sha.slice(0, 10)}\` and nothing else; it goes through the CI merge seal like any other and merges by itself. Don't close it to keep the change: main is green again only once it merges, and the change comes back in a new pull request with its fix.`,
    '',
    `Revert: once merged, the change returns in a new pull request with its fix (or \`git revert\` of this one).`,
  ].join('\n');
}

const refusal = (res, what) =>
  `GitHub ${res.status} on ${what}: stopping, not retrying${isBudgetResponse(res) ? `; ${budgetLine(res.headers.get('x-ratelimit-reset'))}` : ''}`;

export function client(token, deps = {}) {
  return async (method, path, body) => {
    if (process.env.DRY_RUN === '1' && method !== 'GET' && !path.endsWith('/access_tokens')) {
      console.log(`DRY_RUN ${method} ${path}${body ? `\n${JSON.stringify(body, null, 2)}` : ''}`);
      return { status: 0, json: null };
    }
    const init = {
      method,
      headers: {
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        'content-type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    };
    const res = await githubFetch(path, init, deps);
    const text = await res.text();
    if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `${method} ${path.split('?')[0]}`));
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    return { status: res.status, json };
  };
}

export const shardOf = (name) =>
  Number(
    /^(?:Journeys \(shard (\d+) of \d+\)|real-app-journeys-shard-(\d+))$/
      .exec(String(name ?? ''))
      ?.slice(1)
      .find(Boolean),
  ) || null;

export const joinReports = (reports) => ({ suites: reports.flatMap((r) => r?.suites ?? []) });

export async function runArtifacts(gh, repo, runId) {
  const all = [];
  for (let page = 1; ; page++) {
    const { json } = await gh('GET', `/repos/${repo}/actions/runs/${runId}/artifacts?per_page=100&page=${page}`);
    if (!Array.isArray(json?.artifacts)) return [];
    all.push(...json.artifacts);
    if (json.artifacts.length < 100) return newestArtifacts(all);
  }
}

async function runReport(gh, repo, runId, token, { partial = false, shards = null } = {}) {
  const live = await runArtifacts(gh, repo, runId);
  const artifact = shards ? null : live.find((a) => a.name === JOURNEYS_ARTIFACT);
  if (artifact) return artifactReport(artifact, runId, token);
  if (!partial && !shards) return null;
  const parts = live.filter((a) => shardOf(a.name) && (!shards || shards.includes(shardOf(a.name))));
  if (!parts.length) return null;
  const reports = [];
  for (const a of parts) reports.push(await artifactReport(a, runId, token));
  return reports.some(Boolean) ? joinReports(reports.filter(Boolean)) : null;
}

async function runLeftOut(gh, repo, runId, token) {
  const artifact = (await runArtifacts(gh, repo, runId)).find((a) => a.name === LEAVE_OUT_ARTIFACT);
  if (!artifact) return new Set();
  const res = await githubFetch(artifact.archive_download_url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `the leave-out list of run ${runId}`));
  if (!res.ok) return new Set();
  const dir = mkdtempSync(join(tmpdir(), 'revert-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith('leave-out.txt'));
    return entry ? leftOutSteps(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 })) : new Set();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function artifactReport(artifact, runId, token) {
  const res = await githubFetch(artifact.archive_download_url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  if (res.status === 403 || res.status === 429) throw new Error(refusal(res, `the artifact of run ${runId}`));
  if (!res.ok) return null;
  const dir = mkdtempSync(join(tmpdir(), 'revert-'));
  try {
    const zip = join(dir, 'a.zip');
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
    const entry = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' })
      .split('\n')
      .find((e) => e.endsWith('journeys/report.json') || e === 'report.json');
    return entry ? JSON.parse(execFileSync('unzip', ['-p', zip, entry], { encoding: 'utf8', maxBuffer: 256 * 2 ** 20 })) : null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function summary(lines) {
  const text = `${lines.join('\n')}\n`;
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
function output(values) {
  const text = Object.entries(values)
    .map(([k, v]) => `${k}=${v}\n`)
    .join('');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, text);
  else process.stdout.write(text);
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }).trim();
const need = (env, ...keys) => {
  const missing = keys.filter((k) => !env[k]);
  if (missing.length) throw new Error(`${missing.join(', ')} required`);
};

export const bisectTitle = (bad, steps) => `Main bisect ${bad} ${steps.join(',')}`;

export function coveredSteps(titles, bad) {
  const out = new Set();
  for (const t of titles ?? []) {
    const m = /^Main bisect ([0-9a-f]{40}) (\S+)$/.exec(String(t ?? ''));
    if (m && m[1] === bad) for (const step of m[2].split(',')) out.add(step);
  }
  return out;
}

export const REVERT_TRIES_MAX = 3;

export function revertPullState(pulls) {
  const list = (pulls ?? []).filter((p) => String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX));
  return {
    ready: list.find((p) => p.state === 'open' && !p.draft) ?? null,
    draft: list.find((p) => p.state === 'open' && p.draft) ?? null,
    merged: list.find((p) => p.merged_at) ?? null,
    closed: list.filter((p) => p.state === 'closed' && !p.merged_at && !p.draft).length,
  };
}

export const conflictMark = (sha) => `<!-- journeys-revert conflict ${sha} -->`;

export const conflictCount = (comments, sha) =>
  (comments ?? []).filter((c) => c?.user?.login === APP_LOGIN && String(c?.body ?? '').includes(conflictMark(sha))).length;

export function rearmSteps({ now, fresh = [], regression, live, stopped = new Set(), unbuilt = new Set() }) {
  const journey = (s) => s.split('#')[0];
  return [...outrightFailures(now).keys()]
    .filter((s) => !fresh.includes(s) && !unbuilt.has(s) && regression.has(journey(s)) && !live.has(s) && !stopped.has(journey(s)))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function baselineUnbuilt(text) {
  try {
    const steps = JSON.parse(String(text ?? '')).steps;
    return new Set((Array.isArray(steps) ? steps : []).filter((e) => e?.state === 'unbuilt').map((e) => String(e.step)));
  } catch {
    return new Set();
  }
}

export function rearmPlan(runs, steps) {
  const finds = (runs ?? [])
    .map((r) => ({ m: /^Main bisect ([0-9a-f]{40}) (\S+)$/.exec(String(r?.display_title ?? r?.name ?? '')), status: r?.status }))
    .filter((r) => r.m)
    .map((r) => ({ bad: r.m[1], steps: r.m[2].split(','), going: r.status !== 'completed' }));
  const out = { groups: [], busy: [], spent: [], unknown: [] };
  for (const step of steps) {
    const named = finds.filter((f) => f.steps.includes(step));
    if (!named.length) out.unknown.push(step);
    else if (named.some((f) => f.going)) out.busy.push(step);
    else if (named.length >= REVERT_TRIES_MAX) out.spent.push(step);
    else {
      const bad = named[0].bad;
      const group = out.groups.find((g) => g.bad === bad);
      if (group) group.steps.push(step);
      else out.groups.push({ bad, steps: [step] });
    }
  }
  return out;
}

export const GIVE_UP_PREFIX = 'Revert on main stopped: ';

export function giveUpNotes({ steps, why, culprit = null, redRunUrl = null }) {
  return journeysOf(steps).map((journey) => ({
    title: `${GIVE_UP_PREFIX}${journey}`,
    labels: ['regression'],
    body: [
      `The revert on main stopped trying for ${steps
        .filter((s) => s.split('#')[0] === journey)
        .map((s) => `\`${s.replace('#', ' #')}\``)
        .join(', ')}: ${why}.`,
      '',
      `- Culprit: ${culprit ?? 'not named'}`,
      ...(redRunUrl ? [`- Red run: ${redRunUrl}`] : []),
      '',
      `Main stays red on these steps until a person or a builder fixes it forward. Closing this issue lets the revert on main try again.`,
      '',
      `_Posted by tooling/ci/journeys-revert.mjs._`,
    ].join('\n'),
  }));
}

async function openGiveUps(token, repo, notes) {
  if (!token) return ['- No issues token, so no give-up issue was opened.'];
  const gh = client(token);
  const lines = [];
  for (const note of notes) {
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${note.title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === note.title);
    if (issue) {
      lines.push(`- ${note.title}: #${issue.number} is open already`);
      continue;
    }
    const made = await gh('POST', `/repos/${repo}/issues`, { title: note.title, body: note.body, labels: note.labels });
    lines.push(`- ${note.title}: opened #${made.json?.number}`);
  }
  return lines;
}

async function openIssuesFor(gh, repo, prefix, journeys, label = null) {
  const out = new Set();
  for (const journey of journeys) {
    const title = `${prefix}${journey}`;
    const q = encodeURIComponent(`repo:${repo} is:issue is:open${label ? ` label:${label}` : ''} in:title "${title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    if ((json?.items ?? []).some((i) => i.title === title)) out.add(journey);
  }
  return out;
}

async function startRevert(gh, repo, { good, bad, steps, redRun, confirm = false, revertPr = null, settle = false, again = false }) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=50`);
  const runs = json?.workflow_runs ?? [];
  const titles = runs.filter((r) => !again || r.status !== 'completed').map((r) => r.display_title ?? r.name);
  const covered = confirm || settle ? new Set() : coveredSteps(titles, bad);
  const left = steps.filter((x) => !covered.has(x));
  if (!left.length) return { started: [], missed: [] };
  const started = [];
  const missed = [];
  for (const inputs of bisectDispatches({ good, bad, steps: left, redRun, confirm, revertPr, settle })) {
    const r = await gh('POST', `/repos/${repo}/actions/workflows/main-bisect.yml/dispatches`, { ref: 'main', inputs });
    (r.status === 204 || r.status === 0 ? started : missed).push(...inputs.journeys.split(','));
  }
  return { started, missed };
}

/** External: GitHub starts no run whose concurrency group passes this many characters: the run ends `failure` with no jobs
 *  (#9261, runs 44768303533 and 44768324557). */
export const BISECT_GROUP_MAX = 400;

export const bisectGroup = ({ confirm = '', base, bad, journeys }) =>
  `main-bisect-journeys${confirm === 'true' ? '-confirm' : confirm === 'settle' ? '-settle' : ''}-${base}-${bad}-${journeys}`;

export function bisectDispatches({ good, bad, steps, redRun, confirm = false, revertPr = null, settle = false }) {
  const inputs = (list) => ({
    good,
    bad,
    journeys: list.join(','),
    red_run: String(redRun),
    base: 'main',
    ...(confirm ? { confirm: 'true', ...(revertPr ? { revert_pr: String(revertPr) } : {}) } : {}),
    ...(settle ? { confirm: 'settle' } : {}),
  });
  const fits = (list) => bisectGroup(inputs(list)).length <= BISECT_GROUP_MAX;
  const journeyOf = (step) => String(step).split('#')[0];
  const order = [...new Set(steps.map(journeyOf))];
  const parts = order.flatMap((j) => {
    const own = steps.filter((x) => journeyOf(x) === j);
    if (fits(own)) return [own];
    const split = [];
    for (const x of own) {
      const last = split.at(-1);
      if (last && fits([...last, x])) last.push(x);
      else split.push([x]);
    }
    return split;
  });
  const batches = [];
  for (const part of parts) {
    const last = batches.at(-1);
    if (last && fits([...last, ...part])) last.push(...part);
    else batches.push([...part]);
  }
  return batches.map(inputs);
}

async function startSettle(gh, repo, { steps, redRun }) {
  const { json } = await gh('GET', `/repos/${repo}/commits/main`);
  if (!SHA.test(json?.sha ?? '')) return { started: [], missed: steps };
  return startRevert(gh, repo, { good: json.sha, bad: json.sha, steps, redRun, settle: true });
}

async function changedBetween(gh, repo, base, head) {
  if (base === head) return new Set();
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const { status, json } = await gh('GET', `/repos/${repo}/compare/${base}...${head}?per_page=100&page=${page}`);
    if (status !== 200 || !Array.isArray(json?.files)) return page === 1 ? null : journeyFilesChanged(files);
    files.push(...json.files);
    if (json.files.length < 100) break;
  }
  return journeyFilesChanged(files);
}

async function passesAheadOfStricter(gh, repo, prevSha) {
  let text = '';
  try {
    text = readFileSync(BASELINE_PATH, 'utf8');
  } catch {
    return new Set();
  }
  return unprovenPasses(strengthenedSteps(text), prevSha, async (sha, runSha) => {
    const { status, json } = await gh('GET', `/repos/${repo}/compare/${sha}...${runSha}`);
    if (status !== 200 || !json?.status) return undefined;
    return ['ahead', 'identical'].includes(json.status);
  });
}

async function earlierRuns(gh, repo, workflowId, run) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/${workflowId}/runs?branch=main&status=completed&per_page=100`);
  return (json?.workflow_runs ?? [])
    .filter(
      (r) =>
        r.id !== run.id &&
        r.created_at < run.created_at &&
        ['push', 'workflow_dispatch', 'schedule'].includes(r.event) &&
        ['success', 'failure', 'timed_out'].includes(r.conclusion),
    )
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

async function backOnMain(gh, repo, { steps, culprit, redRun, token }) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=20`);
  const run = (json?.workflow_runs ?? [])
    .filter(
      (r) => ['push', 'workflow_dispatch', 'schedule'].includes(r.event) && ['success', 'failure', 'timed_out'].includes(r.conclusion),
    )
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0];
  if (!run || !SHA.test(String(run.head_sha ?? ''))) return { close: false, why: 'none could be read' };
  const report = await runReport(gh, repo, run.id, token);
  if (!report) return { close: false, why: `run ${run.id} kept no journey report` };
  const holds = async (base) =>
    ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${run.head_sha}`)).json?.status);
  const redHead = (await gh('GET', `/repos/${repo}/actions/runs/${redRun}`)).json?.head_sha;
  const d = stepsBack(steps, {
    states: outrightStates(report),
    holdsCulprit: await holds(culprit),
    pastRed: SHA.test(String(redHead ?? '')) ? await holds(redHead) : false,
  });
  return { close: d.close, why: `${run.run_number ?? run.id} on \`${run.head_sha.slice(0, 10)}\`: ${d.why}` };
}

async function trigger(env) {
  need(env, 'GITHUB_REPOSITORY', 'WORKFLOW_ID', 'RUN_ID', 'HEAD_SHA');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (!run?.created_at) throw new Error(`could not read run ${env.RUN_ID}`);
  if (run.head_branch !== 'main') return summary([`Journeys revert: run ${env.RUN_ID} is not on main; nothing to do.`]);
  const [prevRun] = await earlierRuns(gh, repo, env.WORKFLOW_ID, run);
  if (!prevRun) return summary(['Journeys revert: no earlier finished run on main; nothing to compare.']);
  const [now, prev] = [await runReport(gh, repo, run.id, env.GH_TOKEN), await runReport(gh, repo, prevRun.id, env.GH_TOKEN)];
  if (!now || !prev) return summary(['Journeys revert: one of the two runs kept no journey report; nothing is reverted.']);
  const steps = revertSteps(
    prev,
    now,
    await changedBetween(gh, repo, prevRun.head_sha, run.head_sha),
    await runLeftOut(gh, repo, prevRun.id, env.GH_TOKEN),
    await passesAheadOfStricter(gh, repo, prevRun.head_sha),
  );
  let failed;
  for (const { ran, steps: group } of lastRan(steps, prev, prevRun)) {
    if (ran !== prevRun)
      summary(await noteBreakIssues(env.GH_TOKEN, repo, nightBreakNotes({ steps: group, ran, redRun: run.id, sha: run.head_sha, repo })));
    failed = (await triggerFresh(gh, repo, { steps: group, run, prevRun: ran })) || failed;
  }
  if (!steps.length) await triggerFresh(gh, repo, { steps, run, prevRun });
  const again = await rearm(env, gh, repo, { now, fresh: steps });
  return failed || again;
}

export function lastRan(steps, prev, prevRun) {
  const night = nightSteps(prev);
  const groups = new Map();
  for (const step of steps) {
    const ran = night.get(step);
    const key = ran?.sha ?? null;
    if (!groups.has(key)) groups.set(key, { ran: ran ? { id: ran.id, head_sha: ran.sha } : prevRun, steps: [] });
    groups.get(key).steps.push(step);
  }
  return [...groups.values()];
}

export function nightBreakNotes({ steps, ran, redRun, sha, repo }) {
  const run = (id) => `[run ${id}](https://github.com/${repo}/actions/runs/${id})`;
  return journeysOf(steps).map((journey) => {
    const own = steps.filter((s) => s.split('#')[0] === journey);
    return {
      title: `${BREAK_ISSUE_PREFIX}${journey}`,
      labels: ['regression'],
      opens: true,
      body: `${own.map((s) => `\`${s.replace('#', ' #')}\``).join(', ')} failed on \`${sha.slice(0, 10)}\` (${run(redRun)}). It shows a screen customers can't open yet, so it runs once a night: it last ran, and passed, on \`${ran.head_sha.slice(0, 10)}\` (${run(ran.id)}). Main bisect searches the merges between them for the one that broke it. From now on it runs after every merge again, until it passes.\n\n<!-- steps: ${own.join(', ')} -->\n_Posted by tooling/ci/journeys-revert.mjs. It closes itself when the steps pass again on main._`,
    };
  });
}

async function triggerFresh(gh, repo, { steps, run, prevRun }) {
  if (!steps.length)
    return summary([
      `Journeys revert: no step passed on \`${prevRun.head_sha.slice(0, 10)}\` (or came new in a journey file changed since) and then failed outright; nothing new to revert.`,
    ]);
  if (prevRun.head_sha === run.head_sha) {
    const { started, missed } = await startSettle(gh, repo, { steps, redRun: run.id });
    summary([
      `Journeys revert: ${steps.join(', ')} broke with no commit between the runs, so there is nothing to revert. ${started.length ? `Started the settle run: ${started.join(', ')} run alone on main's head.` : ''}${missed.length ? ` The settle run did not start for ${missed.join(', ')}.` : ''}`,
    ]);
    if (missed.length) return 1;
    return;
  }
  const { started, missed } = await startRevert(gh, repo, { good: prevRun.head_sha, bad: run.head_sha, steps, redRun: run.id });
  summary([
    `### Journeys revert`,
    '',
    `${steps.join(', ')} passed (or came new) on \`${prevRun.head_sha.slice(0, 10)}\` (run ${prevRun.id}) and failed outright on \`${run.head_sha.slice(0, 10)}\` (run ${run.id}).`,
    started.length || missed.length
      ? [
          started.length ? `Dispatched main-bisect.yml for ${started.join(', ')} to find the culprit and open its revert.` : '',
          missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
        ]
          .filter(Boolean)
          .join(' ')
      : 'The early start (as the shards ended) already dispatched main-bisect.yml for these steps; nothing new.',
  ]);
  if (missed.length) return 1;
}

async function rearm(env, gh, repo, { now, fresh }) {
  const red = [...outrightFailures(now).keys()].filter((s) => !fresh.includes(s));
  if (!red.length) return;
  const journeys = journeysOf(red);
  const regression = await openIssuesFor(gh, repo, BREAK_ISSUE_PREFIX, journeys, 'regression');
  if (!regression.size) return summary(['Journeys revert: no step still red has an open `regression` break issue; nothing to try again.']);
  const stopped = await openIssuesFor(gh, repo, GIVE_UP_PREFIX, [...regression]);
  const pulls = (await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? [];
  const live = new Set(
    pulls.filter((p) => String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX) && !p.draft).flatMap((p) => failingSteps(p.body)),
  );
  let baseline = '';
  try {
    baseline = readFileSync(BASELINE_PATH, 'utf8');
  } catch {}
  const steps = rearmSteps({ now, fresh, regression, live, stopped, unbuilt: baselineUnbuilt(baseline) });
  if (!steps.length)
    return summary([
      'Journeys revert: every step still red has a live revert, its give-up issue open, or is listed unbuilt in the baseline; nothing to try again.',
    ]);
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=100`);
  const plan = rearmPlan(json?.workflow_runs, steps);
  const lines = ['### Journeys revert: still red with no live revert', ''];
  if (plan.busy.length) lines.push(`- Still being found: ${plan.busy.join(', ')}.`);
  if (plan.unknown.length) lines.push(`- No find ever named ${plan.unknown.join(', ')}, so there is no first red to start from.`);
  let failed = false;
  for (const { bad, steps: group } of plan.groups) {
    const runs = (await gh('GET', `/repos/${repo}/actions/workflows/${env.WORKFLOW_ID}/runs?branch=main&head_sha=${bad}&per_page=20`)).json
      ?.workflow_runs;
    const redRun = (runs ?? []).find((r) => r.conclusion === 'failure' && ['push', 'workflow_dispatch', 'schedule'].includes(r.event));
    const [goodRun] = redRun ? await earlierRuns(gh, repo, env.WORKFLOW_ID, redRun) : [];
    if (!goodRun) {
      lines.push(`- ${group.join(', ')}: the red run on \`${bad.slice(0, 10)}\` or the run before it can't be read.`);
      continue;
    }
    for (const { ran, steps: own } of lastRan(group, await runReport(gh, repo, goodRun.id, env.GH_TOKEN), goodRun)) {
      const { started, missed } = await startRevert(gh, repo, { good: ran.head_sha, bad, steps: own, redRun: redRun.id, again: true });
      if (started.length) lines.push(`- Started the find again for ${started.join(', ')} on red run ${redRun.id}.`);
      if (missed.length) {
        lines.push(`- The find did not start for ${missed.join(', ')}.`);
        failed = true;
      }
    }
  }
  if (plan.spent.length)
    lines.push(
      ...(await openGiveUps(
        env.GH_TOKEN,
        repo,
        giveUpNotes({ steps: plan.spent, why: `${REVERT_TRIES_MAX} finds ran for them and main is still red with no live revert` }),
      )),
    );
  summary(lines);
  return failed ? 1 : undefined;
}

async function find(env) {
  need(env, 'GITHUB_REPOSITORY', 'GOOD', 'BAD', 'STEPS', 'RED_RUN', 'BASE');
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.GOOD) || !SHA.test(env.BAD)) throw new Error('GOOD and BAD must be full commit shas');
  if (!BASE.test(env.BASE)) throw new Error('BASE is not a branch name');
  if (!/^\d+$/.test(env.RED_RUN)) throw new Error('RED_RUN must be a run id');
  const asked = parseSteps(env.STEPS);
  const gh = client(env.GH_TOKEN);
  const none = (why, lines = [], untraced = false) => {
    summary(['### Journeys revert: nothing reverted', '', why, ...(lines.length ? ['', ...lines.map((l) => `- ${l}`)] : [])]);
    output({
      culprit: '',
      probe: 'false',
      ...(untraced ? { unknown: why.replace(/\s+/g, ' ').slice(0, 300), steps: steps.join(',') } : {}),
    });
  };

  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RED_RUN}`);
  if (run?.name !== JOURNEYS_WORKFLOW) return none(`Run ${env.RED_RUN} is not a ${JOURNEYS_WORKFLOW} run.`);
  if (run.head_sha !== env.BAD)
    return none(`Run ${env.RED_RUN} ran \`${run.head_sha?.slice(0, 10)}\`, not the bad commit \`${env.BAD.slice(0, 10)}\`.`);
  if (run.head_branch !== env.BASE) return none(`Run ${env.RED_RUN} ran on \`${run.head_branch}\`, not \`${env.BASE}\`.`);
  const report = await runReport(gh, repo, env.RED_RUN, env.GH_TOKEN, { partial: run.status !== 'completed' });
  if (!report) return none(`Run ${env.RED_RUN} kept no journey report.`);
  const failed = outrightFailures(report);
  const steps = asked.filter((s) => failed.has(s));
  if (!steps.length) return none(`None of ${asked.join(', ')} failed outright in run ${env.RED_RUN}: a known-good state opens no revert.`);
  const files = [...new Set(steps.map((s) => failed.get(s)).filter(Boolean))].sort();

  git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${env.BASE}:refs/remotes/origin/${env.BASE}`);
  try {
    git('merge-base', '--is-ancestor', env.GOOD, env.BAD);
  } catch {
    return none(`\`${env.GOOD.slice(0, 10)}\` is not an ancestor of \`${env.BAD.slice(0, 10)}\`.`);
  }
  const commits = git('rev-list', '--first-parent', '--reverse', `${env.GOOD}..${env.BAD}`).split('\n').filter(Boolean);
  if (commits.length > MAX_COMMITS) return none(`${commits.length} commits lie between them, more than ${MAX_COMMITS}.`, [], true);

  let reach = null;
  const map = loadMap();
  if (map) {
    const { json: runs } = await gh(
      'GET',
      `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30`,
    );
    const atBad = new Set(
      git('ls-tree', '--name-only', `${env.BAD}:${REAL_APP.slice(0, -1)}`)
        .split('\n')
        .filter((f) => f.endsWith('.pw.mjs')),
    );
    reach = {
      map,
      behind: runsBehind(map, runs?.workflow_runs, repo),
      journeyFiles: atBad,
      subscribes: (p) => {
        try {
          return SUBSCRIBES.test(git('show', `${env.BAD}:${p}`));
        } catch {
          return false;
        }
      },
    };
  }
  const atHead = (p) => {
    try {
      git('cat-file', '-e', `${env.BAD}:${p}`);
      return true;
    } catch {
      return false;
    }
  };
  const result = narrow(commits, (sha) =>
    commitReaches(git('diff-tree', '--no-commit-id', '--name-only', '-r', sha).split('\n').filter(Boolean), files, reach, atHead),
  );
  const head = [
    '### Journeys revert',
    '',
    `Failing outright in [run ${env.RED_RUN}](https://github.com/${repo}/actions/runs/${env.RED_RUN}): ${steps.join(', ')} (${files.join(', ')}).`,
    `Commits between \`${env.GOOD.slice(0, 10)}\` and \`${env.BAD.slice(0, 10)}\`: ${commits.length}.`,
    ...(result.lines?.length ? ['', ...result.lines.map((l) => `- ${l}`)] : []),
    '',
  ];
  if (result.none) return none(result.none, result.lines, true);
  summary([...head, `${result.probe.length} commit(s) can reach them: the probe runs ${files.join(', ')} on them.`]);
  output({
    culprit: '',
    probe: 'true',
    candidates: result.probe.join(' '),
    files: files.join(' '),
    steps: steps.join(','),
    lone: result.probe.length === 1 ? result.probe[0] : '',
  });
}

export function failingText({ kind, steps = [], tests = [], jobs = [] }) {
  if (!CHECK_REVERTS[kind]) return steps.map((s) => `\`${s.replace('#', ' #')}\``).join(', ');
  return [...tests.map((t) => `\`${t}\``), ...jobs.map((j) => `the ${j} job`)].join(', ');
}

export const BREAK_ISSUE_PREFIX = 'Journey broken on main: ';
export const UNKNOWN_LABEL = 'main-unknown-red';

export function journeysOf(steps) {
  return [...new Set(steps.map((s) => s.split('#')[0]))];
}

export function breakIssueNotes({ steps, revertUrl, conflict, reason, redRunUrl }) {
  const named = Boolean(revertUrl || conflict);
  return journeysOf(steps).map((journey) => ({
    title: `${BREAK_ISSUE_PREFIX}${journey}`,
    labels: named ? ['regression'] : [UNKNOWN_LABEL],
    opens: named,
    body:
      conflict && !revertUrl
        ? `The revert on main traced this break ([red run](${redRunUrl})) to ${conflict}, but its \`git revert\` conflicts with main, so no revert was opened and none is resolved by hand: fix it forward. When the steps pass again on main, this issue closes itself.\n\n<!-- steps: ${steps.filter((s) => s.split('#')[0] === journey).join(', ')} -->\n_Posted by tooling/ci/journeys-revert.mjs._`
        : revertUrl
          ? `The revert on main opened ${revertUrl} for this break ([red run](${redRunUrl})). When it merges and the steps pass again on main, this issue closes itself.\n\n<!-- steps: ${steps.filter((s) => s.split('#')[0] === journey).join(', ')} -->\n_Posted by tooling/ci/journeys-revert.mjs._`
          : `The revert on main traced this red ([red run](${redRunUrl})) to no single merge: ${reason}. Nothing was reverted, so a person or a builder finds the cause.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
  }));
}

async function noteBreakIssues(token, repo, notes) {
  if (!token) return ['- No issues token, so no break issue was noted.'];
  const gh = client(token);
  const lines = [];
  for (const note of notes) {
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${note.title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === note.title);
    if (!issue) {
      if (!note.opens) {
        lines.push(`- ${note.title}: no open issue, so none is noted (main trust opens it)`);
        continue;
      }
      const made = await gh('POST', `/repos/${repo}/issues`, { title: note.title, body: note.body, labels: note.labels });
      lines.push(`- ${note.title}: opened #${made.json?.number} (${note.labels.join(', ')})`);
      continue;
    }
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body: note.body });
    if (note.labels.length) await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: note.labels });
    lines.push(`- #${issue.number}: ${note.labels.join(', ') || 'noted'}`);
  }
  return lines;
}

async function settle(env) {
  need(env, 'GITHUB_REPOSITORY', 'STEPS', 'RED_RUN', 'REASON');
  if (!/^\d+$/.test(env.RED_RUN)) throw new Error('RED_RUN must be a run id');
  const repo = env.GITHUB_REPOSITORY;
  const reason = String(env.REASON);
  const steps = parseSteps(env.STEPS);
  const { started, missed: unstarted } = await startSettle(client(env.GH_TOKEN), repo, { steps, redRun: env.RED_RUN });
  const ran = `Started the settle run: ${started.join(', ')} run alone on main's head. Passing, each gets a \`flaky\` issue unless the probe names a merge; failing again, its journey gets a \`regression\` issue.`;
  if (!unstarted.length) return summary(['### Journeys revert: the steps run alone on main', '', reason, '', ran]);
  const notes = breakIssueNotes({
    steps: unstarted,
    reason: `${reason.slice(0, 300)}; and the run of the steps alone on main's head did not start`,
    redRunUrl: `https://github.com/${repo}/actions/runs/${env.RED_RUN}`,
  }).map((n) => ({ ...n, opens: true }));
  summary([
    '### Journeys revert: the steps run alone on main',
    '',
    reason,
    '',
    ...(started.length ? [ran, ''] : []),
    ...(await noteBreakIssues(env.GH_TOKEN, repo, notes)),
  ]);
  return 1;
}

export function revertForRun(pulls, redRun) {
  return (
    (pulls ?? []).find(
      (p) =>
        p?.user?.login === APP_LOGIN &&
        String(p?.head?.ref ?? '').startsWith(BRANCH_PREFIX) &&
        ((p.state === 'open' && !p.draft) || p.merged_at) &&
        new RegExp(`/actions/runs/${redRun}\\b`).test(String(p.body ?? '')),
    ) ?? null
  );
}

export function settledFor(texts, redRun) {
  return (texts ?? []).some((t) => t?.user?.login === 'github-actions[bot]' && parseSettle(t.body)?.red_run === Number(redRun));
}

async function closeSettledFlaky(token, repo, { steps, redRun, revertUrl }) {
  if (!token) return ['- No issues token, so no flaky issue was checked.'];
  const gh = client(token);
  const lines = [];
  for (const step of steps) {
    const title = flakyStepTitle(step);
    const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
    const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
    const issue = (json?.items ?? []).find((i) => i.title === title);
    if (!issue) continue;
    const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
    if (!settledFor([issue, ...(comments ?? [])], redRun)) continue;
    await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, {
      body: `The revert on main has since named the merge that broke this step in the same red and opened ${revertUrl}. The step is broken, not flaky: its journey's break issue tracks it, so this one closes.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    });
    await gh('PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'not_planned' });
    lines.push(`- Closed #${issue.number}: ${title} (a merge was named)`);
  }
  return lines;
}

export function afterRevoke(earlier, problem) {
  if (!problem) return earlier ?? null;
  if (!earlier) return new Error(problem);
  return new Error(`${earlier.message}; and ${problem}`, { cause: earlier });
}

async function open(env) {
  const revoke = { problem: null };
  let failed = null;
  let out;
  try {
    out = await openRevert(env, revoke);
  } catch (e) {
    failed = e;
  }
  const err = afterRevoke(failed, revoke.problem);
  if (err) throw err;
  return out;
}

export function extendRevert(pr, { repo, sha, base, steps, redRun, control }) {
  if (!isAutoRevert(pr, repo) || pr.state !== 'open' || pr.base?.ref !== base || isCiRevert(pr)) return null;
  if (pr.head.ref !== revertBranch(sha) || culpritOf(pr.body) !== sha.slice(0, 10)) return null;
  const known = failingSteps(pr.body);
  const added = steps.filter((s) => !known.includes(s));
  if (!known.length || !added.length) return null;
  const failing = failingText({ steps: [...known, ...added] });
  const proof =
    redRunOf(pr.body) === Number(redRun)
      ? ''
      : `\n- Red run: https://github.com/${repo}/actions/runs/${redRun} also confirmed ${failingText({ steps: added })}${SHA.test(control ?? '') ? ' against `' + control.slice(0, 10) + '`' : ''}`;
  const body = pr.body.replace(/^- Failing: .+$/m, `- Failing: ${failing}${proof}`);
  return { body, steps: added };
}

async function noteConfirmed(env, number, steps, runUrl) {
  const repo = env.GITHUB_REPOSITORY;
  const revertUrl = `https://github.com/${repo}/pull/${number}`;
  const notes = breakIssueNotes({ steps, revertUrl, redRunUrl: runUrl });
  summary(['', ...(await noteBreakIssues(env.ISSUES_TOKEN, repo, notes).catch((e) => [`- Break issue not noted: ${e.message}`]))]);
  summary([
    ...(await closeSettledFlaky(env.ISSUES_TOKEN, repo, { steps, redRun: env.RED_RUN, revertUrl }).catch((e) => [
      `- Flaky issues not checked: ${e.message}`,
    ])),
  ]);
}

async function openRevert(env, revoke) {
  const kind = Object.hasOwn(CHECK_REVERTS, env.KIND) ? env.KIND : 'journeys';
  const check = kind !== 'journeys';
  need(env, 'GITHUB_REPOSITORY', 'CULPRIT', 'BASE', 'RED_RUN', ...(check ? [] : ['STEPS']));
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.CULPRIT)) throw new Error('CULPRIT must be a full commit sha');
  if (!BASE.test(env.BASE) || !/^\d+$/.test(env.RED_RUN)) throw new Error('BASE or RED_RUN is malformed');
  const steps = check ? [] : parseSteps(env.STEPS);
  const tests = check ? parseTests(env.TESTS) : [];
  const jobs = check ? parseJobs(env.JOBS) : [];
  if (check && !tests.length && !jobs.length) throw new Error('a CI revert needs the failing TESTS or JOBS');
  const what = { ci: 'CI', money: 'Customer Money browser checks' }[kind] ?? 'Real-app journeys';
  const sha = env.CULPRIT;
  const branch = revertBranch(sha);
  git('fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${env.BASE}:refs/remotes/origin/${env.BASE}`);
  try {
    git('merge-base', '--is-ancestor', sha, `origin/${env.BASE}`);
  } catch {
    return summary([`Journeys revert: \`${sha.slice(0, 10)}\` is not on \`${env.BASE}\` any more; nothing reverted.`]);
  }
  const subject = git('log', '-1', '--format=%s', sha);
  const parents = git('log', '-1', '--format=%P', sha).split(' ').filter(Boolean).length;
  const files = git('diff-tree', '--no-commit-id', '--name-only', '-r', '-m', '--first-parent', sha).split('\n').filter(Boolean);

  const { mintToken } = await import('./app-token.mjs');
  const dry = process.env.DRY_RUN === '1';
  if (!dry) need(env, 'FACTORY_APP_KEY');
  const token = dry ? env.GH_TOKEN : await mintToken({ pem: env.FACTORY_APP_KEY, repo, spec: REVERT_TOKEN });
  if (token && !dry) console.log(`::add-mask::${token}`);
  const gh = client(token);
  try {
    let pr = null;
    const n = subjectPr(subject);
    if (n) {
      const { json } = await gh('GET', `/repos/${repo}/pulls/${n}`);
      if (json?.merge_commit_sha === sha) pr = json;
    }
    if (!pr) {
      const { json } = await gh('GET', `/repos/${repo}/commits/${sha}/pulls`);
      pr = (json ?? []).find((p) => p.merge_commit_sha === sha) ?? null;
    }
    const comment = async (body) => pr && (await gh('POST', `/repos/${repo}/issues/${pr.number}/comments`, { body }));
    const runUrl = `https://github.com/${repo}/actions/runs/${env.RED_RUN}`;
    const stepText = failingText({ kind, steps, tests, jobs });

    const refused = refuseRevert({ subject, parents, files, pr });
    if (refused) {
      await comment(
        `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. It opened no revert: ${refused}. Fix it forward or revert it by hand.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
      );
      return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: ${refused}.`]);
    }
    const draftMode = env.DRAFT === '1';
    const owner = repo.split('/')[0];
    const state = revertPullState(
      (await gh('GET', `/repos/${repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=100`)).json,
    );
    if (state.ready) {
      const { number } = state.ready;
      const extra =
        !draftMode &&
        !check &&
        extendRevert(state.ready, {
          repo,
          sha,
          base: env.BASE,
          steps,
          redRun: env.RED_RUN,
          control: env.CONTROL,
        });
      if (!extra) return summary([`Journeys revert: #${number} is open on \`${branch}\` already; nothing new.`]);
      const updated = await gh('PATCH', `/repos/${repo}/pulls/${number}`, { body: extra.body });
      if (!dry && (updated.status !== 200 || updated.json?.state !== 'open'))
        throw new Error(`could not extend open revert #${number}: HTTP ${updated.status}`);
      if (!dry) await noteConfirmed(env, number, extra.steps, runUrl);
      return summary([`Journeys revert: #${number} now also covers ${extra.steps.join(', ')}.`]);
    }
    if (state.merged) return summary([`Journeys revert: #${state.merged.number} on \`${branch}\` merged already; nothing new.`]);
    if (state.draft && draftMode) return summary([`Journeys revert: the draft #${state.draft.number} is open already; nothing new.`]);
    if (!state.draft) {
      const conflicts = pr ? conflictCount((await gh('GET', `/repos/${repo}/issues/${pr.number}/comments?per_page=100`)).json, sha) : 0;
      if (state.closed + conflicts >= REVERT_TRIES_MAX) {
        if (draftMode)
          return summary([
            `Journeys revert: no draft for \`${sha.slice(0, 10)}\`: its revert was tried ${state.closed + conflicts} times; the probe decides.`,
          ]);
        const why = `its revert was tried ${state.closed + conflicts} times (${state.closed} closed unmerged, ${conflicts} conflicting with \`${env.BASE}\`)`;
        const lines =
          kind === 'journeys' && !dry
            ? await openGiveUps(
                env.ISSUES_TOKEN,
                repo,
                giveUpNotes({ steps, why, culprit: `${pr ? `#${pr.number}, ` : ''}commit \`${sha.slice(0, 10)}\``, redRunUrl: runUrl }),
              ).catch((e) => [`- Give-up issue not opened: ${e.message}`])
            : [];
        return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: ${why}, the most.`, ...lines]);
      }
    }
    if (kind === 'journeys' && env.GH_TOKEN) {
      const back = await backOnMain(client(env.GH_TOKEN), repo, { steps, culprit: sha, redRun: env.RED_RUN, token: env.GH_TOKEN });
      if (back.close) {
        if (state.draft) await gh('PATCH', `/repos/${repo}/pulls/${state.draft.number}`, { state: 'closed' });
        await comment(
          `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause, but main's newest journeys run ${back.why}. No revert was opened${state.draft ? ` (its draft #${state.draft.number} is closed)` : ''}.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
        );
        return summary([`Journeys revert: no revert of \`${sha.slice(0, 10)}\`: main's newest journeys run ${back.why}.`]);
      }
      summary([`Journeys revert: main's newest finished journeys run leaves the revert needed (${back.why}).`]);
    }

    const body = revertBody({
      repo,
      sha,
      subject,
      prNumber: pr?.number,
      redRun: env.RED_RUN,
      steps,
      base: env.BASE,
      failing: stepText,
      control: SHA.test(env.CONTROL ?? '') ? env.CONTROL : null,
    });
    const title = revertTitle({ prNumber: pr?.number, sha, files, redRun: env.RED_RUN, kind });
    let number;
    let nodeId;
    if (state.draft) {
      number = state.draft.number;
      nodeId = state.draft.node_id;
      await gh('PATCH', `/repos/${repo}/pulls/${number}`, { body });
      if (!dry) {
        const r = await gh('POST', '/graphql', {
          query: 'mutation($id: ID!) { markPullRequestReadyForReview(input: { pullRequestId: $id }) { pullRequest { isDraft } } }',
          variables: { id: nodeId },
        });
        if (r.json?.errors?.length || r.json?.data?.markPullRequestReadyForReview?.pullRequest?.isDraft !== false)
          throw new Error(
            `could not mark the draft #${number} ready: ${String(r.json?.errors?.[0]?.message ?? `HTTP ${r.status}`).slice(0, 200)}`,
          );
      }
    } else {
      const exists = await gh('GET', `/repos/${repo}/branches/${encodeURIComponent(branch)}`);
      const lease = exists.status === 200 ? String(exists.json?.commit?.sha ?? '') : '';
      if (exists.status === 200 && !SHA.test(lease)) throw new Error(`\`${branch}\` exists, but its head can't be read`);
      git('checkout', '--quiet', '-B', branch, `origin/${env.BASE}`);
      try {
        execFileSync(
          'git',
          [
            '-c',
            'user.name=intafaced-mac-agents[bot]',
            '-c',
            'user.email=intafaced-mac-agents[bot]@users.noreply.github.com',
            'revert',
            '--no-edit',
            sha,
          ],
          { stdio: 'pipe' },
        );
      } catch {
        execFileSync('git', ['revert', '--abort'], { stdio: 'ignore' });
        await comment(
          `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. Its revert doesn't apply cleanly on \`${env.BASE}\`, so no revert was opened, and none is resolved by hand: fix it forward. Each broken journey's issue is marked \`regression\`.\n\n${conflictMark(sha)}\n_Posted by tooling/ci/journeys-revert.mjs._`,
        );
        if (kind === 'journeys' && !dry) {
          const conflict = pr ? `#${pr.number} (\`${sha.slice(0, 10)}\`)` : `\`${sha.slice(0, 10)}\``;
          const notes = breakIssueNotes({ steps, conflict, redRunUrl: runUrl });
          summary(['', ...(await noteBreakIssues(env.ISSUES_TOKEN, repo, notes).catch((e) => [`- Break issue not noted: ${e.message}`]))]);
        }
        return summary([`Journeys revert: \`git revert ${sha.slice(0, 10)}\` doesn't apply cleanly; commented instead.`]);
      }
      if (dry) {
        console.log(`DRY_RUN push ${branch}${lease ? ` (over ${lease.slice(0, 10)})` : ''}: ${git('log', '-1', '--format=%h %s')}`);
      } else {
        execFileSync(
          'git',
          [
            'push',
            '--quiet',
            ...(lease ? [`--force-with-lease=refs/heads/${branch}:${lease}`] : []),
            `https://github.com/${repo}.git`,
            `HEAD:refs/heads/${branch}`,
          ],
          {
            stdio: ['ignore', 'ignore', 'pipe'],
            env: {
              ...process.env,
              GIT_CONFIG_COUNT: '1',
              GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
              GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`,
            },
          },
        );
      }
      const made = await gh('POST', `/repos/${repo}/pulls`, { title, head: branch, base: env.BASE, body, draft: draftMode });
      if (!dry && made.status !== 201) throw new Error(`could not open the revert pull request: HTTP ${made.status}`);
      number = made.json?.number;
      nodeId = made.json?.node_id;
    }
    if (draftMode) {
      if (number) output({ opened: String(number) });
      await comment(
        `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and this pull request's commit \`${sha.slice(0, 10)}\` is the one merge that can reach it. Its revert #${number ?? '(dry run)'} is open as a draft, so its checks run now. It becomes ready and merges by itself only once the probe proves this commit broke it and the last passing commit passes again; otherwise it is closed.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
      );
      return summary([
        `### Journeys revert`,
        '',
        `Opened the draft #${number ?? '(dry run)'}: ${title}`,
        'Not armed: the probe and the control decide.',
      ]);
    }
    let armed = 'not armed (dry run)';
    if (!dry) {
      const q = await gh('POST', '/graphql', {
        query: 'mutation($id: ID!) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: SQUASH }) { clientMutationId } }',
        variables: { id: nodeId },
      });
      armed = q.json?.errors?.length ? `not armed: ${String(q.json.errors[0].message).slice(0, 200)}` : 'armed (squash)';
    }
    await comment(
      `The ${what} [run ${env.RED_RUN}](${runUrl}) on \`${env.BASE}\` failed ${stepText}, and the revert on main found this pull request's commit \`${sha.slice(0, 10)}\` as the cause. Its revert is #${number ?? '(dry run)'}, with auto-merge ${armed.startsWith('armed') ? 'on' : 'off'}. Let it merge; to keep this change, open it again in a new pull request with its fix.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    );
    summary([
      `### Journeys revert`,
      '',
      `${state.draft ? 'Made ready' : 'Opened'} #${number ?? '(dry run)'}: ${title}`,
      `Auto-merge: ${armed}.`,
      `Culprit: ${pr ? `#${pr.number}` : 'no pull request'} \`${sha.slice(0, 10)}\` ${subject}`,
    ]);
    if (kind === 'journeys' && number && !dry) await noteConfirmed(env, number, steps, runUrl);
  } finally {
    if (token && !dry) {
      // External: Revoke, then prove it: GitHub must refuse the token afterwards (401). A revoke takes a moment to reach every
      // GitHub front end (run 42748252246: revoke 204, then 200 at once), so the refusal is asked for a few times.
      const end = await githubFetch('/installation/token', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
      const after =
        end.status === 204
          ? await refusedAfterRevoke(
              async () => (await githubFetch(`/repos/${repo}`, { headers: { authorization: `Bearer ${token}` } })).status,
            )
          : { refused: false, status: 'not asked', tries: 0 };
      if (end.status !== 204 || !after.refused)
        revoke.problem = `the revert token may still be live (revoke ${end.status}, then ${after.status} after ${after.tries} tries)`;
      else console.log(`the revert token is revoked: GitHub now refuses it (401, after ${after.tries} tries)`);
    }
  }
}

export const isAutoRevert = (pr, repo) =>
  AUTO_REVERT_BRANCH.test(String(pr?.head?.ref ?? '')) &&
  pr?.user?.login === AUTO_REVERT_AUTHOR &&
  pr?.user?.type === 'Bot' &&
  pr?.head?.repo?.full_name === repo &&
  !pr?.draft;

export const REBASE_QUERY =
  'mutation($id: ID!, $oid: GitObjectID!) { updatePullRequestBranch(input: { pullRequestId: $id, expectedHeadOid: $oid, updateMethod: REBASE }) { pullRequest { headRefOid } } }';

export const REFRESH_MAX = 4;
export const REFRESH_WORKFLOWS = [
  { file: 'ci.yml', event: 'pull_request' },
  { file: 'ci-review.yml', event: 'pull_request_target' },
];

export function refreshWhy(pr, { repo, runs, mainAt, rebased, commits = 1 }) {
  if (!isAutoRevert(pr, repo)) return { refresh: false, why: "not main-bisect's revert" };
  if (commits > 1)
    return rebased >= REFRESH_MAX
      ? { refresh: false, why: `rebased ${rebased} times already, the most` }
      : { refresh: true, why: `it holds ${commits} commits, not its one revert` };
  const newest = REFRESH_WORKFLOWS.map(
    ({ file, event }) =>
      (runs[file] ?? []).filter((r) => r.event === event && r.conclusion !== 'skipped').sort((a, b) => b.run_number - a.run_number)[0],
  ).filter(Boolean);
  if (newest.some((r) => r.status !== 'completed')) return { refresh: false, why: 'a check is still going' };
  const red = newest.filter((r) => r.conclusion === 'failure');
  if (!red.length) return { refresh: false, why: 'no check red' };
  if (!red.some((r) => Date.parse(r.run_started_at ?? r.created_at) < mainAt))
    return { refresh: false, why: "its checks ran after main's head" };
  if (rebased >= REFRESH_MAX) return { refresh: false, why: `rebased ${rebased} times already, the most` };
  return { refresh: true, why: `${red.map((r) => r.name ?? r.id).join(', ')} red before main's head` };
}

async function refresh(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN');
  const repo = env.GITHUB_REPOSITORY;
  const read = client(env.GH_TOKEN);
  const lines = ['### Refresh of open automatic reverts', ''];
  const pulls = (await read('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? [];
  const mainAt = Date.parse((await read('GET', `/repos/${repo}/commits/main`)).json?.commit?.committer?.date ?? '');
  const picked = [];
  for (const pr of pulls) {
    if (!AUTO_REVERT_BRANCH.test(String(pr?.head?.ref ?? ''))) continue;
    const runs = {};
    for (const w of REFRESH_WORKFLOWS)
      runs[w.file] =
        (await read('GET', `/repos/${repo}/actions/workflows/${w.file}/runs?head_sha=${pr.head.sha}&per_page=100`)).json?.workflow_runs ??
        [];
    const events = (await read('GET', `/repos/${repo}/issues/${pr.number}/timeline?per_page=100`)).json ?? [];
    const rebased = events.filter((e) => e.event === 'head_ref_force_pushed').length;
    const commits = ((await read('GET', `/repos/${repo}/pulls/${pr.number}/commits?per_page=2`)).json ?? []).length || 1;
    const d = refreshWhy(pr, { repo, runs, mainAt, rebased, commits });
    lines.push(`- #${pr.number}: ${d.refresh ? 'rebase' : 'left'} (${d.why})`);
    if (d.refresh) picked.push(pr);
  }
  if (picked.length) {
    if (process.env.DRY_RUN !== '1') need(env, 'FACTORY_APP_KEY');
    const { mintToken } = await import('./app-token.mjs');
    const dry = process.env.DRY_RUN === '1';
    const token = dry ? env.GH_TOKEN : await mintToken({ pem: env.FACTORY_APP_KEY, repo, spec: REVERT_TOKEN });
    if (token && !dry) console.log(`::add-mask::${token}`);
    const gh = client(token);
    try {
      for (const pr of picked) {
        const r = await gh('POST', '/graphql', {
          query: REBASE_QUERY,
          variables: { id: pr.node_id, oid: pr.head.sha },
        });
        const head = r.json?.data?.updatePullRequestBranch?.pullRequest?.headRefOid;
        lines.push(
          head
            ? `- #${pr.number}: rebased onto main, head ${head.slice(0, 10)}; its checks run again`
            : `- #${pr.number}: not rebased (${String(r.json?.errors?.[0]?.message ?? `HTTP ${r.status}`).slice(0, 200)}); a conflict is left for a fix forward, never resolved by hand`,
        );
      }
    } finally {
      if (token && !dry) {
        const end = await githubFetch('/installation/token', { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
        lines.push(`- the App token: revoke ${end.status}`);
      }
    }
  }
  summary(lines);
}

const redRuns = (body) => [
  ...new Set(
    [
      ...String(body ?? '')
        .replace(/\r/g, '')
        .matchAll(/^- Red run: \S*\/actions\/runs\/(\d+)\b/gm),
    ].map((m) => Number(m[1])),
  ),
];

export const redRunOf = (body) => redRuns(body)[0] || null;

export async function pastEveryRed(body, containsRun) {
  const ids = redRuns(body);
  for (const id of ids) if (!id || !(await containsRun(id))) return false;
  return ids.length > 0;
}

export function spentWhy(pr, { repo, states, holdsCulprit, pastRed, ci, money }) {
  if (!isAutoRevert(pr, repo)) return { close: false, why: "not main-bisect's revert" };
  const kind = checkRevertKind(pr);
  if (kind === 'money') return ciBack(money, { holdsCulprit, pastRed, what: 'Customer Money browser checks' });
  if (kind) return ciBack(ci, { holdsCulprit, pastRed });
  return stepsBack(failingSteps(pr.body), { states, holdsCulprit, pastRed });
}

export const isCiRevert = (pr) => checkRevertKind(pr) !== null;

export function checkRevertKind(pr) {
  const m = /^(?:ci: r|R)evert (?:#\d+|`[0-9a-f]+`), which turned (.+) red \(run \d+\)$/.exec(String(pr?.title ?? ''));
  return Object.entries(CHECK_REVERTS).find(([, c]) => c.what === m?.[1])?.[0] ?? null;
}

export function ciBack(ci, { holdsCulprit, pastRed, what = 'CI' }) {
  if (!ci) return { close: false, why: `main's ${what} run couldn't be read` };
  if (ci.conclusion !== 'success' || ci.attempt !== 1)
    return {
      close: false,
      why: `main's newest ${what} run ${ci.id} is not green on its first attempt (${ci.conclusion}, attempt ${ci.attempt})`,
    };
  if (holdsCulprit !== true) return { close: false, why: "this run's head does not hold the culprit, or the compare couldn't say" };
  if (pastRed !== true) return { close: false, why: "this run's head is not at or after the red run's, or the compare couldn't say" };
  return { close: true, why: `main's ${what} run ${ci.id} passed on its first attempt with the culprit still in` };
}

export function stepsBack(steps, { states, holdsCulprit, pastRed }) {
  if (!steps.length) return { close: false, why: 'its body names no failing step' };
  const open = steps.filter((s) => states.get(s) !== 'passed');
  if (open.length) return { close: false, why: `${open.join(', ')} did not pass outright in this run` };
  if (holdsCulprit !== true) return { close: false, why: "this run's head does not hold the culprit, or the compare couldn't say" };
  if (pastRed !== true) return { close: false, why: "this run's head is not at or after the red run's, or the compare couldn't say" };
  return { close: true, why: `${steps.join(', ')} passed outright on main with the culprit still in` };
}

async function spent(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN', 'RUN_ID');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const lines = ['### Open automatic reverts main no longer needs', ''];
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (run?.head_branch !== 'main' || !SHA.test(String(run?.head_sha ?? '')))
    return summary([...lines, `- run ${env.RUN_ID} is not on main: nothing to do`]);
  const pulls = ((await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100`)).json ?? []).filter((pr) => isAutoRevert(pr, repo));
  if (!pulls.length) return summary([...lines, '- none open']);
  const report = pulls.some((pr) => !isCiRevert(pr)) ? await runReport(gh, repo, run.id, env.GH_TOKEN) : null;
  const states = report ? outrightStates(report) : new Map();
  const newestOf = async (kind) => {
    if (!pulls.some((pr) => checkRevertKind(pr) === kind)) return null;
    const runs =
      (await gh('GET', `/repos/${repo}/actions/workflows/${CHECK_REVERTS[kind].workflow}/runs?branch=main&status=completed&per_page=20`))
        .json?.workflow_runs ?? [];
    const r = runs.find((x) => !['cancelled', 'skipped'].includes(x.conclusion));
    return r && SHA.test(String(r.head_sha ?? ''))
      ? { id: r.id, conclusion: r.conclusion, attempt: r.run_attempt, head: r.head_sha }
      : null;
  };
  const ci = await newestOf('ci');
  const money = await newestOf('money');
  const holds = async (base, head) =>
    ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${head}`)).json?.status);
  let failed = false;
  for (const pr of pulls) {
    const kindOf = checkRevertKind(pr);
    const ciKind = kindOf !== null;
    const checkRun = kindOf === 'money' ? money : ci;
    if (!ciKind && !report) {
      lines.push(`- #${pr.number}: left (run ${run.id} kept no journey report)`);
      continue;
    }
    const head = ciKind ? checkRun?.head : run.head_sha;
    const culprit = culpritOf(pr.body) ?? AUTO_REVERT_BRANCH.exec(pr.head.ref)?.[1];
    const d = spentWhy(pr, {
      repo,
      states,
      ci,
      money,
      holdsCulprit: culprit && head ? await holds(culprit, head) : false,
      pastRed:
        head &&
        (await pastEveryRed(pr.body, async (red) => {
          const redHead = (await gh('GET', `/repos/${repo}/actions/runs/${red}`)).json?.head_sha;
          return SHA.test(String(redHead ?? '')) && holds(redHead, head);
        })),
    });
    if (!d.close) {
      lines.push(`- #${pr.number}: left (${d.why})`);
      continue;
    }
    const latest = await gh('GET', `/repos/${repo}/pulls/${pr.number}`);
    if (latest.json?.state !== 'open' || latest.json.body !== pr.body || latest.json.head?.sha !== pr.head.sha) {
      lines.push(`- #${pr.number}: left (could not confirm the same open revert)`);
      continue;
    }
    const runUrl = `https://github.com/${repo}/actions/runs/${ciKind ? checkRun.id : run.id}`;
    const said = await gh('POST', `/repos/${repo}/issues/${pr.number}/comments`, {
      body: ciKind
        ? `Main's [${kindOf === 'money' ? 'Customer Money browser checks' : 'CI'} run](${runUrl}) on \`${checkRun.head.slice(0, 10)}\` passed on its first attempt with commit \`${String(culprit).slice(0, 10)}\` still in, so this revert would undo a change that is not the cause. It closes; the change stays on main, and a later break opens its own revert.\n\n_Posted by tooling/ci/journeys-revert.mjs spent._`
        : `Main's [journeys run ${run.run_number ?? run.id}](${runUrl}) on \`${run.head_sha.slice(0, 10)}\` passed ${failingSteps(pr.body)
            .map((k) => `\`${k.replace('#', ' #')}\``)
            .join(
              ', ',
            )} outright with commit \`${String(culprit).slice(0, 10)}\` still in, so this revert would undo a change that is not the cause. It closes; the change stays on main, and a later break opens its own revert.\n\n_Posted by tooling/ci/journeys-revert.mjs spent._`,
    });
    const closed = await gh('PATCH', `/repos/${repo}/pulls/${pr.number}`, { state: 'closed' });
    const ok = [0, 200].includes(closed.status);
    if (!ok || ![0, 201].includes(said.status)) failed = true;
    lines.push(`- #${pr.number}: ${ok ? 'closed' : `close refused (HTTP ${closed.status})`} (${d.why})`);
  }
  summary(lines);
  if (failed) return 1;
}

export const REVOKE_PROBES = [0, 1000, 2000, 3000, 5000, 8000];
export async function refusedAfterRevoke(probe, { waits = REVOKE_PROBES, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  let status;
  for (let i = 0; i < waits.length; i++) {
    if (waits[i]) await sleep(waits[i]);
    status = await probe();
    if (status === 401) return { refused: true, status, tries: i + 1 };
  }
  return { refused: false, status, tries: waits.length };
}

export const EARLY_POLL_MS = 30_000;
export const EARLY_MAX_MS = 100 * 60_000;

export function endedShards(jobs, seen) {
  return (jobs ?? [])
    .map((j) => ({ shard: shardOf(j.name), status: j.status, conclusion: j.conclusion }))
    .filter((j) => j.shard && j.status === 'completed' && !seen.has(j.shard));
}

async function early(env, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = () => Date.now() } = {}) {
  need(env, 'GITHUB_REPOSITORY', 'WORKFLOW_ID', 'RUN_ID', 'HEAD_SHA');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: run } = await gh('GET', `/repos/${repo}/actions/runs/${env.RUN_ID}`);
  if (run?.head_branch !== 'main') return summary([`Journeys revert, early: run ${env.RUN_ID} is not on main; nothing to do.`]);
  const [prevRun] = await earlierRuns(gh, repo, env.WORKFLOW_ID, run);
  if (!prevRun || prevRun.head_sha === env.HEAD_SHA)
    return summary(['Journeys revert, early: no earlier finished run on another commit to compare with; the run-end start decides.']);
  const prev = await runReport(gh, repo, prevRun.id, env.GH_TOKEN);
  if (!prev) return summary([`Journeys revert, early: run ${prevRun.id} kept no report; the run-end start decides.`]);
  const changed = await changedBetween(gh, repo, prevRun.head_sha, env.HEAD_SHA);
  const leftOut = await runLeftOut(gh, repo, prevRun.id, env.GH_TOKEN);
  const unproven = await passesAheadOfStricter(gh, repo, prevRun.head_sha);
  const night = nightSteps(prev);
  const seen = new Set();
  const lines = ['### Journeys revert, as each shard ends', ''];
  const start = now();
  for (;;) {
    const jobs =
      (await runJobs(`/repos/${repo}/actions/runs/${env.RUN_ID}/jobs?filter=latest`, async (p) => (await gh('GET', p)).json)) ?? [];
    for (const { shard } of endedShards(jobs, seen)) {
      seen.add(shard);
      const report = await runReport(gh, repo, env.RUN_ID, env.GH_TOKEN, { shards: [shard] });
      if (!report) {
        lines.push(`- shard ${shard}: no report kept`);
        continue;
      }
      const steps = revertSteps(prev, report, changed, leftOut, unproven).filter((s) => !night.has(s));
      if (!steps.length) continue;
      const { started, missed } = await startRevert(gh, repo, { good: prevRun.head_sha, bad: env.HEAD_SHA, steps, redRun: env.RUN_ID });
      const said = [
        started.length ? `main-bisect.yml started for ${started.join(', ')}` : '',
        missed.length ? `dispatch failed for ${missed.join(', ')}, left to the run-end start` : '',
      ].filter(Boolean);
      lines.push(
        `- shard ${shard}: ${steps.join(', ')} passed (or came new) on \`${prevRun.head_sha.slice(0, 10)}\` and failed outright here: ${said.length ? said.join('; ') : 'already started'}`,
      );
    }
    const shards = jobs.filter((j) => shardOf(j.name));
    if (shards.length && shards.every((j) => j.status === 'completed')) break;
    if (now() - start > EARLY_MAX_MS) {
      lines.push('- stopped waiting after 100 minutes; the run-end start decides the rest');
      break;
    }
    await sleep(EARLY_POLL_MS);
  }
  summary([...lines, '', `Read ${seen.size} shard(s).`]);
}

export function revertMergePull(subject) {
  const m = /^(?:ci: r|R)evert #\d+, which turned the Real-app journeys red \(run \d+\) \(#(\d+)\)$/.exec(
    String(subject ?? '').split('\n')[0],
  );
  return m ? Number(m[1]) : null;
}

export function failingSteps(body) {
  const line = /^- Failing: (.+)$/m.exec(String(body ?? '').replace(/\r/g, ''))?.[1] ?? '';
  return [...line.matchAll(/`(J-[a-z0-9-]+-\d+) #(\d+)`/g)].map((m) => `${m[1]}#${Number(m[2])}`);
}

export function journeyFilesOf(steps, files) {
  const journeys = journeysOf(steps);
  return [...files]
    .filter((f) =>
      journeys.some((j) => f === `${j}.pw.mjs` || (f.startsWith(`${j}-`) && /^[a-z]/.test(f.slice(j.length + 1)) && f.endsWith('.pw.mjs'))),
    )
    .sort();
}

const APP_LOGIN = 'intafaced-mac-agents[bot]';

export function culpritOf(body) {
  return /^- Culprit: .*?commit `([0-9a-f]{7,40})`/m.exec(String(body ?? '').replace(/\r/g, ''))?.[1] ?? null;
}

export function breakTitle(title) {
  const m = /^Main bisect ([0-9a-f]{40}) (\S+)( settle)?$/.exec(String(title ?? ''));
  return m ? { bad: m[1], steps: m[2].split(',').filter((x) => STEP.test(x)) } : null;
}

export function repairSteps(titles, failed) {
  const out = new Set();
  for (const t of titles ?? []) for (const step of breakTitle(t)?.steps ?? []) if (failed.has(step)) out.add(step);
  return [...out].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
}

export function newestMainRun(runs) {
  return (
    (runs ?? [])
      .filter(
        (r) =>
          r.head_branch === 'main' &&
          ['push', 'workflow_dispatch', 'schedule'].includes(r.event) &&
          ['success', 'failure', 'timed_out'].includes(r.conclusion),
      )
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0] ?? null
  );
}

export async function confirmRepair(gh, repo, env, { readReport = runReport } = {}) {
  const { json } = await gh('GET', `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30`);
  const red = newestMainRun(json?.workflow_runs);
  if (!red) return summary(["Journeys repair: main's newest finished journeys run could not be read; nothing to do."]);
  if (red.conclusion === 'success')
    return summary([`Journeys repair: main's newest finished journeys run ${red.id} is green; nothing to do.`]);
  if (red.head_sha === env.HEAD_SHA) return summary([`Journeys repair: run ${red.id} is red on this very commit; nothing new to run.`]);
  const ahead = (await gh('GET', `/repos/${repo}/compare/${red.head_sha}...${env.HEAD_SHA}`)).json?.status;
  if (ahead !== 'ahead')
    return summary([
      `Journeys repair: \`${env.HEAD_SHA.slice(0, 10)}\` is not after red run ${red.id}'s \`${red.head_sha.slice(0, 10)}\` (${ahead ?? 'unknown'}); nothing to do.`,
    ]);
  const report = await readReport(gh, repo, red.id, env.GH_TOKEN);
  if (!report) return summary([`Journeys repair: red run ${red.id} kept no journey report; nothing to run.`]);
  const { json: bisects } = await gh('GET', `/repos/${repo}/actions/workflows/main-bisect.yml/runs?per_page=100`);
  const steps = repairSteps(
    (bisects?.workflow_runs ?? []).map((r) => r.display_title ?? r.name),
    outrightFailures(report),
  );
  if (!steps.length)
    return summary([
      `Journeys repair: no step a revert or settle was started for still fails outright in red run ${red.id}; nothing to run.`,
    ]);
  const { started, missed } = await startRevert(gh, repo, { good: env.HEAD_SHA, bad: env.HEAD_SHA, steps, redRun: red.id, confirm: true });
  summary([
    '### Journeys repair: the broken steps first',
    '',
    `Main's journeys run ${red.id} is red on \`${red.head_sha.slice(0, 10)}\`; \`${env.HEAD_SHA.slice(0, 10)}\` landed after it.`,
    started.length ? `main-bisect.yml runs ${started.join(', ')} alone on it.` : '',
    missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
    "Main's full run still runs; a red there on these steps reopens the break.",
  ]);
  if (missed.length) return 1;
}

async function confirm(env) {
  need(env, 'GITHUB_REPOSITORY', 'HEAD_SHA', 'SUBJECT');
  const repo = env.GITHUB_REPOSITORY;
  if (!SHA.test(env.HEAD_SHA)) throw new Error('HEAD_SHA must be a full commit sha');
  const gh = client(env.GH_TOKEN);
  const n = revertMergePull(env.SUBJECT);
  if (!n) return confirmRepair(gh, repo, env);
  const { json: pr } = await gh('GET', `/repos/${repo}/pulls/${n}`);
  if (pr?.user?.login !== APP_LOGIN || !String(pr?.head?.ref ?? '').startsWith(BRANCH_PREFIX) || pr?.merge_commit_sha !== env.HEAD_SHA)
    return confirmRepair(gh, repo, env);
  const steps = parseSteps(failingSteps(pr.body).join(','));
  const redRun = /actions\/runs\/(\d+)/.exec(String(pr.body ?? ''))?.[1];
  if (!steps.length || !redRun) return summary([`Journeys revert, confirm: #${n} names no failing step or red run; nothing to do.`]);
  const { started, missed } = await startRevert(gh, repo, {
    good: env.HEAD_SHA,
    bad: env.HEAD_SHA,
    steps,
    redRun,
    confirm: true,
    revertPr: n,
  });
  summary([
    `### Journeys revert, confirm`,
    '',
    [
      started.length ? `#${n} merged as \`${env.HEAD_SHA.slice(0, 10)}\`: main-bisect.yml runs ${started.join(', ')} alone on it.` : '',
      missed.length ? `Dispatch failed for ${missed.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  ]);
  if (missed.length || !started.length) return 1;
}

export function splitByResult({ steps, back, failing = '' }) {
  if (back === null) return { pass: [], fail: [], unfinished: [...steps] };
  if (back === true) return { pass: [...steps], fail: [], unfinished: [] };
  const named = new Set(parseSteps(failing));
  const fail = steps.filter((s) => named.has(s));
  if (!fail.length) return { pass: [], fail: [...steps], unfinished: [] };
  return { pass: steps.filter((s) => !named.has(s)), fail, unfinished: [] };
}

export function confirmNotes({ steps, back, failing, sha, runUrl }) {
  const { pass, fail, unfinished } = splitByResult({ steps, back, failing });
  return [
    [pass, true],
    [fail, false],
    [unfinished, null],
  ].flatMap(([list, b]) => (list.length ? backNotes({ steps: list, back: b, sha, runUrl }) : []));
}

export function backNotes({ steps, back, sha, runUrl }) {
  const at = `main's head \`${sha.slice(0, 10)}\``;
  const link = `([confirm run](${runUrl}))`;
  return journeysOf(steps).map((journey) => {
    const list = steps
      .filter((x) => x.split('#')[0] === journey)
      .map((x) => `\`${x.replace('#', ' #')}\``)
      .join(', ');
    const said =
      back === true
        ? `${list} pass again on ${at}, run alone after the repair landed ${link}: the break is back. Main's full run still has to pass them, a red there reopens the break, and this issue closes when it does.`
        : back === false
          ? `A repair landed, but ${list} still fail on ${at}, run alone ${link}. The break is not back.`
          : `A repair landed, but the run of ${list} alone on ${at} did not finish ${link}, so it says nothing; main's full run decides.`;
    return {
      title: `${BREAK_ISSUE_PREFIX}${journey}`,
      labels: [],
      opens: false,
      body: `${said}\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
    };
  });
}

export const SETTLE_MARK = 'journeys-settle v1';
export const flakyStepTitle = (step) => `Flaky step on main: ${step.replace('#', ' #')}`;

export function settleNotes({ steps, back, sha, runUrl, redRunUrl, at, money = {} }) {
  const record = (list) =>
    `<!-- ${SETTLE_MARK} ${JSON.stringify({ v: 1, steps: list, red_run: Number(/runs\/(\d+)/.exec(redRunUrl)?.[1]) || null, sha, run: runUrl, result: back === true ? 'pass' : back === false ? 'fail' : 'unfinished', at })} -->`;
  const head = `main's head \`${sha.slice(0, 10)}\``;
  const tail = '_Posted by tooling/ci/journeys-revert.mjs._';
  if (back === true)
    return steps.map((step) => {
      const isMoney = money[step] ?? true;
      return {
        title: flakyStepTitle(step),
        labels: ['flaky'],
        opens: true,
        body: `\`${step.replace('#', ' #')}\` failed on main ([red run](${redRunUrl})), traced to no single merge, and passed run alone on ${head} ([settle run](${runUrl})). It is flaky, not broken: main counts it green, and it never counts as proven from the red run.${isMoney ? ` ${MONEY_FLAKY_CAUSE_NOTE}` : ''} Fix the race in the test or the code it checks, never by weakening the test.\n\n<!-- flaky: ${step} -->\n${isMoney ? `<!-- money-flaky: ${step} -->\n` : ''}${record([step])}\n${tail}`,
      };
    });
  return journeysOf(steps).map((journey) => {
    const list = steps.filter((s) => s.split('#')[0] === journey);
    const named = list.map((s) => `\`${s.replace('#', ' #')}\``).join(', ');
    return {
      title: `${BREAK_ISSUE_PREFIX}${journey}`,
      labels: back === false ? ['regression'] : [UNKNOWN_LABEL],
      opens: true,
      body: `${
        back === false
          ? `${named} failed on main ([red run](${redRunUrl})), traced to no single merge, and fail again run alone on ${head} ([settle run](${runUrl})): broken on main. This issue closes itself when main's full run passes them.`
          : `${named} failed on main ([red run](${redRunUrl})), traced to no single merge, and the run of them alone on ${head} did not finish ([settle run](${runUrl})), so nothing settled it.`
      }\n\n<!-- steps: ${list.join(', ')} -->\n${record(list)}\n${tail}`,
    };
  });
}

export function parseSettle(body) {
  const m = new RegExp(`<!-- ${SETTLE_MARK} (\\{.*?\\}) -->`).exec(String(body ?? ''));
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
}

export const RECORD_MARK = 'journeys-recovery v1';
export function recoveryRecord({ revertPr, revertBody: body, steps, repair, confirmRun, back, at }) {
  const text = String(body ?? '');
  const blamed = /^- Culprit: (?:#(\d+)|no pull request found), commit `([0-9a-f]{7,40})`/m.exec(text);
  const control = /^- Control: `([0-9a-f]{7,40})`/m.exec(text);
  return {
    v: 1,
    revert_pr: revertPr,
    steps,
    red_run: Number(/actions\/runs\/(\d+)/.exec(text)?.[1]) || null,
    blamed: blamed ? { pr: blamed[1] ? Number(blamed[1]) : null, sha: blamed[2] } : null,
    control: control ? { sha: control[1], passed: true } : null,
    repair,
    confirm: { run: confirmRun, result: back === true ? 'pass' : back === false ? 'fail' : 'unfinished', at },
  };
}
export const recoveryComment = (record) =>
  `<!-- ${RECORD_MARK} ${JSON.stringify(record)} -->\nRecovery: ${record.steps.map((x) => `\`${x.replace('#', ' #')}\``).join(', ')} ${record.confirm.result === 'pass' ? 'pass' : record.confirm.result === 'fail' ? 'still fail' : 'were not shown either way'} alone on \`${String(record.repair).slice(0, 10)}\` ([confirm run](${record.confirm.run})). Main's full run decides the break issue.\n\n_Posted by tooling/ci/journeys-revert.mjs._`;
export function parseRecord(body) {
  const m = new RegExp(`<!-- ${RECORD_MARK} (\\{.*?\\}) -->`).exec(String(body ?? ''));
  try {
    return m ? JSON.parse(m[1]) : null;
  } catch {
    return null;
  }
}

function guardOrAllMoney() {
  try {
    return moneyGuardAt('.');
  } catch (e) {
    console.error(`the money guard could not be read (${e.message}): every step counts as money`);
    return {};
  }
}

async function back(env) {
  need(env, 'GITHUB_REPOSITORY', 'STEPS', 'BAD', 'RUN_URL');
  if (!SHA.test(env.BAD)) throw new Error('BAD must be a full commit sha');
  const back = env.BACK === 'true' ? true : env.BACK === 'false' ? false : null;
  if (env.SETTLE === 'true') {
    if (!/^\d+$/.test(env.RED_RUN ?? '')) throw new Error('RED_RUN must be a run id');
    const { pass, fail, unfinished } = splitByResult({ steps: parseSteps(env.STEPS), back, failing: env.FAILING });
    const lines = [];
    let flaky = pass;
    if (pass.length) {
      const { json: pulls } = await client(env.GH_TOKEN)(
        'GET',
        `/repos/${env.GITHUB_REPOSITORY}/pulls?state=all&sort=created&direction=desc&per_page=50`,
      );
      const revert = revertForRun(pulls, env.RED_RUN);
      if (revert) {
        flaky = [];
        lines.push(
          `${pass.join(', ')} passed alone on \`${env.BAD.slice(0, 10)}\`, and the revert on main opened #${revert.number} for this red, so no \`flaky\` issue opens: the revert and its break issue decide.`,
        );
      }
    }
    const base = {
      sha: env.BAD,
      runUrl: env.RUN_URL,
      redRunUrl: `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.RED_RUN}`,
      at: new Date().toISOString(),
    };
    const money = flaky.length ? guardOrAllMoney() : {};
    const notes = [
      [flaky, true],
      [fail, false],
      [unfinished, null],
    ].flatMap(([list, b]) => (list.length ? settleNotes({ ...base, steps: list, back: b, money }) : []));
    summary([
      `### Journeys settle: ${[
        pass.length && (flaky.length ? `flaky, main counts green: ${flaky.join(', ')}` : 'passed alone, but a merge was named'),
        fail.length && `broken on main: ${fail.join(', ')}`,
        unfinished.length && 'did not finish',
      ]
        .filter(Boolean)
        .join('; ')}`,
      '',
      ...lines,
      ...(notes.length ? await noteBreakIssues(env.GH_TOKEN, env.GITHUB_REPOSITORY, notes) : []),
    ]);
    return;
  }
  const notes = confirmNotes({ steps: parseSteps(env.STEPS), back, failing: env.FAILING, sha: env.BAD, runUrl: env.RUN_URL });
  const record = [];
  if (/^\d+$/.test(env.REVERT_PR ?? '')) {
    const gh = client(env.GH_TOKEN);
    const { json: pr } = await gh('GET', `/repos/${env.GITHUB_REPOSITORY}/pulls/${env.REVERT_PR}`);
    const rec = recoveryRecord({
      revertPr: Number(env.REVERT_PR),
      revertBody: pr?.body,
      steps: parseSteps(env.STEPS),
      repair: env.BAD,
      confirmRun: env.RUN_URL,
      back,
      at: new Date().toISOString(),
    });
    const r = await gh('POST', `/repos/${env.GITHUB_REPOSITORY}/issues/${env.REVERT_PR}/comments`, { body: recoveryComment(rec) });
    record.push(`- recovery record on #${env.REVERT_PR}: ${r.status === 201 || r.status === 0 ? 'written' : `HTTP ${r.status}`}`);
  }
  summary([
    `### Journeys revert, confirm: ${back === true ? 'back' : back === false ? 'still red' : 'did not finish'}`,
    '',
    ...(await noteBreakIssues(env.GH_TOKEN, env.GITHUB_REPOSITORY, notes)),
    ...record,
  ]);
  if (back !== true) return 1;
}

async function confirmFiles(env) {
  need(env, 'STEPS', 'BAD');
  if (!SHA.test(env.BAD)) throw new Error('BAD must be a full commit sha');
  const files = journeyFilesOf(
    parseSteps(env.STEPS),
    git('ls-tree', '--name-only', `${env.BAD}:${REAL_APP.slice(0, -1)}`)
      .split('\n')
      .filter((f) => f.endsWith('.pw.mjs')),
  );
  if (!files.length) throw new Error(`no journey file for ${env.STEPS}`);
  output({ files: files.join(' '), steps: parseSteps(env.STEPS).join(',') });
}

export async function earlyJob(env, deps) {
  try {
    return await early(env, deps);
  } catch (e) {
    console.log(`::warning title=Journeys revert, early::stopped: ${e.message}; the run-end start decides`);
    summary([`Journeys revert, early: stopped (${e.message}); the run-end start (main trust) decides.`]);
    return 0;
  }
}

async function withdraw(env) {
  need(env, 'GITHUB_REPOSITORY', 'GH_TOKEN', 'PR', 'REASON');
  if (!/^\d+$/.test(env.PR)) throw new Error('PR must be a pull request number');
  const repo = env.GITHUB_REPOSITORY;
  const gh = client(env.GH_TOKEN);
  const { json: pr } = await gh('GET', `/repos/${repo}/pulls/${env.PR}`);
  if (!withdrawable(pr)) return summary([`Journeys revert: #${env.PR} is not an open draft revert; left alone.`]);
  await gh('POST', `/repos/${repo}/issues/${env.PR}/comments`, {
    body: `Closed without merging: ${String(env.REASON).slice(0, 300)}. This draft opened right after the find so its checks could run early; it merges only once the probe names its commit and the last passing commit passes again.\n\n_Posted by tooling/ci/journeys-revert.mjs._`,
  });
  const r = await gh('PATCH', `/repos/${repo}/pulls/${env.PR}`, { state: 'closed' });
  if (r.status !== 200 && r.status !== 0) throw new Error(`could not close #${env.PR}: HTTP ${r.status}`);
  summary([`Journeys revert: closed the draft #${env.PR} (${env.REASON}).`]);
}

export const withdrawable = (pr) => pr?.state === 'open' && pr?.draft === true && String(pr?.head?.ref ?? '').startsWith(BRANCH_PREFIX);

const COMMANDS = { trigger, find, open, withdraw, settle, early: earlyJob, confirm, back, 'confirm-files': confirmFiles, refresh, spent };
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const cmd = COMMANDS[process.argv[2]];
  if (!cmd) {
    console.error('usage: journeys-revert.mjs trigger|find|open|settle');
    process.exit(2);
  }
  cmd(process.env)
    .then((code) => process.exit(code ?? 0))
    .catch((e) => {
      console.error(`✖ journeys-revert ${process.argv[2]}: ${e.message}`);
      process.exit(1);
    });
}
