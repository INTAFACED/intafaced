#!/usr/bin/env node
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubFetch } from './github-fetch.mjs';
import { runJobs } from './run-jobs.mjs';

export const JUDGE_FILES = [
  '.github/workflows/ci-review.yml',
  '.github/workflows/ci-review/package.json',
  '.github/workflows/ci-review/package-lock.json',
  'tooling/ci/ci-review.mjs',
  'tooling/ci/ci-review.test.mjs',
  'tooling/ci/ci-review-parts.test.mjs',
  'tooling/ci/reviewer-error.mjs',
  'tooling/ci/reviewer-error.test.mjs',
  'tooling/ci/judge-down.mjs',
  'tooling/ci/judge-down.test.mjs',
  'tooling/ci/step-pictures.mjs',
  'tooling/ci/test-judge.mjs',
  'tooling/ci/test-judge.test.mjs',
  'tooling/ci/step-read.mjs',
  'tooling/ci/step-read.test.mjs',
  '.github/workflows/merge-seal.yml',
  'tooling/ci/judge-repair.mjs',
  'tooling/ci/judge-repair.test.mjs',
  'tooling/ci/journey-seal.mjs',
  'tooling/ci/journey-seal.test.mjs',
  'tooling/ci/ci-jobs-seal.mjs',
  'tooling/ci/ci-jobs-seal.test.mjs',
  'tooling/ci/review-marker.mjs',
  'tooling/ci/review-marker.test.mjs',
  'tooling/ci/factory-switch.mjs',
  'tooling/ci/factory-switch.test.mjs',
  'tooling/ci/api-budget.mjs',
  'tooling/ci/api-budget.test.mjs',
];

export const REPAIR_STEP = 'A change to the judges alone: every other check green, and a PASS from the CI review';

const SEAL_WORKFLOW = '.github/workflows/merge-seal.yml';
const REVIEW_WORKFLOW = '.github/workflows/ci-review.yml';
const CI_WORKFLOW = '.github/workflows/ci.yml';
const GREEN = ['success', 'skipped', 'neutral'];
const INDEX_PREFIX = 'ci-review-tree-';
export const FRESH_MS = 14 * 24 * 60 * 60_000;
const FAIL_STEPS = [
  ['CI review', 'Verdict'],
  ['CI review', 'Test verdict'],
  ['Test judge', 'Verdict'],
];

export function standingFail(reviewRuns) {
  for (const { run, attempts } of reviewRuns ?? [])
    for (const [i, jobs] of (attempts ?? []).entries())
      for (const job of jobs ?? [])
        for (const [name, step] of FAIL_STEPS)
          if (job?.name === name && (job.steps ?? []).find((s) => s?.name === step)?.conclusion === 'failure')
            return `run ${run.id} attempt ${i + 1} on ${String(run.head_sha).slice(0, 10)}: ${name} ${step} failed`;
  return null;
}

export function judgeOnly(files) {
  const paths = (files ?? []).flatMap((f) => [f?.filename, f?.previous_filename].filter((p) => p !== undefined));
  if (!paths.length) return { judge: false, why: 'the change lists no files' };
  const other = paths.find((p) => typeof p !== 'string' || !JUDGE_FILES.includes(p));
  if (other !== undefined) return { judge: false, why: `${other} is not one of the judges' own files` };
  return { judge: true };
}

export function reviewJobOf(jobsNewestFirst) {
  return (
    (jobsNewestFirst ?? []).find((j) => j?.name === 'CI review' && !(j?.status === 'completed' && j?.conclusion === 'skipped')) ?? null
  );
}

