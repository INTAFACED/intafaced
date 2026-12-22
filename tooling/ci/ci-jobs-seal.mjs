#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runJobs } from './run-jobs.mjs';
import { SHARD_COUNT, classify, narrowCandidates, reachesLook, sealNeeded, shardMatrix } from './ci-affected.mjs';
import {
  MODEL_JOB,
  MODEL_PATHS,
  MODEL_WORKFLOW_PATH,
  MONEY_PATHS,
  MONEY_WORKFLOW_PATH,
  START_JOB,
  isModelDown,
  pullFiles,
  touchesModel,
  touchesMoney,
} from './journey-seal.mjs';
export { MODEL_PATHS, MODEL_WORKFLOW_PATH, MONEY_PATHS, MONEY_WORKFLOW_PATH, touchesModel, touchesMoney };
import { httpMessage, titleFor } from './api-budget.mjs';
import { BETA_GATE, isBetaPull } from './journey-verdict.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';

export const CI_JOBS = {
  changes: 'Affected tests',
  gates: 'Doctrine gates',
  rules: 'Rules from main',
  build: 'Typecheck & build',
  rust: 'Rust',
};
export const TEST_JOB = /^Tests \(.+\)$/;
export const TOOLING_TEST_JOB = /^Tooling tests \(.+\)$/;
export const TOOLING_TEST_SHARDS = ['1/4', '2/4', '3/4', '4/4'];
export const LOOK_JOB = /^Look( \/ .+)?$/;
const SEAL_JOBS = ['CI merge seal', 'CI jobs'];
const NOT_RED = ['success', 'skipped', 'neutral'];

export function ciRunFor(runs, { sha, event }) {
  return (
    (runs ?? []).filter((r) => r?.head_sha === sha && r?.event === event && r?.path === CI_WORKFLOW_PATH).sort((a, b) => b.id - a.id)[0] ??
    null
  );
}

export function jobResults(jobs) {
  const newest = new Map();
  for (const j of [...(jobs ?? [])].sort((a, b) => a.id - b.id)) newest.set(j?.name, j);
  const result = (j) => (j ? (j.status === 'completed' ? j.conclusion || 'missing' : j.status) : undefined);
  const out = {};
  for (const [key, name] of Object.entries(CI_JOBS)) out[key] = result(newest.get(name));
  const oneResult = (pattern) => {
    const results = [...newest.values()].filter((j) => pattern.test(j?.name ?? '')).map(result);
    const bad = results.find((r) => r !== 'success' && r !== 'skipped') ?? results.find((r) => r !== 'success');
    return results.length ? (bad ?? 'success') : undefined;
  };
  out['tests-full'] = oneResult(TEST_JOB);
  out['tooling-tests'] = oneResult(TOOLING_TEST_JOB);
  out.look = oneResult(LOOK_JOB);
  return out;
}

const sealRead = (name) =>
  Object.values(CI_JOBS).includes(name) || TEST_JOB.test(name) || TOOLING_TEST_JOB.test(name) || LOOK_JOB.test(name);

export function otherRedJobs(jobs) {
  const newest = new Map();
  for (const j of [...(jobs ?? [])].sort((a, b) => a.id - b.id)) newest.set(j?.name, j);
  return [...newest.values()]
    .filter((j) => j?.name && !sealRead(j.name) && !SEAL_JOBS.includes(j.name) && j.name !== START_JOB)
    .filter((j) => j.status === 'completed' && !NOT_RED.includes(j.conclusion))
    .map((j) => `${j.name} was ${j.conclusion || 'missing'} (a job that ran red stays red)`);
}

