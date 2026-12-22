#!/usr/bin/env node
// The merge seal: main's own copy of this file says whether a pull request's newest commit may merge. It passes only when
//   1. CI ran every job the change needs, and none of its jobs is red;
//   2. the CI review didn't fail that commit, and passed it where the change needs a PASS;
//   3. the browser walks it needs (journey-pick.mjs) are no redder than main's, and every step its title claims passes;
//   4. main hasn't changed a product file it changes since it was tested, nor, for money, sign-in and permissions, the code around it;
//   5. no workflow on it asks for the right to write checks, and the factory switch says run.
// The verdict is a check run of the seal's own GitHub App, the only one the branch rules accept, so nothing a pull request
// runs can post it. What can't be read fails.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { classify, reachesLook, reachesMoneyScreens, SHARD_COUNT } from './ci-affected.mjs';
import { AUTO_REVERT_AUTHOR, AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { switchProblem } from './factory-switch.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { claimedSteps, JOURNEY_DIR, JOURNEY_TEST, journeyOf, journeysRun, pickWalks, walksIn } from './journey-pick.mjs';
import {
  BASELINE_PATH,
  downloadReport,
  fetchInputs,
  isMainRun,
  judgeOwn,
  moneySteps,
  provenAt,
  readReport,
  rootInputs,
  testKey,
} from './journey-verdict.mjs';
import { httpMessage } from './api-budget.mjs';
import { runJobs } from './run-jobs.mjs';
import { flowsOf, STACK } from './critical-flows.mjs';
import { WORKFLOW_FILE } from './workflow-writes.mjs';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const SEAL = 'CI merge seal';
export const APP_ID = 6023382;
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const JOURNEYS_PATH = 'docs/roadmap/journeys.json';
const SHA40 = /^[0-9a-f]{40}$/;

const pass = (why) => ({ state: 'pass', why });
const waiting = (why) => ({ state: 'wait', why });
const fail = (why) => ({ state: 'fail', why });
const list = (items, n = 6) => `${items.slice(0, n).join('; ')}${items.length > n ? `; and ${items.length - n} more` : ''}`;
const newest = (runs) => [...(runs ?? [])].sort((a, b) => b.id - a.id)[0] ?? null;

// 1. CI

const GREEN = new Set(['success', 'skipped', 'neutral']);
export const TOOLING_SHARDS = 4;

export function judgeCi({ run, jobs, files }) {
  if (!run) return waiting('CI has not started on this commit');
  if (run.status !== 'completed') return waiting('CI is still running');
  const results = new Map();
  for (const j of [...jobs].sort((a, b) => a.id - b.id)) results.set(j.name, j.conclusion);
  const red = [...results].filter(([, r]) => !GREEN.has(r)).map(([name, r]) => `${name} ended ${r}`);
  if (red.length) return fail(`CI: ${list(red)}`);
  const flags = files === null ? { full: true, rust: true } : classify(files);
  const need = ['Affected tests', 'Doctrine gates', 'Rules from main', 'Typecheck & build', 'Gitleaks', 'Dependency audit'];
  need.push('Model check', 'Money browser checks');
  for (let i = 1; i <= TOOLING_SHARDS; i++) need.push(`Tooling tests (${i}/${TOOLING_SHARDS})`);
  if (flags.rust) need.push('Rust');
  const names = [...results.keys()];
  const ran = (pattern) => names.some((n) => pattern.test(n) && results.get(n) === 'success');
  const missing = need.filter((name) => results.get(name) !== 'success');
  if (flags.full) {
    const width = Math.max(SHARD_COUNT, ...names.map((n) => Number(/^Tests \(\d+\/(\d+)\)$/.exec(n)?.[1] ?? 0)));
    for (let i = 1; i <= width; i++) if (results.get(`Tests (${i}/${width})`) !== 'success') missing.push(`Tests (${i}/${width})`);
  } else if (flags.affected && !ran(/^Tests \(/)) missing.push('Tests');
  if ((files === null || reachesLook(files)) && !ran(/^Look\b/)) missing.push('Look');
  if ((files === null || reachesMoneyScreens(files)) && !ran(/^Money rooms \(/)) missing.push('Money rooms');
  if (missing.length) return fail(`CI did not run what this change needs (${list(missing)}): merge main and push`);
  return pass('CI ran every job this change needs, all green');
}

// 2. The CI review

const REVIEW_JOB = 'CI review';
const TEST_PATH = /(^|\/)tests?\/|\.(test|spec|pw)\.[cm]?[jt]sx?$/;
export function needsReviewPass(files) {
  if (!files?.length) return 'its files could not be listed whole';
  const gate = gateFilesTouched(files)[0];
  if (gate) return `it changes ${gate.file}`;
  const journey = files.find((f) => JOURNEY_TEST.test(f));
  if (journey) return `it changes the journey test ${journey}`;
  const room = files.find((f) => reachesLook([f]) && !TEST_PATH.test(f));
  return room ? `it changes the customer screens (${room})` : null;
}

// `attempts`: the jobs of every attempt of every review run on this commit. One FAIL stands, whatever a re-run says.
export function judgeReview({ attempts, files }) {
  const jobs = attempts.flat().filter((j) => j?.name === REVIEW_JOB && j.conclusion !== 'skipped');
  const verdictOf = (j) => (j.steps ?? []).find((s) => s?.name === 'Verdict')?.conclusion;
  if (jobs.some((j) => verdictOf(j) === 'failure')) return fail('the CI review found a blocking fault: fix it and push');
  if (jobs.some((j) => verdictOf(j) === 'success')) return pass('the CI review passed this commit');
  if (jobs.some((j) => j.status !== 'completed')) return waiting('the CI review is still running');
  const why = needsReviewPass(files);
  if (why) return waiting(`this change needs the CI review's PASS (${why}), and it has given no verdict yet`);
  return jobs.length
    ? pass('the CI review gave no verdict, and this change does not need its PASS')
    : waiting('the CI review has not started');
}

// 3. The browser walks

// The walk files a report holds a result of. `ran` leaves out a file whose tests carry no step number and failed.
const filesRun = (report) => new Set([...(report.ran ?? []), ...Object.keys(report.runTests ?? {})]);

// The failing tests that carry no step number, which the verdict on steps never sees.
export const steplessReds = (report, files) =>
  files.flatMap((file) =>
    Object.entries(report.runTests?.[file] ?? {})
      .filter(([, result]) => result !== 'passed')
      .map(([title, { status, first }]) => {
        const kind = status === 'skipped' ? 'skipped' : 'failed';
        return { step: testKey(file, title), why: first || status, money: true, kind };
      }),
  );

// A step red here that main's own run has red in the same way is main's: this change adds no failure of its own
// (project-state decision PR #4578). `mainRed`: main's own reds, step to state. A step main set aside as flaky holds
// nobody else either, money steps excepted (decision PR #5008). Neither excuses a step whose entry in the list of
// unbuilt steps this change edits.
export function judgeJourneys({
  picked,
  claimed,
  run,
  report,
  red,
  mainRed = new Map(),
  edited = new Set(),
  aside = new Set(),
  changed = new Set(),
}) {
  if (!picked.length && !claimed.length) return pass('it touches no critical flow, so every walk runs on main after the merge');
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
  const flaky = (x) => !x.money && x.kind === 'failed' && aside.has(x.step) && !changed.has(journeyOf(x.step));
  const own = red.filter((x) => edited.has(x.step) || !(onMain(x) || flaky(x)));
  if (own.length) return fail(`journey steps it breaks: ${list(own.map((x) => `${x.step} (${x.why})`))}`);
  return pass(`its ${picked.length} walk(s) add no failure${red.length ? `; ${red.length} red step(s) are main's own` : ''}`);
}

// 4. Main since it was tested. A finished change is checked once, and again only when main changed a product file it changes
// too (Nino, 22 Dec 2026, project-state#5338). For money, sign-in and permissions, also when main moved in the same service,
// crate, package or room.

const NOT_RUN = /\.md$|\/(?:tests?|__tests__|fixtures|stories)\/|\.(?:test|spec|compare)\.[cm]?[jt]sx?$/;
const runs = (f) => /^(?:services|crates|packages|apps)\//.test(f) && (JOURNEY_TEST.test(f) || !NOT_RUN.test(f));
const MONEY = /^(?:(?:services|crates)\/svc-(?:bank|ledger|matching|p2p|pay|tax|token|trade)|packages\/(?:ledger-client|money-math))\//;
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

export async function judgeStaleMain({ head, files, compare }) {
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

// An automatic revert puts files back as main held them, so main's own run after the merge is its proof. It is one only
// when it undoes that whole commit, nothing else, and main hasn't touched the same files since.
export async function pureRevert({ pull, files, repo, get, compare }) {
  const short = AUTO_REVERT_BRANCH.exec(pull.head.ref)?.[1];
  if (!short || pull.user?.login !== AUTO_REVERT_AUTHOR || pull.user?.type !== 'Bot' || !files) return null;
  const commits = await get(`/repos/${repo}/pulls/${pull.number}/commits?per_page=2`);
  const sha = commits.length === 1 && /^This reverts commit ([0-9a-f]{40})\.$/m.exec(commits[0].commit.message)?.[1];
  if (!sha || !sha.startsWith(short)) return null;
  const culprit = await get(`/repos/${repo}/commits/${sha}?per_page=300`);
  if (culprit.parents.length !== 1 || !culprit.files?.length || culprit.files.length >= COMPARE_FILES_MAX) return null;
  const undone = new Set(pathsOf(culprit.files));
  if (undone.size !== new Set(files).size || files.some((f) => !undone.has(f))) return null;
  const touched = async (from, to) => pathsOf((await compare(from, to)).files).some((f) => undone.has(f));
  if ((await touched(sha, 'main')) || (await touched(culprit.parents[0].sha, pull.head.sha))) return null;
  return pass(`it only undoes ${sha.slice(0, 10)}, so main's own journeys run after the merge judges it`);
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
// newest of all. A run that lost a shard with one of `journeys` in it is passed over. `aside`: what main's newest list
// sets aside.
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
  let main = null;
  for (const r of [...inHistory, ...done]) if ((main = read(r))) break;
  let aside = [];
  for (const r of done) {
    const list = download(repo, r.id, 'set-aside.json', true);
    if (list?.ref !== 'refs/heads/main' || list.incomplete) continue;
    aside = list.steps;
    break;
  }
  return { main, aside };
}

// The reds of main's own run that a change can share: a step that failed or was skipped there. One its report doesn't
// name proves nothing about main.
export const redsOnMain = (red) => new Map(red.filter((x) => ['failed', 'skipped'].includes(x.kind)).map((x) => [x.step, x.kind]));

// The steps whose entry one list of unbuilt steps has and the other hasn't, or has in other words.
export function editedEntries(mine, theirs) {
  const [a, b] = [mine, theirs].map((l) => new Map(l.steps.map((e) => [e.step, JSON.stringify(e)])));
  return new Set([...a.keys(), ...b.keys()].filter((step) => a.get(step) !== b.get(step)));
}

async function readJourneys({ repo, pull, files, io, inputs = rootInputs(ROOT) }) {
  const head = pull.head.sha;
  const walks = await io.get(`/repos/${repo}/git/trees/${head}:${encodeURIComponent(JOURNEY_DIR.slice(0, -1))}`);
  if (walks.truncated !== false) throw new Error('the walks at this commit could not be listed whole');
  const picked = pickWalks({ files, title: pull.title, body: pull.body, here: walksIn(walks.tree.map((e) => e.path)) });
  const claimed = claimedSteps(pull);
  if (!picked.length && !claimed.length) return judgeJourneys({ picked, claimed });
  const run = newest(await io.runs('real-app-journeys.yml', head, 'pull_request'));
  const raw = run?.status === 'completed' ? downloadReport(repo, run.id, 'report.json', true) : null;
  if (!raw) return judgeJourneys({ picked, claimed, run, report: null });
  const report = readReport(raw);
  const { baseline, money } = inputs;
  // A change to the list of unbuilt steps, or to the steps themselves, is read at this commit too: a step that a stricter
  // test now fails may join the list, and one that is money there is money here.
  const changesList = files === null || files.some((f) => f === BASELINE_PATH || f === JOURNEYS_PATH);
  const at = async (path) => JSON.parse(await io.text(path, head));
  const own = changesList ? { headMoney: moneySteps(await at(JOURNEYS_PATH)), headBaseline: await at(BASELINE_PATH) } : {};
  const shared = { proven: provenAt(ROOT), money, baseline, issues: fetchInputs({ repo, baseline, issuesOnly: true }).issues };
  const judged = (newest, over = {}) => [
    ...judgeOwn({ ...shared, newest, target: new Set(newest.ran), listed: Object.keys(over.headMoney ?? money), ...over }).red,
    ...steplessReds(newest, picked),
  ];
  const red = judged(report, own);
  const journeys = new Set(red.map((x) => journeyOf(x.step)).filter((j) => j !== '(input)'));
  const { main, aside: list } = journeys.size ? await mainReference({ repo, head, journeys, io }) : { main: null, aside: [] };
  const aside = new Set(list.filter((e) => e.active && Date.parse(e.until) > Date.now()).map((e) => e.step));
  const changed = new Set((files ?? []).map((f) => JOURNEY_TEST.exec(f)?.[1]).filter(Boolean));
  const mainRed = main ? redsOnMain(judged(main)) : new Map();
  const edited = own.headBaseline ? editedEntries(own.headBaseline, baseline) : new Set();
  return judgeJourneys({ picked, claimed, run, report, red, mainRed, edited, aside, changed });
}

export async function judgePull({ repo, pull, io, token }) {
  const sha = pull.head.sha;
  const files = await io.files(pull.number);
  const ci = async () => {
    const run = newest(await io.runs('ci.yml', sha, 'pull_request'));
    return judgeCi({ run, jobs: run?.status === 'completed' ? await io.jobs(run) : [], files });
  };
  const review = async () => {
    const attempts = [];
    for (const run of await io.runs('ci-review.yml', sha, 'pull_request_target'))
      for (let n = 1; n <= (run.run_attempt ?? 1); n++) attempts.push(await io.jobs(run, n));
    return judgeReview({ attempts, files });
  };
  const factory = async () => {
    const paused = await switchProblem({ repo, token });
    return paused ? fail(`${paused.title}: ${paused.why}`) : pass('the factory switch says run');
  };
  const revert = await pureRevert({ pull, files, repo, get: io.get, compare: io.compare });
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
  const parts = [ci, review, workflows];
  if (revert) parts.push(async () => revert);
  else
    parts.push(
      () => readJourneys({ repo, pull, files, io }),
      () => judgeStaleMain({ head: sha, files, compare: io.compare }),
    );
  const ask = (judge) => judge().catch((e) => fail(`it could not be judged, so it does not pass (${e.message})`));
  const out = await Promise.all(parts.map(ask));
  // Read last: a pause that comes while the rest is judged still holds.
  out.push(await ask(factory));
  return { state: ['fail', 'wait'].find((s) => out.some((v) => v.state === s)) ?? 'pass', parts: out };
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
  const sha = event.workflow_run?.head_sha;
  if (!number && !SHA40.test(sha ?? '')) throw new Error('neither a pull request nor a commit was given');
  const pulls = number ? [{ number }] : await io.get(`/repos/${repo}/commits/${sha}/pulls?per_page=100`);
  for (const { number } of pulls) {
    const pull = await io.get(`/repos/${repo}/pulls/${number}`);
    if (pull.state !== 'open' || pull.draft || pull.base.ref !== 'main' || pull.head.repo?.full_name !== repo) {
      console.log(`#${number}: not an open pull request of this repository into main, or a draft; no seal`);
      continue;
    }
    const verdict = await judgePull({ repo, pull, io, token });
    console.log(`#${number} ${pull.head.sha.slice(0, 10)}: ${TITLE[verdict.state]}\n${linesOf(verdict).join('\n')}`);
    if (!APP_TOKEN) continue;
    const call = async (method, path, body) => {
      const res = await githubFetch(path, {
        method,
        headers: { authorization: `Bearer ${APP_TOKEN}`, accept: 'application/vnd.github+json' },
        body: body && JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`${method} ${path}: HTTP ${res.status}`);
      return res.json();
    };
    await post({ repo, sha: pull.head.sha, verdict, runUrl: RUN_URL, call });
  }
}

if (isEntry(import.meta.url))
  main().catch((e) => {
    console.error(`::error title=${SEAL}::${e.message}`);
    process.exit(1);
  });
