#!/usr/bin/env node
// The merge seal: main's own copy of this file says whether a pull request's newest commit may merge. It passes only when
//   1. CI ran every job the change needs, and none of its jobs is red;
//   2. the CI review didn't fail that commit, and passed it where the change needs a PASS (from the launch also for money and sign-in);
//   3. the browser walks it needs (journey-pick.mjs) are no redder than main's, and every step its title claims passes;
//   4. main hasn't changed a product file it changes since it was tested, nor, for money, sign-in and permissions, the code around it
//      (3 and 4 hold nothing until the launch: phase.mjs);
//   5. no workflow on it asks for the right to write checks, and the factory switch says run.
// The verdict is a check run of the seal's own GitHub App, the only one the branch rules accept, so nothing a pull request
// runs can post it. What can't be read fails.
// The browser checks of the app before this one, "Money rooms" and "Perp desk frame", were retired with its screens, before the launch and
// after it (project-state decision PR #5630), so no change needs them. What they held about amounts and about one press sending one order
// is held by the app's own tests, which run before every merge that reaches them: apps/customer/src/next/live/money/have.test.ts,
// next/ui/once.test.tsx and next/live/orders/orders.test.ts. A run that still has one of the two jobs is refused when it is red.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classify, reachesLook, SHARD_COUNT } from './ci-affected.mjs';
import { SEAL, SEAL_APP, switchProblem } from './factory-switch.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { claimedSteps, JOURNEY_DIR, journeyOf, journeysRun, pickWalks, WALK, walksIn } from './journey-pick.mjs';
import { downloadReport, isMainRun, journeysAt, JOURNEYS_PATH, judgeOwn, readReport } from './journey-verdict.mjs';
import { httpMessage } from './api-budget.mjs';
import { reachesModel } from './model-check.mjs';
import { building } from './phase.mjs';
import { runJobs } from './run-jobs.mjs';
import { flowsOf, STACK } from './critical-flows.mjs';
import { WORKFLOW_FILE } from './workflow-writes.mjs';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export { SEAL };
export const APP_ID = SEAL_APP;
const ACTIONS_APP = 15368; // GitHub Actions itself, whose check suites are the workflow runs
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const pass = (why) => ({ state: 'pass', why });
const waiting = (why) => ({ state: 'wait', why });
const fail = (why) => ({ state: 'fail', why });
const list = (items, n = 6) => `${items.slice(0, n).join('; ')}${items.length > n ? `; and ${items.length - n} more` : ''}`;
const newest = (runs) => [...(runs ?? [])].sort((a, b) => b.id - a.id)[0] ?? null;

// 1. CI

const GREEN = new Set(['success', 'skipped', 'neutral']);

