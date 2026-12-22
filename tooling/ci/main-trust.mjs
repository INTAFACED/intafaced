#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JOB_PROBES, RED_LABELS } from './bisect-main.mjs';
import { refusalDetail } from './refusal.mjs';
import { githubFetch } from './github-fetch.mjs';

const GROUPS = ['apps', 'services', 'packages'];
export const LAST_GREEN_BRANCH = 'last-green';
const FAIL_LINE = /\bFAIL\s+(\S+\.(?:test|spec|compare)\.[cm]?[jt]sx?)/g;

export function failingTestPaths(stepNames, resolveDir) {
  const out = new Set();
  for (const name of stepNames) {
    if (!name.startsWith('Failing: ')) continue;
    const pkgs = [...name.matchAll(/([@\w./-]+)#test/g)].map((m) => m[1].replace(/^@intafaced\//, ''));
    for (const m of name.matchAll(FAIL_LINE)) {
      const rel = m[1].replace(/^\.\//, '');
      const dir = resolveDir(rel, pkgs);
      out.add(dir ? `${dir}/${rel}` : rel);
    }
  }
  return [...out].sort();
}

export function dirResolver(root = process.cwd()) {
  const dirs = [];
  for (const g of GROUPS) {
    if (!existsSync(join(root, g))) continue;
    for (const d of readdirSync(join(root, g))) dirs.push(`${g}/${d}`);
  }
  return (rel, pkgs) => {
    const named = dirs.filter((d) => pkgs.some((p) => d.endsWith(`/${p}`)));
    return [...named, ...dirs].find((d) => existsSync(join(root, d, rel)));
  };
}

// The Playwright configs of the browser checks that failed, by the step names of ci.yml: the bisect runs those.
export function failingBrowserChecks(stepNames, workflow) {
  const configs = new Map(
    [...workflow.matchAll(/- name: (.+)\n(?: +if: .+\n| +env:\n(?: {10,}.+\n)*)* +run: pnpm exec playwright test --config (\S+)$/gm)].map(
      ([, name, config]) => [name, config],
    ),
  );
  return [...new Set(stepNames.map((n) => configs.get(n)).filter(Boolean))].sort();
}

export function decide({ conclusion, attempt }) {
  if (conclusion === 'cancelled' || conclusion === 'skipped' || conclusion === 'neutral') return 'ignore';
  if (conclusion === 'failure' || conclusion === 'timed_out') return attempt <= 1 ? 'rerun' : 'real-red';
  if (conclusion === 'success') return attempt > 1 ? 'green-after-rerun' : 'green';
  return 'ignore';
}

export const budget = { sleep: undefined };
async function gh(method, path, body) {
  const init = {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  };
  const res = await githubFetch(path, init, { sleep: budget.sleep });
  const text = await res.text();
  if (res.status === 403 || res.status === 429) {
    throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying${refusalDetail(res.headers, text)}`);
  }
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function failedStepNames(repo, runId, attempt, failedOnly = false) {
  const jobs = await runJobs(`/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs`, async (p) => (await gh('GET', p)).json);
  const names = [];
  for (const job of jobs ?? []) {
    if (job.conclusion !== 'failure' && job.conclusion !== 'timed_out') continue;
    for (const s of job.steps ?? []) if (!failedOnly || s.conclusion === 'failure') names.push(s.name);
  }
  return names;
}

async function failedProbedJobs(repo, runId, attempt) {
  return probedJobs(await runJobs(`/repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs`, async (p) => (await gh('GET', p)).json));
}

export function probedJobs(jobs) {
  const names = (jobs ?? [])
    .filter((j) => j?.conclusion === 'failure' || j?.conclusion === 'timed_out')
    .map((j) => j.name)
    .filter((n) => Object.hasOwn(JOB_PROBES, n));
  return [...new Set(names)].sort();
}

async function findOpenIssue(repo, title) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const { json } = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  return (json?.items ?? []).find((i) => i.title === title) ?? null;
}

export const UNIT_FLAKY_LABEL = 'flaky-test';

export function missingLabels(have, labels, accepted = labels) {
  const names = (have ?? []).map((l) => (typeof l === 'string' ? l : l?.name));
  return accepted.some((l) => names.includes(l)) ? [] : labels;
}

async function upsertIssue(repo, title, body, { assignee, labels, accepted } = {}) {
  const existing = await findOpenIssue(repo, title);
  if (existing) {
    await gh('POST', `/repos/${repo}/issues/${existing.number}/comments`, { body });
    const add = missingLabels(existing.labels, labels, accepted);
    if (add.length) await gh('POST', `/repos/${repo}/issues/${existing.number}/labels`, { labels: add });
    return existing.number;
  }
  let made = await gh('POST', `/repos/${repo}/issues`, { title, body, labels, assignees: assignee ? [assignee] : [] });
  if (made.status === 422 && assignee) made = await gh('POST', `/repos/${repo}/issues`, { title, body, labels });
  if (made.status !== 201) throw new Error(`could not open "${title}": HTTP ${made.status}`);
  return made.json?.number;
}

export function redShas(texts) {
  return [...new Set(texts.flatMap((t) => [...(t ?? '').matchAll(/Main failed twice on `([0-9a-f]{7,40})`/g)].map((m) => m[1])))];
}

export function settlesRed(compareStatuses) {
  return compareStatuses.length > 0 && compareStatuses.every((s) => s === 'ahead' || s === 'identical');
}

async function closeSettledRed(repo, sha, runUrl) {
  const issue = await findOpenIssue(repo, 'Main is red');
  if (!issue) return 'no open "Main is red" issue';
  const { json: comments } = await gh('GET', `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
  const reds = redShas([issue.body, ...(comments ?? []).map((c) => c.body)]);
  const statuses = [];
  for (const red of reds) statuses.push((await gh('GET', `/repos/${repo}/compare/${red}...${sha}`)).json?.status);
  if (!settlesRed(statuses))
    return `"Main is red" #${issue.number} stays open (${reds.join(', ') || 'no red commit named'}: ${statuses.join(', ')})`;
  await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, {
    body: `Main is green again on \`${sha.slice(0, 10)}\` ([run](${runUrl})), which includes ${reds.map((r) => `\`${r.slice(0, 10)}\``).join(', ')}. Closing.\n\n_Closed by tooling/ci/main-trust.mjs._`,
  });
  await gh('PATCH', `/repos/${repo}/issues/${issue.number}`, { state: 'closed', state_reason: 'completed' });
  return `closed "Main is red" #${issue.number}`;
}

async function lastCommit(repo, path) {
  const { json } = await gh('GET', `/repos/${repo}/commits?path=${encodeURIComponent(path)}&per_page=1`);
  const c = json?.[0];
  return { login: c?.author?.login ?? null, pr: /\(#(\d+)\)/.exec(c?.commit?.message ?? '')?.[1] ?? null };
}

async function publishLastGreen(repo, sha) {
  const ref = `heads/${LAST_GREEN_BRANCH}`;
  const cur = await gh('GET', `/repos/${repo}/git/ref/${ref}`);
  if (cur.status === 404) {
    const made = await gh('POST', `/repos/${repo}/git/refs`, { ref: `refs/${ref}`, sha });
    if (made.status !== 201) throw new Error(`could not create ${LAST_GREEN_BRANCH}: HTTP ${made.status}`);
    return `created ${LAST_GREEN_BRANCH} at ${sha}`;
  }
  if (cur.status !== 200) throw new Error(`could not read ${LAST_GREEN_BRANCH}: HTTP ${cur.status}`);
  const have = cur.json.object.sha;
  if (have === sha) return `${LAST_GREEN_BRANCH} already at ${sha}`;
  const cmp = await gh('GET', `/repos/${repo}/compare/${have}...${sha}`);
  if (cmp.json?.status !== 'ahead') return `${LAST_GREEN_BRANCH} stays at ${have} (${sha} is ${cmp.json?.status})`;
  const moved = await gh('PATCH', `/repos/${repo}/git/refs/${ref}`, { sha, force: false });
  if (moved.status !== 200) throw new Error(`could not move ${LAST_GREEN_BRANCH}: HTTP ${moved.status}`);
  return `moved ${LAST_GREEN_BRANCH} ${have} -> ${sha}`;
}

async function startBisect(repo, sha, tests, jobs = [], runId = '') {
  if (!tests.length && !jobs.length) return 'bisect not started: no failing test file or probed job was named';
  const cur = await gh('GET', `/repos/${repo}/git/ref/heads/${LAST_GREEN_BRANCH}`);
  if (cur.status !== 200) return `bisect not started: no ${LAST_GREEN_BRANCH} branch yet`;
  const good = cur.json.object.sha;
  const cmp = await gh('GET', `/repos/${repo}/compare/${good}...${sha}`);
  if (cmp.json?.status !== 'ahead')
    return `bisect not started: ${LAST_GREEN_BRANCH} (${good.slice(0, 10)}) is ${cmp.json?.status} of ${sha.slice(0, 10)}`;
  const r = await gh('POST', `/repos/${repo}/actions/workflows/main-bisect.yml/dispatches`, {
    ref: 'main',
    inputs: { good, bad: sha, tests: tests.join('\n'), jobs: jobs.join(','), red_run: String(runId) },
  });
  return r.status === 204 ? `bisect started between ${good.slice(0, 10)} and ${sha.slice(0, 10)}` : `bisect not started: HTTP ${r.status}`;
}

export async function main() {
  const { GITHUB_REPOSITORY: repo, RUN_ID: runId, RUN_ATTEMPT, CONCLUSION, HEAD_SHA: sha } = process.env;
  if (!repo || !runId || !CONCLUSION || !sha) throw new Error('GITHUB_REPOSITORY, RUN_ID, CONCLUSION and HEAD_SHA are required');
  const attempt = Number(RUN_ATTEMPT || 1);
  const action = decide({ conclusion: CONCLUSION, attempt });
  const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;
  console.log(`main run ${runId} attempt ${attempt}: ${CONCLUSION} -> ${action}`);

  if (action === 'ignore') return;
  if (action === 'rerun') {
    const r = await gh('POST', `/repos/${repo}/actions/runs/${runId}/rerun-failed-jobs`);
    console.log(`re-run of failed jobs requested (${r.status}); no further action until it finishes`);
    return;
  }

  const resolve = dirResolver();

  if (action === 'real-red') {
    const green = await gh('GET', `/repos/${repo}/git/ref/heads/${LAST_GREEN_BRANCH}`);
    const past = green.status === 200 && (await gh('GET', `/repos/${repo}/compare/${sha}...${green.json.object.sha}`)).json?.status;
    if (past === 'ahead' || past === 'identical')
      return console.log(`${LAST_GREEN_BRANCH} already holds ${sha.slice(0, 10)}: main is green past it`);
    const tests = [
      ...failingTestPaths(await failedStepNames(repo, runId, attempt), resolve),
      ...failingBrowserChecks(await failedStepNames(repo, runId, attempt, true), readFileSync('.github/workflows/ci.yml', 'utf8')),
    ];
    const body = [
      `Main failed twice on \`${sha.slice(0, 10)}\` (the failed jobs were re-run once): [run ${runId}](${runUrl}).`,
      '',
      tests.length
        ? `Failing test files:\n${tests.map((t) => `- \`${t}\``).join('\n')}`
        : 'No failing test file was named; see the run for the failing job.',
      '',
      '_Opened by tooling/ci/main-trust.mjs._',
    ].join('\n');
    const red = await upsertIssue(repo, 'Main is red', body, {
      labels: [RED_LABELS.untraced],
      accepted: [RED_LABELS.untraced, RED_LABELS.traced],
    });
    console.log(`opened or updated issue #${red}`);
    console.log(await startBisect(repo, sha, tests, await failedProbedJobs(repo, runId, attempt), runId));
    return;
  }

  if (action === 'green-after-rerun') {
    const tests = failingTestPaths(await failedStepNames(repo, runId, attempt - 1), resolve);
    for (const t of tests) {
      const { login: owner, pr } = await lastCommit(repo, t);
      const body = [
        `\`${t}\` failed on main and passed on the re-run of the same commit \`${sha.slice(0, 10)}\` ([run ${runId}](${runUrl})). That makes it flaky.`,
        `Owner: ${owner ? `@${owner}` : 'unassigned'}${pr ? ` (last changed in #${pr})` : ''}. Fix the cause; the test stays enabled.`,
        '',
        '_Opened by tooling/ci/main-trust.mjs._',
      ].join('\n');
      console.log(
        `flaky ${t}: issue #${await upsertIssue(repo, `Flaky on main: ${t}`, body, { assignee: owner, labels: [UNIT_FLAKY_LABEL] })}`,
      );
    }
  }

  console.log(await publishLastGreen(repo, sha));
  console.log(await closeSettledRed(repo, sha, runUrl));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`✖ main-trust: ${e.message}`);
    process.exit(1);
  });
}