export function judgeCiJobs({ run, jobs, files, tree = null, betaPull = false }) {
  if (!run)
    return { ok: false, wait: true, lines: ['no CI ran for this pull request on this head: merge origin/main if it conflicts, else push'] };
  const id = `CI run ${run.id} (attempt ${run.run_attempt ?? 1})`;
  const pending = (jobs ?? []).filter((j) => !SEAL_JOBS.includes(j?.name) && j?.name !== START_JOB && j?.status !== 'completed');
  if (run.status !== 'completed' && (pending.length || !(jobs ?? []).length))
    return { ok: false, wait: true, lines: [`${id} on this head is ${run.status}; the seal re-runs when it finishes`] };
  const flags = files === null ? { full: true, affected: false } : classify(files, tree ? { tree } : { reach: null });
  flags.look = files === null || reachesLook(files);
  flags.rules = true;
  const results = jobResults(jobs);
  if (results['tooling-tests'] !== undefined) flags.toolingTests = true;
  const advisory = [];
  if (betaPull && BETA_GATE === 'lane') {
    if (results.look !== undefined && results.look !== 'success' && results.look !== 'skipped')
      advisory.push(`look was ${results.look}: advisory on a beta pull request (the beta lane), so it holds nothing`);
    flags.look = false;
    delete results.look;
  }
  const problems = [...sealNeeded(flags, results), ...otherRedJobs(jobs)];
  if (flags.toolingTests) {
    const names = new Set((jobs ?? []).map((j) => j?.name));
    const missing = TOOLING_TEST_SHARDS.filter((sh) => !names.has(`Tooling tests (${sh})`));
    if (missing.length)
      problems.push(
        `tooling tests are sharded, but ${missing.length} of ${TOOLING_TEST_SHARDS.length} shards never ran (Tooling tests (${missing[0]}))`,
      );
  }
  if (flags.full) {
    const names = new Set((jobs ?? []).map((j) => j?.name));
    const missing = shardMatrix(flags).filter((sh) => !names.has(`Tests (${sh})`));
    if (missing.length && !wholeWiderMatrix(names))
      problems.push(
        `the change needs the full suite, but ${missing.length} of its ${SHARD_COUNT} shards never ran (Tests (${missing[0]}) …)`,
      );
  }
  const notes = advisory.map((p) => `${id}: ${p}`);
  if (!problems.length) return { ok: true, wait: false, lines: [`${id}: required jobs succeeded`, ...notes] };
  return { ok: false, wait: false, lines: [...problems.map((p) => `${id}: ${p}`), ...notes] };
}

export function wholeWiderMatrix(names) {
  const widths = new Set();
  for (const name of names) {
    const m = /^Tests \((\d+)\/(\d+)\)$/.exec(name ?? '');
    if (m && Number(m[2]) > SHARD_COUNT) widths.add(Number(m[2]));
  }
  return [...widths].some((n) => Array.from({ length: n }, (_, i) => `Tests (${i + 1}/${n})`).every((sh) => names.has(sh)));
}

export const MONEY_JOB = 'Money browser checks';

export function moneyVerdict({ runs, jobs, files, sha, every = process.env.PR_JOURNEYS === 'all' }) {
  if (!every)
    return { ok: true, wait: false, lines: ['the money browser checks: they run on main after the merge, and the beta waits for them'] };
  if (files !== null && !touchesMoney(files))
    return { ok: true, wait: false, lines: ['the money browser checks: the change touches none of their paths, so none is owed'] };
  const run =
    (runs ?? [])
      .filter((r) => r?.head_sha === sha && r?.event === 'pull_request' && r?.path === MONEY_WORKFLOW_PATH)
      .sort((a, b) => b.id - a.id)[0] ?? null;
  if (!run) return { ok: true, wait: false, lines: ['the money browser checks: no run of them on this head, so nothing waits'] };
  const id = `the money browser checks, run ${run.id} (attempt ${run.run_attempt ?? 1})`;
  const job = (jobs ?? []).filter((j) => j?.name === MONEY_JOB).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0];
  if (!job && run.status === 'completed')
    return { ok: false, wait: false, lines: [`${id} finished with no ${MONEY_JOB} job; re-run it or push`] };
  if (!job || job.status !== 'completed')
    return { ok: false, wait: true, lines: [`${id} on this head has not finished; the seal re-runs when it does`] };
  if (job.conclusion === 'success') return { ok: true, wait: false, lines: [`${id}: passed`] };
  return { ok: false, wait: false, lines: [`${id}: ${job.conclusion}; fix the money screen or its check and push`] };
}