export function judge({ sha, runs, reviewJob, factory, fail = null }) {
  if (fail) return { act: 'refuse', why: `the CI review FAILed this code (${fail}); a FAIL stands for this code, so push a fix` };
  const newest = new Map();
  for (const r of runs ?? []) {
    if (r?.head_sha !== sha || !['pull_request', 'pull_request_target'].includes(r?.event)) continue;
    const had = newest.get(r.path);
    if (!had || Number(r.id) > Number(had.id)) newest.set(r.path, r);
  }
  if (!newest.has(CI_WORKFLOW)) return { act: 'wait', why: 'CI has not run on this head' };
  const going = [];
  for (const [path, r] of newest) {
    if (path === SEAL_WORKFLOW || path === REVIEW_WORKFLOW) continue;
    if (r.status !== 'completed') going.push(`${path} run ${r.id} (${r.status})`);
    else if (!GREEN.includes(r.conclusion)) return { act: 'refuse', why: `${path} run ${r.id} ended ${r.conclusion}` };
  }
  if (!reviewJob) going.push('the CI review (no run of its job on this head yet)');
  else if (reviewJob.status !== 'completed') going.push(`the CI review job ${reviewJob.id} (${reviewJob.status})`);
  if (going.length) return { act: 'wait', why: `still going: ${going.join(', ')}` };
  const step = (name) => (reviewJob.steps ?? []).find((s) => s?.name === name)?.conclusion;
  if (step('Verdict') === 'failure' || step('Test verdict') === 'failure')
    return { act: 'refuse', why: `the CI review FAILed this code (job ${reviewJob.id}); a FAIL stands for this code` };
  if (!(reviewJob.conclusion === 'success' && step('Verdict') === 'success'))
    return {
      act: 'refuse',
      why: `this change needs the CI review's PASS; job ${reviewJob.id} ended ${reviewJob.conclusion} with its Verdict ${step('Verdict') ?? 'not run'}`,
    };
  if (String(factory ?? '').trim() !== 'run') return { act: 'refuse', why: 'the factory switch does not say run' };
  return {
    act: 'pass',
    why: `every other check is green on this head and the CI review PASSed it (job ${reviewJob.id})`,
  };
}