// The jobs are read by name in both shapes: with the tooling tests as jobs of their own or as a step of the Doctrine gates, and
// with or without the jobs that only summed up the Rust and model ones (project-state decision PR #5549), and with types
// and build in one job or in three.
export function judgeCi({ run, jobs, files }) {
  if (!run) return waiting('CI has not started on this commit');
  if (run.status !== 'completed') return waiting('CI is still running');
  const results = new Map();
  for (const j of [...jobs].sort((a, b) => a.id - b.id)) results.set(j.name, j.conclusion);
  const red = [...results].filter(([, r]) => !GREEN.has(r)).map(([name, r]) => `${name} ended ${r}`);
  if (red.length) return fail(`CI: ${list(red)}`);
  const flags = files === null ? { full: true, rust: true } : classify(files);
  const need = ['Affected tests', 'Doctrine gates', 'Rules from main', 'Typecheck & build', 'Gitleaks', 'Dependency audit'];
  if (files === null || reachesModel(files, ROOT)) need.push('Model check');
  const names = [...results.keys()];
  // As many as the run itself was split into, so it can be split otherwise.
  const width = (kind) => Math.max(0, ...names.map((n) => Number(new RegExp(`^${kind} \\(\\d+/(\\d+)\\)$`).exec(n)?.[1] ?? 0)));
  for (let i = 1; i <= width('Tooling tests'); i++) need.push(`Tooling tests (${i}/${width('Tooling tests')})`);
  need.push(...names.filter((n) => n.startsWith('Typecheck & build (')));
  if (flags.rust) need.push('Rust (clippy & guards)');
  const ran = (pattern) => names.some((n) => pattern.test(n) && results.get(n) === 'success');
  const missing = need.filter((name) => results.get(name) !== 'success');
  const gates = newest(jobs.filter((j) => j.name === 'Doctrine gates'));
  if (!width('Tooling tests') && !gates?.steps?.some((s) => s.name === 'Tooling tests' && s.conclusion === 'success'))
    missing.push('Tooling tests');
  if (flags.rust && !ran(/^Rust \((?!clippy)/)) missing.push('Rust');
  if (flags.full) {
    // A change that takes tests out is split into fewer than main.
    const parts = width('Tests') || SHARD_COUNT || 1;
    for (let i = 1; i <= parts; i++) if (results.get(`Tests (${i}/${parts})`) !== 'success') missing.push(`Tests (${i}/${parts})`);
  } else if (flags.affected && !ran(/^Tests \(/)) missing.push('Tests');
  if (missing.length) return fail(`CI did not run what this change needs (${list(missing)}): merge main and push`);
  return pass('CI ran every job this change needs, all green');
}

// 2. The CI review

const REVIEW_JOB = 'CI review';
const TEST_PATH = /(^|\/)tests?\/|\.(test|spec|pw)\.[cm]?[jt]sx?$/;
// From the launch on these wait for its PASS too: whatever moves or signs money, lets somebody in, gives one of us a right, or
// puts a version on the real servers (project-state decision PR #5549 is the switch).
const REAL_MONEY = new RegExp(
  '^(?:' +
    [
      '(?:services|crates)/svc-(?:follow|get-paid|identity|money|onchain-desk|partner-desk|payout-desk|personal-pay|protocol|savings)/',
      'packages/(?:auth|exchange-contract|money-contract|onchain-desk-solidity|personal-pay-vault|real-money-lock|savings-pool|spendable)/',
      'packages/(?:get-paid|partner-desk|payout-desk|personal-pay|savings)-contract/',
      'crates/trade-signer/',
      'tooling/host/',
    ].join('|') +
    ')',
);
const needsPassAtLaunch = (f) => !f.endsWith('.md') && (REAL_MONEY.test(f) || needsCare(f));
export function needsReviewPass(files, early = building) {
  if (!files?.length) return 'its files could not be listed whole';
  const gate = gateFilesTouched(files)[0];
  if (gate) return `it changes ${gate.file}`;
  const journey = files.find((f) => WALK.test(f));
  if (journey) return `it changes the journey test ${journey}`;
  const room = files.find((f) => reachesLook([f]) && !TEST_PATH.test(f));
  if (room) return `it changes the customer screens (${room})`;
  const guarded = early ? undefined : files.find(needsPassAtLaunch);
  return guarded ? `it changes what guards money or sign-in (${guarded})` : null;
}

// `attempts`: the jobs of every attempt of every review run on this commit. One FAIL stands, whatever a re-run says.
export function judgeReview({ attempts, files, early = building }) {
  const jobs = attempts.flat().filter((j) => j?.name === REVIEW_JOB && j.conclusion !== 'skipped');
  const verdictOf = (j) => (j.steps ?? []).find((s) => s?.name === 'Verdict')?.conclusion;
  if (jobs.some((j) => verdictOf(j) === 'failure')) return fail('the CI review found a blocking fault: fix it and push');
  if (jobs.some((j) => verdictOf(j) === 'success')) return pass('the CI review passed this commit');
  if (jobs.some((j) => j.status !== 'completed')) return waiting('the CI review is still running');
  const why = needsReviewPass(files, early);
  if (why) return waiting(`this change needs the CI review's PASS (${why}), and it has given no verdict yet`);
  return jobs.length
    ? pass('the CI review gave no verdict, and this change does not need its PASS')
    : waiting('the CI review has not started');
}

// 3. The browser walks

// The walk files a report holds a result of. `ran` leaves out a file whose tests carry no step number and failed.
const filesRun = (report) => new Set([...(report.ran ?? []), ...(report.stepless ?? []).map((t) => t.file)]);

// The failing tests that carry no step number, which the verdict on steps never sees.
export const steplessReds = (report, files) =>
  (report.stepless ?? [])
    .filter((t) => files.includes(t.file) && ['failed', 'skipped'].includes(t.state))
    .map(({ file, title, state, why }) => ({
      step: `${[...journeysRun([file])][0]}#test ${file} › ${title}`,
      why: why || state,
      money: true,
      kind: state,
    }));

// A step red here that main's own run has red in the same way is main's: this change adds no failure of its own
// (project-state decision PR #4578). `mainRed`: main's own reds, step to state. That doesn't excuse a step whose entry on the
// launch list this change edits.
export function judgeJourneys({ picked, claimed, run, report, red, mainRed = new Map(), edited = new Set() }) {
  if (!picked.length && !claimed.length) return pass('it waits for no walk: main runs every one after the merge');
  if (!run) return waiting('its browser walks have not started on this commit');
  if (run.status !== 'completed') return waiting('its browser walks are still running');
  if (!report) return fail('the journeys run ended with no report: re-run its failed jobs');
  const ran = filesRun(report);
  const notRun = picked.filter((f) => !ran.has(f));
  if (notRun.length) return fail(`the journeys run left out ${list(notRun)}: re-run all its jobs`);
  const unproven = claimed.filter((s) => !['passed', 'flaky'].includes(report.states[s]));
  if (unproven.length)
    return fail(
      `the title says ${list(unproven)} work, and they don't pass here: fix them, or name them on a \`Left-or-replaced:\` line of the body`,
    );
  const onMain = (x) => mainRed.has(x.step) && mainRed.get(x.step) === x.kind;
  const own = red.filter((x) => edited.has(x.step) || !onMain(x));
  if (own.length) return fail(`journey steps it breaks: ${list(own.map((x) => `${x.step} (${x.why})`))}`);
  return pass(`its ${picked.length} walk(s) add no failure${red.length ? `; ${red.length} red step(s) are main's own` : ''}`);
}

// 4. Main since it was tested. A finished change is checked once, and again only when main changed a product file it changes
// too (the owner, 22 Dec 2026, project-state#5338). For money, sign-in and permissions, also when main moved in the same service,
// crate, package or room.

const NOT_RUN = /\.md$|\/(?:tests?|__tests__|fixtures|stories)\/|\.(?:test|spec|compare)\.[cm]?[jt]sx?$/;
const runs = (f) => /^(?:services|crates|packages|apps)\//.test(f) && (WALK.test(f) || !NOT_RUN.test(f));
const MONEY = /^(?:(?:services|crates)\/svc-(?:bank|ledger|p2p|pay|tax|token|trade)|packages\/(?:ledger-client|money-math))\//;
const needsCare = (f) => MONEY.test(f) || flowsOf([f]).some(({ flow }) => flow !== STACK);
const AREA = /^(?:(?:services|crates)\/([a-z0-9-]+)|(packages\/[a-z0-9-]+)|(apps\/customer\/src\/features\/[^/]+))\//;
export function areas(files) {
  const out = new Set();
  for (const f of files.filter(runs)) {
    const m = AREA.exec(f);
    if (m) out.add(m[1] ?? m[2] ?? m[3]);
    else if (f.startsWith('apps/')) out.add(f);
  }
  return out;
}

export const COMPARE_FILES_MAX = 300;
// What changed since two commits parted. GitHub lists at most 300 files of a comparison, so after a big clean-up the two
// whole trees are read instead: otherwise every waiting pull request would have to start again.
export async function changedSince({ repo, base, head, get }) {
  const c = await get(`/repos/${repo}/compare/${base}...${head}?per_page=1`);
  if (!Array.isArray(c?.files) || !Number.isInteger(c.ahead_by)) throw new Error(`${base}...${head} could not be compared`);
  if (c.files.length < COMPARE_FILES_MAX) return c;
  const tree = async (ref) => {
    const t = await get(`/repos/${repo}/git/trees/${ref}?recursive=1`);
    if (t?.truncated !== false || !Array.isArray(t.tree)) throw new Error(`the files at ${ref} could not be listed whole`);
    return new Map(t.tree.filter((e) => e.type !== 'tree').map((e) => [e.path, `${e.mode} ${e.sha}`]));
  };
  const [was, is] = await Promise.all([tree(c.merge_base_commit.sha), tree(head)]);
  const paths = [...new Set([...was.keys(), ...is.keys()])].filter((p) => was.get(p) !== is.get(p));
  return { ...c, files: paths.map((filename) => ({ filename })) };
}

export async function judgeStaleMain({ head, files, compare, early = building }) {
  if (early) return pass('until the launch only a conflict git reports sends a change round again');
  const mine = files?.filter(runs);
  if (mine && !mine.length) return pass('it changes no code that main could have moved under');
  const since = await compare(head, 'main');
  if (since.ahead_by === 0) return pass('it holds the newest main');
  if (!mine) return fail('main moved since this commit was tested, and the files of this change could not be listed: merge main and push');
  const theirs = pathsOf(since.files).filter(runs);
  const near = areas(mine.filter(needsCare));
  const crossed = [...new Set([...mine.filter((f) => theirs.includes(f)), ...[...areas(theirs)].filter((a) => near.has(a))])];
  if (!crossed.length) return pass(`main moved ${since.ahead_by} commit(s), none in what this change waits for`);
  return fail(`main moved in ${list(crossed, 3)} since this commit was tested: merge main and push`);
}

// Reading GitHub

export const pathsOf = (files) => files.flatMap((f) => (f.previous_filename ? [f.filename, f.previous_filename] : [f.filename]));

export function reader(repo, token) {
  const ask = async (path, accept = 'application/vnd.github+json') => {
    const res = await githubFetch(path, { headers: { authorization: `Bearer ${token}`, accept } });
    if (!res.ok) throw new Error(httpMessage(path, res));
    return res;
  };
  const get = async (path) => (await ask(path)).json();
  return {
    get,
    text: async (path, ref) => (await ask(`/repos/${repo}/contents/${path}?ref=${ref}`, 'application/vnd.github.raw+json')).text(),
    compare: (base, head) => changedSince({ repo, base, head, get }),
    holds: async (sha, ancestor) =>
      ['ahead', 'identical'].includes((await get(`/repos/${repo}/compare/${ancestor}...${sha}?per_page=1`)).status),
    // Every changed path, or null when GitHub can't list them whole.
    files: async (number) => {
      const all = [];
      for (let page = 1; page <= 30; page++) {
        const got = await get(`/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`);
        all.push(...got);
        if (got.length < 100) return pathsOf(all);
      }
      return null;
    },
    runs: async (workflow, sha, event) =>
      (await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&event=${event}&per_page=100`)).workflow_runs,
    jobs: async (run, attempt) => {
      const jobs = await runJobs(`/repos/${repo}/actions/runs/${run.id}/${attempt ? `attempts/${attempt}/jobs` : 'jobs'}`, get);
      if (!jobs) throw new Error(`run ${run.id}: its jobs could not be read`);
      return jobs;
    },
  };
}

const MAIN_RUNS_READ = 10;
// Main's run this commit is judged against: the newest finished one in its history, and only when there is none the
// newest of all. A run that lost a shard with one of `journeys` in it is passed over.
export async function mainReference({ repo, head, journeys, io, download = downloadReport }) {
  const { workflow_runs } = await io.get(
    `/repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&per_page=30`,
  );
  const done = workflow_runs.filter((r) => isMainRun(r, repo) && ['success', 'failure'].includes(r.conclusion)).slice(0, MAIN_RUNS_READ);
  const read = (r) => {
    const raw = download(repo, r.id, 'report.json', true);
    const report = raw && readReport(raw);
    const ran = report && journeysRun(filesRun(report));
    return report && [...journeys].every((j) => ran.has(j)) ? report : null;
  };
  const inHistory = [];
  for (const r of done) if (await io.holds(head, r.head_sha)) inHistory.push(r);
  for (const r of [...inHistory, ...done]) {
    const main = read(r);
    if (main) return main;
  }
  return null;
}

// The reds of main's own run that a change can share: a step that failed or was skipped there. One its report doesn't
// name proves nothing about main.
export const redsOnMain = (red) => new Map(red.filter((x) => ['failed', 'skipped'].includes(x.kind)).map((x) => [x.step, x.kind]));

// The steps whose entry one launch list has and the other hasn't, or has in other words.
export function editedEntries(mine, theirs) {
  const [a, b] = [mine, theirs].map((l) => new Map(l.flatMap((j) => j.steps.map((st) => [`${j.id}#${st.n}`, JSON.stringify(st)]))));
  return new Set([...a.keys(), ...b.keys()].filter((step) => a.get(step) !== b.get(step)));
}

async function readJourneys({ repo, pull, files, io, journeys, early = building }) {
  if (early) return judgeJourneys({ picked: [], claimed: [] });
  journeys ??= journeysAt(ROOT);
  const head = pull.head.sha;
  const walks = await io.get(`/repos/${repo}/git/trees/${head}:${encodeURIComponent(JOURNEY_DIR.slice(0, -1))}`);
  if (walks.truncated !== false) throw new Error('the walks at this commit could not be listed whole');
  const picked = pickWalks({ files, title: pull.title, body: pull.body, here: walksIn(walks.tree.map((e) => e.path)), early });
  const claimed = claimedSteps(pull, { early });
  if (!picked.length && !claimed.length) return judgeJourneys({ picked, claimed });
  const run = newest(await io.runs('real-app-journeys.yml', head, 'pull_request'));
  const raw = run?.status === 'completed' ? downloadReport(repo, run.id, 'report.json', true) : null;
  if (!raw) return judgeJourneys({ picked, claimed, run, report: null });
  const report = readReport(raw);
  // A change to the launch list is read at this commit too: a step it adds must pass here, and one it marks as money is money.
  const changesList = files === null || files.includes(JOURNEYS_PATH);
  const headJourneys = changesList ? JSON.parse(await io.text(JOURNEYS_PATH, head)) : journeys;
  const judged = (newest, over = {}) => [...judgeOwn({ newest, journeys, target: newest.ran, ...over }), ...steplessReds(newest, picked)];
  const red = judged(report, { headJourneys });
  const reds = new Set(red.map((x) => journeyOf(x.step)));
  const main = reds.size ? await mainReference({ repo, head, journeys: reds, io }) : null;
  const mainRed = main ? redsOnMain(judged(main)) : new Map();
  return judgeJourneys({ picked, claimed, run, report, red, mainRed, edited: editedEntries(headJourneys, journeys) });
}

const REVIEW_JOBS_CONCURRENCY = 4;
async function mapLimit(items, limit, fn) {
  const out = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

const LIST_WAITS_MS = [5_000, 10_000, 20_000, 30_000];
// GitHub's list of runs can be empty for a moment. The seal's own run is only ever run again because a run it reads has finished, so an
// empty list can't be right then, and nothing would ask a third time: the change waited for ever (#19605). One that stays empty still waits.
export async function listed(read, { again = Number(process.env.GITHUB_RUN_ATTEMPT) > 1, waits = LIST_WAITS_MS, sleep = pause } = {}) {
  let runs = await read();
  for (const ms of again ? waits : []) {
    if (runs.length) break;
    await sleep(ms);
    runs = await read();
  }
  return runs;
}

export async function judgePull({ repo, pull, io, token, again, switchCheck = () => switchProblem({ repo, token }) }) {
  const sha = pull.head.sha;
  const filesP = io.files(pull.number);
  const ciDataP = listed(() => io.runs('ci.yml', sha, 'pull_request'), { again }).then(async (runs) => {
    const run = newest(runs);
    return { run, jobs: run?.status === 'completed' ? await io.jobs(run) : [] };
  });
  const reviewRunsP = listed(() => io.runs('ci-review.yml', sha, 'pull_request_target'), { again });
  const reviewAttemptsP = reviewRunsP.then((runs) => {
    const pairs = runs.flatMap((run) => Array.from({ length: run.run_attempt ?? 1 }, (_, i) => [run, i + 1]));
    return mapLimit(pairs, REVIEW_JOBS_CONCURRENCY, ([run, attempt]) => io.jobs(run, attempt));
  });
  ciDataP.catch(() => {});
  reviewAttemptsP.catch(() => {});
  const files = await filesP;
  const ci = async () => {
    const { run, jobs } = await ciDataP;
    return judgeCi({ run, jobs, files });
  };
  const review = async () => judgeReview({ attempts: await reviewAttemptsP, files });
  const factory = async () => {
    const paused = await switchCheck();
    return paused ? fail(`${paused.title}: ${paused.why}`) : pass('the factory switch says run');
  };
  // A workflow that may write checks could forge the ones the branch rules read by name.
  const workflows = async () => {
    if (files && !files.some((f) => WORKFLOW_FILE.test(f))) return pass('it changes no workflow');
    try {
      execFileSync(process.execPath, [`${ROOT}tooling/ci/workflow-writes.mjs`, '--seal'], {
        cwd: ROOT,
        env: { ...process.env, REPO: repo, HEAD_SHA: sha, PR_NUMBER: String(pull.number) },
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      return pass('no workflow on it may write checks or statuses');
    } catch {
      return fail('a workflow file on it asks for the right to write checks or statuses, or could not be read (the log names it)');
    }
  };
  const parts = [
    ci,
    review,
    workflows,
    () => readJourneys({ repo, pull, files, io }),
    () => judgeStaleMain({ head: sha, files, compare: io.compare }),
  ];
  const ask = (judge) => judge().catch((e) => fail(`it could not be judged, so it does not pass (${e.message})`));
  const out = await Promise.all(parts.map(ask));
  // Read last: a pause that comes while the rest is judged still holds.
  out.push(await ask(factory));
  const read = await Promise.all([ciDataP.then(({ run }) => run), reviewRunsP]).then(
    (runs) => runs.flat().filter(Boolean),
    () => [],
  );
  const ended = (run) => run.status === 'completed';
  return {
    state: ['fail', 'wait'].find((s) => out.some((v) => v.state === s)) ?? 'pass',
    parts: out,
    counted: read.filter(ended).map((run) => `${run.id}.${run.run_attempt ?? 1}`),
    running: read.filter((run) => !ended(run)).map((run) => run.check_suite_id),
  };
}

const STAY_MS = 20 * 60_000;
const LOOK_MS = 2_000;
const LOOKS_WITH_NOTHING_RUNNING = 3;
// A verdict that only waits is given again by the same machine, as soon as CI or the review has ended. Before, their end started a machine
// that asked for another one, and the seal came 23 seconds after the last job (the middle of 40 pull requests, 27 December 2026).
// Whatever this one leaves waiting, seal-again.yml still asks for. `judge(round)` answers with a state and the check suites still running.
export async function stay({ judge, suites, now = Date.now, sleep = pause }) {
  const until = now() + STAY_MS;
  let idle = 0;
  for (let round = 1; ; round++) {
    const { state, running = [] } = await judge(round);
    if (state !== 'wait') return state;
    if (!running.length && ++idle > LOOKS_WITH_NOTHING_RUNNING) return state;
    for (let ended = false; !ended;) {
      await sleep(LOOK_MS);
      if (now() > until) return state;
      if (!running.length) break;
      const there = await suites().catch(() => null);
      if (!there) return state;
      ended = there.some((suite) => suite.status === 'completed' && running.includes(suite.id));
    }
  }
}

// Writing the verdict

const MARK = { pass: '✓', wait: '…', fail: '✖' };
export const linesOf = (verdict) => verdict.parts.map((v) => `${MARK[v.state]} ${v.why}`);
const TITLE = { pass: 'It may merge', wait: 'Waiting', fail: 'It may not merge yet' };

export async function post({ repo, sha, verdict, runUrl, call }) {
  const body = {
    ...(verdict.state === 'wait'
      ? { status: 'in_progress' }
      : { status: 'completed', conclusion: verdict.state === 'pass' ? 'success' : 'failure' }),
    details_url: runUrl,
    // The finished runs it was judged with, so that seal-again.yml doesn't ask for the same once more.
    external_id: (verdict.counted ?? []).join(' '),
    output: { title: TITLE[verdict.state], summary: linesOf(verdict).join('\n\n') },
  };
  const { check_runs } = await call(
    'GET',
    `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(SEAL)}&app_id=${APP_ID}&filter=latest`,
  );
  const open = newest(check_runs.filter((c) => c.status !== 'completed'));
  if (open) return call('PATCH', `/repos/${repo}/check-runs/${open.id}`, body);
  return call('POST', `/repos/${repo}/check-runs`, { name: SEAL, head_sha: sha, ...body });
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_EVENT_PATH, APP_TOKEN, RUN_URL } = process.env;
  const event = GITHUB_EVENT_PATH && !process.argv[2] ? JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8')) : {};
  const token = githubToken();
  const io = reader(repo, token);
  // `merge-seal.mjs <number>` only prints the verdict.
  const number = process.argv[2] ?? event.pull_request?.number;
  if (!number) throw new Error('no pull request was given');
  const call = async (method, path, body) => {
    const res = await githubFetch(path, {
      method,
      headers: { authorization: `Bearer ${APP_TOKEN}`, accept: 'application/vnd.github+json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
    return res.json();
  };
  let sha;
  const judge = async (round) => {
    const pull = await io.get(`/repos/${repo}/pulls/${number}`);
    if (pull.state !== 'open' || pull.draft || pull.base.ref !== 'main' || pull.head.repo?.full_name !== repo) {
      console.log(`#${number}: not an open pull request of this repository into main, or a draft; no seal`);
      return {};
    }
    if (round === 1) sha = pull.head.sha;
    if (pull.head.sha !== sha) {
      console.log(`#${number}: a newer commit has a seal of its own`);
      return {};
    }
    const verdict = await judgePull({ repo, pull, io, token, again: round > 1 || undefined });
    console.log(`#${number} ${sha.slice(0, 10)}: ${TITLE[verdict.state]}\n${linesOf(verdict).join('\n')}`);
    if (APP_TOKEN) await post({ repo, sha, verdict, runUrl: RUN_URL, call });
    return verdict;
  };
  if (!APP_TOKEN) return void (await judge(1));
  // Read with the App's own hourly budget: the workflow's is shared by everything that runs in this repository. An unchanged answer costs none.
  let last = { etag: '', check_suites: [] };
  const suites = async () => {
    const path = `/repos/${repo}/commits/${sha}/check-suites?app_id=${ACTIONS_APP}&per_page=100`;
    const res = await githubFetch(path, { headers: { authorization: `Bearer ${APP_TOKEN}`, 'if-none-match': last.etag } });
    if (res.status === 304) return last.check_suites;
    if (!res.ok) throw new Error(httpMessage(path, res));
    last = { etag: res.headers.get('etag') ?? '', ...(await res.json()) };
    return last.check_suites;
  };
  const state = await stay({ judge, suites });
  if (state && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `state=${state}\n`);
}

if (isEntry(import.meta.url))
  main().catch((e) => {
    console.error(`::error title=${SEAL}::${e.message}`);
    process.exit(1);
  });