export function modelVerdict({ runs, jobs, files = null, sha }) {
  if (files !== null && !touchesModel(files))
    return { ok: true, wait: false, lines: ['the Model check: the change touches none of its paths, so none is owed'] };
  const run =
    (runs ?? [])
      .filter((r) => r?.head_sha === sha && r?.event === 'pull_request' && r?.path === MODEL_WORKFLOW_PATH)
      .sort((a, b) => b.id - a.id)[0] ?? null;
  if (!run)
    return {
      ok: false,
      wait: false,
      lines: ['the Model check: no run of it on this head, and the change touches a modelled path; push or re-run it'],
    };
  const id = `the Model check, run ${run.id} (attempt ${run.run_attempt ?? 1})`;
  const job = (jobs ?? []).filter((j) => j?.name === MODEL_JOB).sort((a, b) => (b.id ?? 0) - (a.id ?? 0))[0];
  if (!job && run.status === 'completed')
    return { ok: false, wait: false, lines: [`${id} finished with no ${MODEL_JOB} job; re-run it or push`] };
  if (!job || job.status !== 'completed')
    return { ok: false, wait: true, lines: [`${id} on this head has not finished; the seal re-runs when it does`] };
  if (isModelDown(job))
    return {
      ok: false,
      wait: true,
      down: true,
      lines: [`judge down: ${id} could not check a model (no rule broke; its log says why); re-run it once the cause is gone`],
    };
  if (job.conclusion === 'success') return { ok: true, wait: false, lines: [`${id}: passed`] };
  return { ok: false, wait: false, lines: [`${id}: ${job.conclusion}; a model's rule broke or its check failed: the trace is in its log`] };
}

export const LINT_PATHS = ['.oxlintrc.json', 'tooling/lint/'];
export const GATE_PATHS = ['tooling/ci/gates.mjs'];
export const RULE_PATHS = [...LINT_PATHS, ...GATE_PATHS];

const ROOT = new URL('../../', import.meta.url);