async function api(path, { token, raw = false, fetchImpl = githubFetch } = {}) {
  const res = await fetchImpl(`/${path}`, {
    headers: {
      accept: raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
  });
  if (!res.ok) throw new Error(`GET ${path.split('?')[0]}: HTTP ${res.status}`);
  return raw ? res.text() : res.json();
}

async function pages(path, key, opts) {
  const out = [];
  for (let page = 1; page <= 30; page++) {
    const body = await api(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`, opts);
    const items = key ? body?.[key] : body;
    if (!Array.isArray(items)) throw new Error(`GET ${path.split('?')[0]}: no list`);
    out.push(...items);
    if (items.length < 100) return out;
  }
  throw new Error(`GET ${path.split('?')[0]}: more than 3,000 entries`);
}

export async function readChange({ repo, sha, pr, ...opts }) {
  const pull = await api(`repos/${repo}/pulls/${pr}`, opts);
  if (pull?.state !== 'open' || pull?.base?.ref !== 'main' || pull?.head?.repo?.full_name !== repo || pull?.head?.sha !== sha)
    return { judge: false, why: `#${pr} is not an open pull request from this repository into main at ${sha.slice(0, 10)}` };
  if (pull?.draft) return { judge: false, why: `#${pr} is a draft` };
  return judgeOnly(await pages(`repos/${repo}/pulls/${pr}/files`, null, opts));
}

async function attemptsOf(repo, run, opts) {
  const out = [];
  for (let n = 1; n <= Math.max(1, Number(run.run_attempt) || 1); n++) {
    const jobs = await runJobs(`repos/${repo}/actions/runs/${run.id}/attempts/${n}/jobs`, (page) => api(page, opts));
    if (!jobs) throw new Error(`run ${run.id} attempt ${n}: no jobs list`);
    out.push(jobs);
  }
  return out;
}

const isReviewRun = (r) => r?.path === REVIEW_WORKFLOW && r?.event === 'pull_request_target';

async function sameTreeRuns({ repo, sha, ...opts }) {
  const tree = (await api(`repos/${repo}/git/commits/${sha}`, opts))?.tree?.sha;
  if (!/^[0-9a-f]{40}$/.test(tree ?? '')) throw new Error(`the tree of ${sha.slice(0, 10)} could not be read`);
  const base = await api(`repos/${repo}/compare/main...${sha}?per_page=1`, opts);
  const based = Date.parse(base?.merge_base_commit?.commit?.committer?.date ?? '');
  if (!Number.isFinite(based)) throw new Error(`the merge base of ${sha.slice(0, 10)} could not be read`);
  if (based < Date.now() - FRESH_MS) return { stale: new Date(based).toISOString() };
  const named = await pages(`repos/${repo}/actions/artifacts?name=${INDEX_PREFIX}${tree}`, 'artifacts', opts);
  const runs = [];
  for (const id of new Set(named.filter((a) => a?.name === `${INDEX_PREFIX}${tree}`).map((a) => a?.workflow_run?.id))) {
    if (!Number.isSafeInteger(id)) continue;
    const run = await api(`repos/${repo}/actions/runs/${id}`, opts);
    if (!isReviewRun(run) || run.head_sha === sha) continue;
    const theirs = /^[0-9a-f]{40}$/.test(run?.head_commit?.tree_id ?? '')
      ? run.head_commit.tree_id
      : (await api(`repos/${repo}/git/commits/${run.head_sha}`, opts))?.tree?.sha;
    if (theirs === tree) runs.push(run);
  }
  return { runs };
}

export async function readAndJudge({ repo, sha, pr, ...opts }) {
  const runs = await pages(`repos/${repo}/actions/runs?head_sha=${sha}`, 'workflow_runs', opts);
  const own = [];
  for (const run of runs.filter((r) => isReviewRun(r) && r?.head_sha === sha).sort((a, b) => Number(b.id) - Number(a.id)))
    own.push({ run, attempts: await attemptsOf(repo, run, opts) });
  const intoMain = (r) => (r?.pull_requests ?? []).some((p) => p?.base?.ref === 'main' && String(p?.number) === String(pr));
  let reviewJob = null;
  for (const { run, attempts } of own) {
    if (!intoMain(run)) continue;
    for (const jobs of [...attempts].reverse()) if ((reviewJob = reviewJobOf(jobs))) break;
    if (reviewJob) break;
  }
  const first = judge({ sha, runs, reviewJob, factory: 'run', fail: standingFail(own) });
  if (first.act !== 'pass') return first;
  const other = await sameTreeRuns({ repo, sha, ...opts });
  if (other.stale)
    return { act: 'refuse', why: `the merge base with main is from ${other.stale}, older than this step reads; update the branch` };
  const theirs = [];
  for (const run of other.runs) theirs.push({ run, attempts: await attemptsOf(repo, run, opts) });
  const factory = await api(`repos/${repo}/contents/FACTORY?ref=factory-switch`, { ...opts, raw: true });
  return judge({ sha, runs, reviewJob, factory, fail: standingFail([...own, ...theirs]) });
}

export async function main({
  env = process.env,
  log = console.log,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  fetchImpl,
} = {}) {
  const { GH_TOKEN: token, REPO: repo, HEAD_SHA: sha, PR_NUMBER: pr, GITHUB_OUTPUT: out } = env;
  if (!token || !repo || !/^[0-9a-f]{40}$/.test(sha ?? '') || !/^\d+$/.test(pr ?? ''))
    throw new Error('needs GH_TOKEN, REPO, HEAD_SHA and PR_NUMBER');
  const polls = Number(env.WAIT_POLLS ?? 25);
  const ms = Number(env.POLL_MS ?? 120_000);
  const change = await readChange({ repo, sha, pr, token, fetchImpl });
  if (!change.judge) {
    log(`not a change to the judges alone (${change.why}); the seal's other steps judge it`);
    return { act: 'skip', why: change.why };
  }
  for (let i = 0; ; i++) {
    const v = await readAndJudge({ repo, sha, pr, token, fetchImpl });
    if (v.act === 'wait' && i < polls) {
      log(`waiting: ${v.why}`);
      await sleep(ms);
      continue;
    }
    if (v.act === 'pass') {
      log(`PASS: a change to the judges alone; ${v.why}. The seal's other steps are skipped.`);
      if (out) appendFileSync(out, 'pass=true\n');
    } else
      log(
        `::warning::a change to the judges alone, not passed here (${v.act === 'wait' ? `waited too long: ${v.why}` : v.why}); the seal's other steps judge it`,
      );
    return v;
  }
}

const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href;
  } catch {
    return false;
  }
})();
if (isMain)
  main().catch((e) => {
    console.log(`::warning::judge-repair.mjs could not judge (${e.message}); the seal's other steps judge the change`);
    process.exitCode = 1;
  });