export function gateScripts(text = readFileSync(new URL('tooling/ci/gates.mjs', ROOT), 'utf8')) {
  return [...new Set([...text.matchAll(/^\s+script:\s*'([^']+)'/gm)].map((m) => m[1]))];
}

export function mainRuleSteps(text = readFileSync(new URL(CI_WORKFLOW_PATH, ROOT), 'utf8')) {
  const jobs = [...text.matchAll(/^ {2}[\w-]+:\n(?: {4}#[^\n]*\n)*(?: {4}name: ([^\n]+)\n)?/gm)];
  const out = [];
  for (const m of text.matchAll(/^ +- name: [^\n]*\(rules from main\)\n/gm)) {
    const rest = text.slice(m.index + m[0].length);
    const end = rest.search(/^ {0,6}- |^ {0,2}\S/m);
    const body = end < 0 ? rest : rest.slice(0, end);
    const job =
      jobs
        .filter((j) => j.index < m.index)
        .at(-1)?.[1]
        ?.replace(/^(['"])(.*)\1$/, '$2') ?? null;
    for (const s of body.matchAll(/^\s+\w+=(tooling\/[\w./-]+\.mjs)\s*$/gm))
      if (!out.some((o) => o.path === s[1])) out.push({ path: s[1], job });
  }
  return out;
}

export const mainRuleScripts = (text) => mainRuleSteps(text).map((s) => s.path);

export function watchedRules({ gates, ci } = {}) {
  const inTree = [...new Set([...GATE_PATHS, ...gateScripts(gates)])];
  const steps = mainRuleSteps(ci).filter((s) => !inTree.includes(s.path));
  const readBy = Object.fromEntries(steps.filter((s) => s.job && s.job !== CI_JOBS.gates).map((s) => [s.path, s.job]));
  return { inTree, atStart: [...LINT_PATHS, ...steps.map((s) => s.path)], readBy };
}
export const FRESH_MAIN_STEP = 'Judge on main as it is now';
export const judgedOnFreshMain = (job) => (job?.steps ?? []).some((s) => s?.name === FRESH_MAIN_STEP && s?.conclusion === 'success');
export const RULE_MARGIN_MS = 60_000;

export const rulesTakenAt = (run) => (run?.created_at ? new Date(Date.parse(run.created_at) - RULE_MARGIN_MS).toISOString() : null);

const newestStarted = (jobs, name) =>
  [...(jobs ?? [])].filter((j) => j?.name === name && j?.started_at && j?.conclusion !== 'skipped').sort((a, b) => b.id - a.id)[0];
const newestGates = (jobs) => newestStarted(jobs, CI_JOBS.gates);

export const lintTakenAt = (run, jobs) => {
  const gates = newestGates(jobs);
  return gates ? new Date(Date.parse(gates.started_at)).toISOString() : rulesTakenAt(run);
};

export function rulesVerdict({ run, jobs, changes, rules = { atStart: LINT_PATHS, inTree: GATE_PATHS } }) {
  if (!run) return { ok: true, lines: [], rerun: null };
  const gatesJob = newestGates(jobs);
  const fresh = judgedOnFreshMain(gatesJob);
  const lintAt = lintTakenAt(run, jobs);
  const gateAt = fresh ? lintAt : rulesTakenAt(run);
  const reader = (c) => {
    const name = rules.readBy?.[c.path];
    if (!name) return null;
    return { name, job: (jobs ?? []).some((j) => j?.name === name) ? newestStarted(jobs, name) : null };
  };
  const isLate = (c, r = reader(c)) =>
    r
      ? r.job === null || Date.parse(c.date) > Date.parse(r.job?.started_at)
      : Date.parse(c.date) > Date.parse(rules.atStart.includes(c.path) ? lintAt : gateAt);
  const late = (changes ?? []).filter((c) => isLate(c));
  if (!late.length) return { ok: true, lines: [`main's rules: unchanged since CI run ${run.id} judged this head by them`], rerun: null };
  const seen = new Map();
  for (const c of late) {
    const key = `${c.sha} ${reader(c)?.name ?? ''}`;
    seen.set(key, { ...c, reader: reader(c), paths: [...(seen.get(key)?.paths ?? []), c.path] });
  }
  const needsPush = (c) => (c.reader ? c.reader.job === null : !fresh && c.paths.some((p) => rules.inTree.includes(p)));
  const all = [...seen.values()];
  const other = all.find((c) => c.reader)?.reader;
  const rerun = all.some(needsPush)
    ? null
    : all.some((c) => !c.reader)
      ? gatesJob?.id
        ? { runId: run.id, jobId: gatesJob.id }
        : null
      : { runId: run.id, jobId: other.job.id, name: other.name };
  return {
    ok: false,
    rerun,
    lines: all.map((c) =>
      c.reader?.job === null
        ? `main changed ${c.paths.join(', ')} in ${c.sha.slice(0, 10)} at ${c.date} ("${c.title}"), and CI run ${run.id} has no ${c.reader.name} job to say when it read main's copy: merge origin/main and push, so CI runs it on main's copy`
        : c.reader
          ? `main changed ${c.paths.join(', ')} in ${c.sha.slice(0, 10)} at ${c.date} ("${c.title}"), after the ${c.reader.name} job read main's copy (${c.reader.job.started_at}): re-run it (gh run rerun ${run.id} --job ${c.reader.job.id}); it reads main's copy afresh and starts the seal again`
          : needsPush(c)
            ? `main changed ${c.paths.join(', ')} in ${c.sha.slice(0, 10)} at ${c.date} ("${c.title}"), after CI run ${run.id} took main's gate list (${gateAt}): merge origin/main and push, so CI runs the gates main has now (a re-run keeps the old list)`
            : `main changed ${c.paths.join(', ')} in ${c.sha.slice(0, 10)} at ${c.date} ("${c.title}"), after the Doctrine gates job read main's ${fresh ? 'rules' : 'lint rules'} (${lintAt}): re-run it (gh run rerun ${run.id} --job ${gatesJob?.id ?? '<its id>'}); it reads main's rules afresh and starts the seal again`,
    ),
  };
}

export const MERGED_JOB = 'Merged with main';
export const MERGED_STEP = 'What the change and newer main both reach';
export const MERGED_PATHS = ['apps/customer/', 'packages/'];
export const RECORD_PATH = 'apps/customer/render-record/';
export const MERGED_FRESH_MS = 30 * 60_000;

export function mergedVerdict({ run, jobs, files, changes, now = Date.now() }) {
  const ok = (line) => ({ ok: true, lines: [`the change beside main as it is now: ${line}`], rerun: null });
  const job = newestStarted(jobs, MERGED_JOB);
  if (!run || !job) return ok('this CI run has no such job');
  if (files !== null && !files.some((f) => MERGED_PATHS.some((p) => f.startsWith(p))))
    return ok('it touches neither the customer app nor a package');
  const looked = (job.steps ?? []).some((s) => s?.name === MERGED_STEP && s?.conclusion === 'success');
  const newer = (changes ?? []).filter((c) => Date.parse(c.date) > Date.parse(looked ? job.started_at : rulesTakenAt(run)));
  if (!newer.length) return ok('main has not changed the app or its packages since this change was tested');
  const crossingRecordings = (files === null || files.some((f) => f.startsWith(RECORD_PATH))) && newer.some((c) => c.path === RECORD_PATH);
  if (looked && !crossingRecordings && now - Date.parse(job.started_at) < MERGED_FRESH_MS)
    return ok(`tested together at ${job.started_at}`);
  return {
    ok: false,
    rerun: { runId: run.id, jobId: job.id, name: MERGED_JOB, pollMs: 60_000, polls: 40 },
    lines: [
      `main changed the customer app or its packages (${newer[0].sha.slice(0, 10)}, "${newer[0].title}") after CI run ${run.id} tested this change: re-run its ${MERGED_JOB} job (gh run rerun ${run.id} --job ${job.id})`,
    ],
  };
}

export function staleRulesRerun({ ci, money, model, rules, merged }) {
  const stale = [rules, merged].find((v) => v && !v.ok);
  return ci?.ok && money?.ok && model?.ok && stale ? (stale.rerun ?? null) : null;
}

export const RERUN_POLLS = 18;
export const RERUN_POLL_MS = 10_000;
export const reran = (name = CI_JOBS.gates) => `re-ran ${name} job`;
export const RERAN = reran();
export const GATES_WAIT_POLLS = 90;
export const RERUN_ROUNDS = 2;

export async function rerunStaleGates({ repo, step, get, post, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let i = 0; i < RERUN_POLLS; i++) {
    const r = await get(`/repos/${repo}/actions/runs/${step.runId}`);
    if (r?.status === 'completed') {
      const { status, message = '' } = await post(`/repos/${repo}/actions/jobs/${step.jobId}/rerun`);
      if (status >= 200 && status < 300)
        return `${reran(step.name)} ${step.jobId} of CI run ${step.runId} on main as it is now; the seal waits for it`;
      return `could not re-run ${step.name ?? CI_JOBS.gates} job ${step.jobId} of CI run ${step.runId} (${status} ${message}); re-run it by hand`;
    }
    await sleep(RERUN_POLL_MS);
  }
  return `CI run ${step.runId} had not finished after ${(RERUN_POLLS * RERUN_POLL_MS) / 1000} s; re-run ${step.name ?? CI_JOBS.gates} job ${step.jobId} by hand`;
}

export async function awaitGatesRerun({ repo, step, get, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const { polls = GATES_WAIT_POLLS, pollMs = RERUN_POLL_MS } = step;
  for (let i = 0; i < polls; i++) {
    await sleep(pollMs);
    const jobs = await runJobs(`/repos/${repo}/actions/runs/${step.runId}/jobs?filter=latest`, get);
    const all = Array.isArray(jobs) ? jobs : [];
    const gates = all.filter((j) => j?.name === (step.name ?? CI_JOBS.gates)).sort((a, b) => b.id - a.id)[0];
    const after = all.some((j) => j?.status !== 'completed' && !SEAL_JOBS.includes(j?.name) && j?.name !== START_JOB);
    if (gates && String(gates.id) !== String(step.jobId) && gates.status === 'completed' && !after)
      return {
        done: true,
        line: `${step.name ?? CI_JOBS.gates} job ${gates.id} of CI run ${step.runId} ended ${gates.conclusion}; the seal judges again`,
      };
  }
  return {
    done: false,
    line: `the re-run ${step.name ?? CI_JOBS.gates} job of CI run ${step.runId} had not ended after ${(polls * pollMs) / 60_000} min; its end starts the seal again`,
  };
}

export async function judgeWaitingOnGates({ judge, rerun, wait, log = console.log }) {
  let v = await judge();
  const rounds = new Map();
  for (;;) {
    const step = staleRulesRerun(v);
    if (!step) break;
    for (const x of [v.ci, v.money, v.model, v.rules, v.merged].filter(Boolean)) for (const l of x.lines) log(`${x.ok ? '✓' : '…'} ${l}`);
    const said = await rerun(step);
    log(said);
    if (!said.startsWith(reran(step.name))) break;
    const round = rounds.get(step.name) ?? 0;
    rounds.set(step.name, round + 1);
    if (round >= RERUN_ROUNDS) {
      log(`main changed again after ${RERUN_ROUNDS} re-runs of one job; this seal ends here and that job's end starts it again`);
      break;
    }
    const waited = await wait(step);
    log(waited.line);
    if (!waited.done) break;
    v = await judge();
  }
  return v;
}

export const HISTORY_MARGIN_MS = 2 * 86_400_000;

const gitIn = (cwd) => (args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1e8, stdio: ['ignore', 'pipe', 'pipe'] });

export function ruleChanges({ since, until, rules = watchedRules(), cwd = fileURLToPath(ROOT), ref = 'refs/seal/main', fetch = true }) {
  const git = gitIn(cwd);
  const shallow = () => {
    const f = git(['rev-parse', '--git-path', 'shallow']).trim();
    return existsSync(resolve(cwd, f)) ? new Set(readFileSync(resolve(cwd, f), 'utf8').split('\n').filter(Boolean)) : new Set();
  };
  const window = [`--since=${since}`, ...(until ? [`--until=${until}`] : [])];
  if (fetch) {
    const from = new Date(Date.parse(since) - HISTORY_MARGIN_MS).toISOString();
    const fetchMain = (...opts) => git(['fetch', '--quiet', '--no-tags', ...opts, 'origin', `+refs/heads/main:${ref}`]);
    if (git(['rev-parse', '--is-shallow-repository']).trim() !== 'true') fetchMain();
    else
      try {
        fetchMain(`--shallow-since=${from}`);
      } catch (e) {
        fetchMain('--depth=1');
        if (git(['rev-list', '-1', `--since=${from}`, ref]).trim()) throw e;
      }
    for (let i = 0; ; i++) {
      const edge = shallow();
      if (
        !git(['rev-list', ...window, ref])
          .split('\n')
          .some((c) => edge.has(c))
      )
        break;
      if (i === 3) throw new Error(`main's history since ${since} could not be read: a commit after it is still a history boundary`);
      git(['fetch', '--quiet', '--no-tags', '--deepen=500', 'origin', `+refs/heads/main:${ref}`]);
    }
  }
  const paths = [...rules.atStart, ...rules.inTree];
  const log = git(['log', '--no-renames', '--name-only', '--format=%x1e%H%x1f%cI%x1f%s', ...window, ref, '--', ...paths]);
  const out = [];
  for (const rec of log.split('\x1e').filter((r) => r.trim())) {
    const [head, ...files] = rec.split('\n');
    const [sha, date, title] = head.split('\x1f');
    for (const p of paths)
      if (files.some((f) => (p.endsWith('/') ? f.startsWith(p) : f === p)))
        out.push({ path: p, sha, date: new Date(Date.parse(date)).toISOString().replace('.000Z', 'Z'), title });
  }
  return out;
}

async function api(path, token) {
  const res = await githubFetch(path, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(httpMessage(path, res, (await res.text()).slice(0, 200)));
  return res.json();
}

async function apiPost(path, token) {
  const res = await githubFetch(path, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const text = await res.text();
  let message = text.slice(0, 200);
  try {
    message = JSON.parse(text)?.message ?? message;
  } catch {}
  return { status: res.status, message };
}

export async function changedFiles(get, repo, number) {
  try {
    return await pullFiles(get, repo, number);
  } catch (e) {
    if (/3,000 files or more/.test(e.message)) return null;
    throw e;
  }
}

async function main() {
  const { REPO, HEAD_SHA: sha, PR_NUMBER } = process.env;
  const GH_TOKEN = githubToken();
  if (!REPO || !/^[0-9a-f]{40}$/.test(sha ?? '') || !/^\d+$/.test(PR_NUMBER ?? '')) {
    console.error('::error title=CI merge seal::ci-jobs-seal needs REPO, HEAD_SHA and PR_NUMBER');
    process.exit(1);
  }
  const get = (p) => api(p, GH_TOKEN);
  const v = await judgeWaitingOnGates({
    judge: () => verdicts({ get, REPO, sha, PR_NUMBER }),
    rerun: (step) => rerunStaleGates({ repo: REPO, step, get, post: (p) => apiPost(p, GH_TOKEN) }),
    wait: (step) => awaitGatesRerun({ repo: REPO, step, get }),
  });
  const all = [v.ci, v.money, v.model, v.rules, v.merged];
  for (const x of all) for (const l of x.lines) console.log(`${x.ok ? '✓' : '✖'} ${l}`);
  if (all.every((x) => x.ok)) return;
  for (const x of all)
    if (!x.ok) for (const l of x.lines) console.error(`::error title=${x.down ? 'judge down: Model check' : 'CI merge seal'}::${l}`);
  process.exit(1);
}

async function verdicts({ get, REPO, sha, PR_NUMBER }) {
  const event = 'pull_request';
  const runs = (await get(`/repos/${REPO}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=${event}&per_page=100`))?.workflow_runs;
  if (!Array.isArray(runs)) throw new Error(`ci.yml runs on ${sha}: not a list`);
  const run = ciRunFor(runs, { sha, event });
  const jobs = run ? await runJobs(`/repos/${REPO}/actions/runs/${run.id}/jobs?filter=latest`, get) : [];
  if (!Array.isArray(jobs)) throw new Error(`run ${run.id}'s jobs: not a list`);
  const files = await changedFiles(get, REPO, PR_NUMBER);
  const pull = await get(`/repos/${REPO}/pulls/${PR_NUMBER}`);
  const betaPull = isBetaPull({ headRef: pull?.head?.ref, headRepo: pull?.head?.repo?.full_name, repo: REPO });
  let tree = null;
  if (files && narrowCandidates(files).length)
    try {
      const { commitTree } = await import('./tooling-reach.mjs');
      tree = commitTree(fileURLToPath(new URL('../..', import.meta.url)), sha);
    } catch (e) {
      console.log(`the head's tree could not be read (${e.message.split('\n')[0]}): today's rules judge`);
    }
  let ci;
  try {
    ci = judgeCiJobs({ run, jobs, files, tree, betaPull });
  } finally {
    tree?.cleanup();
  }
  let money;
  if (process.env.PR_JOURNEYS === 'all' && (files === null || touchesMoney(files))) {
    const mruns = (
      await get(`/repos/${REPO}/actions/workflows/customer-money-browser.yml/runs?head_sha=${sha}&event=pull_request&per_page=100`)
    )?.workflow_runs;
    if (!Array.isArray(mruns)) throw new Error(`customer-money-browser.yml runs on ${sha}: not a list`);
    const newest = mruns.filter((r) => r?.head_sha === sha).sort((a, b) => b.id - a.id)[0];
    const mjobs = newest ? await runJobs(`/repos/${REPO}/actions/runs/${newest.id}/jobs?filter=latest`, get) : [];
    if (!Array.isArray(mjobs)) throw new Error(`run ${newest.id}'s jobs: not a list`);
    money = moneyVerdict({ runs: mruns, jobs: mjobs, files, sha });
  } else money = moneyVerdict({ runs: [], jobs: [], files, sha });
  let model;
  if (files === null || touchesModel(files)) {
    const xruns = (await get(`/repos/${REPO}/actions/workflows/model-check.yml/runs?head_sha=${sha}&event=pull_request&per_page=100`))
      ?.workflow_runs;
    if (!Array.isArray(xruns)) throw new Error(`model-check.yml runs on ${sha}: not a list`);
    const xnewest = xruns.filter((r) => r?.head_sha === sha).sort((a, b) => b.id - a.id)[0];
    const xjobs = xnewest ? await runJobs(`/repos/${REPO}/actions/runs/${xnewest.id}/jobs?filter=latest`, get) : [];
    if (!Array.isArray(xjobs)) throw new Error(`run ${xnewest.id}'s jobs: not a list`);
    model = modelVerdict({ runs: xruns, jobs: xjobs, files, sha });
  } else model = modelVerdict({ runs: [], jobs: [], files, sha });
  const rules = run
    ? (() => {
        const rules = watchedRules();
        return rulesVerdict({ run, jobs, rules, changes: ruleChanges({ since: rulesTakenAt(run), rules }) });
      })()
    : { ok: true, lines: [] };
  const merged = mergedVerdict({
    run,
    jobs,
    files,
    changes: run
      ? ruleChanges({ since: rulesTakenAt(run), rules: { atStart: [...MERGED_PATHS, RECORD_PATH], inTree: [] }, fetch: false })
      : [],
  });
  return { ci, money, model, rules, merged };
}

if (isEntry(import.meta.url)) {
  main().catch((e) => {
    console.error(`::error title=${titleFor(e.message, 'CI merge seal')}::${e.message}`);
    process.exit(1);
  });
}
