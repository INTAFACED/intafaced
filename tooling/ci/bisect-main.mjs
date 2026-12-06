#!/usr/bin/env node
/**
 * BISECT MAIN — which commit since the last green broke the failing tests (workflow: main-bisect.yml).
 *
 * Main trust opens "Main is red" once a main run has failed twice, and starts this with the last-green commit, the red
 * commit and the failing test files. This walks the first-parent commits between them with a binary search, running
 * only those test files at each probe, so it takes about log2(n) probes instead of one full suite per commit. A probe
 * counts as failed only if it fails twice (one re-run confirms, as everywhere else); nothing is skipped or changed.
 * A red CI job that names no test file but has a probe here (JOB_PROBES: Doctrine gates runs `pnpm gates`; Typecheck &
 * build runs what that job runs on every push to main, `pnpm build` then `pnpm typecheck`) is
 * searched the same way with that job's own command. The result is a comment on the culprit's pull request and on the
 * "Main is red" issue, and the culprit as this job's output, which main-bisect.yml's revert job opens a revert for
 * only when the culprit's parent passes on this runner (confirmBlame); else nothing is blamed
 * (journeys-revert.mjs open, the one revert on main for journeys and CI; OWNER 180: a red main is fixed or undone
 * within 2 hours). (Failure it prevents: on 9 Nov 2026 main's Doctrine gates stayed red on #7602's
 * journey-reach-map.test.mjs:555, and builders merged main three times to clear it.)
 *
 * A red Customer Money browser check on main (post-merge-trust.mjs, after its one re-run) is searched the same way with the
 * failing step's Playwright config (BROWSER_CHECK: a `.playwright.config.mjs` under `apps/customer/src`): each probe builds what the
 * customer app imports, readies the browser that commit pins and runs the config, failing only if it fails twice. Its
 * result goes on the "Broken on main: Customer Money browser checks" issue instead of "Main is red", and the same revert
 * job opens the culprit's revert (intafaced#13596: main's money check was red 6.6 of 24 hours on 4 Dec, holding 86% of
 * pull requests, and nothing reverted it).
 *
 * It runs from a copy outside the checkout (the workflow copies it to RUNNER_TEMP first) because the search checks out
 * old commits, which would swap this file for an older one mid-run.
 *
 *   (CI) GOOD BAD TESTS GH_TOKEN GITHUB_REPOSITORY node bisect-main.mjs
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { countCall } from './api-count.mjs';

export const SHA = /^[0-9a-f]{40}$/;
const TEST_PATH = /^(apps|services|packages|tooling)\/[\w.-]+\/[\w./@-]+\.(test|spec)\.[cm]?[jt]sx?$/;
/** A Customer Money browser check's step, named by its Playwright config (customer-money-browser.yml). */
export const BROWSER_CHECK = /^apps\/customer\/src\/[\w./@-]+\.playwright\.config\.mjs$/;
/** The issue each kind of red is told on: main-trust.mjs's for CI, post-merge-trust.mjs checkIssueTitle for the money
 *  check (this file runs alone from RUNNER_TEMP, so the title is written here; bisect-main.test.mjs holds them equal). */
export const MAIN_RED_TITLE = 'Main is red';
export const MONEY_RED_TITLE = 'Broken on main: Customer Money browser checks';
export const redIssueTitle = (tests) => (tests.some((t) => BROWSER_CHECK.test(t)) ? MONEY_RED_TITLE : MAIN_RED_TITLE);
export const MAX_COMMITS = 200;
/** CI jobs on main whose failure names no test file, with the command that decides them: each probe runs it twice. */
export const JOB_PROBES = {
  'Doctrine gates': ['pnpm', 'gates'],
  // ci.yml's build job on main (FULL): the whole repo built, then typechecked. A type error main's merges make between
  // them is found and reverted like a journeys red (the programme lead, 13 Nov 2026; on 10 Nov main's build was red from
  // 13:52 to 16:15 UTC on venue-hyperliquid's TS2420 (run 42828463480), and PRs merged with main failed on it).
  'Typecheck & build': ['sh', '-c', 'pnpm build && pnpm typecheck'],
};
/**
 * The pick 1 labels of the "Main is red" issue (project-state BUILDER.md; RULING 7, project-state #2065): it opens as
 * `main-unknown-red` (main-trust.mjs) and switches to `regression` once this bisect names the merge that broke it.
 * Defined here, not in main-trust.mjs, because this file runs from RUNNER_TEMP with only the files main-bisect.yml
 * copies beside it (api-count.mjs; tooling/ci/runner-temp-copies.test.mjs).
 */
export const RED_LABELS = { untraced: 'main-unknown-red', traced: 'regression' };

/** The probed job names in a comma- or line-separated list; anything else is refused. */
export function parseJobs(text) {
  const jobs = String(text || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = jobs.filter((j) => !Object.hasOwn(JOB_PROBES, j));
  if (bad.length) throw new Error(`no probe for job: ${bad.join(', ')}`);
  return [...new Set(jobs)];
}

/**
 * First bad index in `commits` (oldest first), given that `commits[last]` is bad and the commit before `commits[0]`
 * is good. `isBad(sha)` is only called for commits strictly between, so n commits cost at most ceil(log2 n) probes.
 */
export function firstBad(commits, isBad) {
  let lo = -1; // known good
  let hi = commits.length - 1; // known bad
  const probed = [];
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const bad = isBad(commits[mid]);
    probed.push({ sha: commits[mid], bad });
    if (bad) hi = mid;
    else lo = mid;
  }
  return { culprit: commits[hi], probed };
}

/** The workspace directory and package-relative path of a test file: services/svc-x/src/a.test.ts -> [dir, rel]. */
export function splitTestPath(path) {
  const [group, pkg, ...rest] = path.split('/');
  return [`${group}/${pkg}`, rest.join('/')];
}

export function parseTests(text) {
  const tests = String(text || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = tests.filter((t) => !(TEST_PATH.test(t) || BROWSER_CHECK.test(t)) || t.includes('..'));
  if (bad.length) throw new Error(`not a test file path: ${bad.join(', ')}`);
  return tests;
}

// Old commits run as code here, so the probes do not get the GitHub token that only the report needs.
const { GH_TOKEN: _token, ...PROBE_ENV } = process.env;

function sh(cmd, args) {
  return spawnSync(cmd, args, { stdio: 'inherit', env: PROBE_ENV });
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** Run the failing test files at the checked-out commit. true = they fail (twice). */
/**
 * Installs at the probed commit, trying twice. An install that fails twice says nothing about the commit (a registry or
 * network flake looks the same), so it stops the search with no culprit instead of counting the commit as failing: a
 * wrong culprit would open a revert of an innocent pull request.
 */
/**
 * Blames the culprit only when its parent passes on this runner. The search assumes the commit before the first is good
 * because it was green on main, but that green may have run on another runner image: on 11 Nov 2026 an ubuntu-26.04
 * runner's pg_dump turned three Postgres tests red on every commit, and the bisect blamed #7926 and opened revert #7934
 * for a pull request that broke nothing. A parent the search already found passing costs no probe. Returns the culprit,
 * or null with why. `isBad(sha)` probes one commit.
 */
export function confirmBlame({ commits, culprit, probed, good }, isBad) {
  const i = commits.indexOf(culprit);
  const parent = i > 0 ? commits[i - 1] : good;
  const known = probed.find((p) => p.sha === parent);
  const parentBad = known ? known.bad : isBad(parent);
  if (!parentBad) return { culprit, parent, probedParent: !known };
  return {
    culprit: null,
    parent,
    probedParent: !known,
    why: `the commit before it, \`${parent.slice(0, 10)}\`, fails here too, so the red is not from a commit (a runner image, a service or the network): nothing is blamed and nothing is reverted`,
  };
}

/** No commit is to blame: say why on the open red issue (`title`), which keeps its labels. */
async function noteUntracedRed(repo, body, title = MAIN_RED_TITLE) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const found = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  const issue = (found.json?.items ?? []).find((i) => i.title === title);
  if (issue) await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  return issue?.number ?? null;
}

export function installOrStop(run = sh) {
  for (let attempt = 1; attempt <= 2; attempt++) if (run('pnpm', ['install', '--frozen-lockfile']).status === 0) return;
  throw new Error("can't probe: pnpm install --frozen-lockfile failed twice at this commit; stopping with no culprit");
}

/**
 * Readies the browser the probed commit's lockfile pins (a no-op when the runner has it), trying twice. Two failures say
 * nothing about the commit, so they stop the search with no culprit, as installOrStop does.
 */
export function browserOrStop(run = sh) {
  for (let attempt = 1; attempt <= 2; attempt++)
    if (run('timeout', ['--kill-after=30', '240', 'pnpm', 'exec', 'playwright', 'install', 'chromium']).status === 0) return;
  throw new Error("can't probe: the browser couldn't be readied twice at this commit; stopping with no culprit");
}

/**
 * The Customer Money browser checks' configs at the checked-out commit: true = one of them fails twice (or what they
 * are built from fails to build). A config the commit doesn't hold can't fail there. `run` stands in for the commands
 * and `exists` for the file check in the tests.
 */
export function browserChecksFail(configs, { run = sh, exists = existsSync } = {}) {
  const here = configs.filter((c) => exists(c));
  if (!here.length) return false;
  installOrStop(run);
  if (run('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@intafaced/customer^...']).status !== 0) return true;
  browserOrStop(run);
  for (const config of here) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (run('pnpm', ['exec', 'playwright', 'test', '--config', config]).status === 0) break;
      if (attempt === 2) return true;
    }
  }
  return false;
}

function failsHere(allTests, jobs = []) {
  const configs = allTests.filter((t) => BROWSER_CHECK.test(t));
  const tests = allTests.filter((t) => !BROWSER_CHECK.test(t));
  if (configs.length && browserChecksFail(configs)) return true;
  if (jobs.length) {
    installOrStop();
    for (const job of jobs) {
      const [cmd, ...args] = JOB_PROBES[job];
      if (sh(cmd, args).status !== 0 && sh(cmd, args).status !== 0) return true;
    }
    if (!tests.length) return false;
  }
  const byPkg = new Map();
  for (const t of tests) {
    const [dir, rel] = splitTestPath(t);
    if (!existsSync(join(dir, rel))) continue; // the file does not exist at this commit, so it cannot fail here
    byPkg.set(dir, [...(byPkg.get(dir) ?? []), rel]);
  }
  if (!byPkg.size) return false;
  installOrStop();
  for (const [dir, files] of byPkg) {
    const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
    if (sh('pnpm', ['exec', 'turbo', 'run', 'build', `--filter=${name}^...`]).status !== 0) return true;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = sh('pnpm', ['--filter', name, 'exec', 'vitest', 'run', ...files]);
      if (r.status === 0) break;
      if (attempt === 2) return true;
    }
  }
  return false;
}

async function gh(method, path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  countCall(res);
  if (res.status === 403 || res.status === 429) throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying`);
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function report(repo, culprit, tests, probed, runUrl, jobs = []) {
  const subject = git('log', '-1', '--format=%s', culprit);
  const pr = /\(#(\d+)\)\s*$/.exec(subject)?.[1];
  const lines = [
    `Bisect of the red on main: the first commit where ${tests.length + jobs.length === 1 ? 'this fails' : 'these fail'} is \`${culprit.slice(0, 10)}\` (${subject}).`,
    '',
    [...tests.map((t) => `- \`${t}\``), ...jobs.map((j) => `- the ${j} job (\`${JOB_PROBES[j].join(' ')}\`)`)].join('\n'),
    '',
    `It narrowed ${probed.length} probe${probed.length === 1 ? '' : 's'} between the last green and the red commit; a probe fails only if it fails twice. A probable cause, not a proof: a test that depends on an earlier commit's state can point one commit late. [Bisect run](${runUrl}).`,
    '',
    '_Opened by tooling/ci/bisect-main.mjs._',
  ];
  const body = lines.join('\n');
  if (pr) await gh('POST', `/repos/${repo}/issues/${pr}/comments`, { body });
  const issue = await noteTracedRed(repo, body, redIssueTitle(tests));
  console.log(`culprit ${culprit} (${subject}); commented on ${pr ? `#${pr}` : 'no PR'}${issue ? ` and issue #${issue}` : ''}`);
}

/**
 * The bisect named a merge: comment on the open "Main is red" issue and switch its pick 1 label from
 * `main-unknown-red` to `regression`. Returns the issue number, or null when none is open.
 */
export async function noteTracedRed(repo, body, title = MAIN_RED_TITLE) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const found = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  const issue = (found.json?.items ?? []).find((i) => i.title === title);
  if (!issue) return null;
  await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  // Add the new label before removing the old, so the issue is never without a pick 1 label.
  await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: [RED_LABELS.traced] });
  const off = await gh('DELETE', `/repos/${repo}/issues/${issue.number}/labels/${RED_LABELS.untraced}`);
  if (off.status !== 200 && off.status !== 404) throw new Error(`could not remove ${RED_LABELS.untraced}: HTTP ${off.status}`);
  return issue.number;
}

/** Whether a search writes its result to pull requests and main's red issues: only a search of main's own red. One a
 *  person starts on a test branch (`base`, to prove the search on a planted fault) only logs and sets its output: run
 *  47540632496's planted culprit landed on main's money issue #13482 before this. Pure. */
export const writesToMain = (base) => (base || 'main') === 'main';

async function main() {
  const { GOOD, BAD, TESTS, JOBS, BASE, GITHUB_REPOSITORY: repo, GITHUB_SERVER_URL, GITHUB_RUN_ID, GITHUB_OUTPUT } = process.env;
  if (!SHA.test(GOOD ?? '') || !SHA.test(BAD ?? '')) throw new Error('GOOD and BAD must be full commit shas');
  const tests = parseTests(TESTS);
  const jobs = parseJobs(JOBS);
  if (!tests.length && !jobs.length) throw new Error('TESTS names no test file and JOBS no probed job');
  const commits = git('rev-list', '--first-parent', '--reverse', `${GOOD}..${BAD}`).split('\n').filter(Boolean);
  if (!commits.length) throw new Error(`no commits between ${GOOD} and ${BAD}`);
  if (commits.length > MAX_COMMITS) throw new Error(`${commits.length} commits since the last green; more than ${MAX_COMMITS}`);
  console.log(
    `${commits.length} commit(s) between the last green and the red; probing with ${tests.length} test file(s) and ${jobs.length} job(s)`,
  );
  const probe = (sha) => {
    git('checkout', '--quiet', '--force', sha);
    const bad = failsHere(tests, jobs);
    console.log(`probe ${sha.slice(0, 10)}: ${bad ? 'FAILS' : 'passes'}`);
    return bad;
  };
  const { culprit: found, probed } = firstBad(commits, probe);
  const blame = confirmBlame({ commits, culprit: found, probed, good: GOOD }, probe);
  const runUrl = `${GITHUB_SERVER_URL}/${repo}/actions/runs/${GITHUB_RUN_ID}`;
  if (!blame.culprit) {
    const body = `Bisect of the red on main: the search pointed at \`${found.slice(0, 10)}\`, but ${blame.why}. [Bisect run](${runUrl}).\n\n_Opened by tooling/ci/bisect-main.mjs._`;
    const issue = writesToMain(BASE) ? await noteUntracedRed(repo, body, redIssueTitle(tests)) : null;
    console.log(`no culprit: ${blame.why}${issue ? `; commented on issue #${issue}` : ''}`);
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, 'culprit=\n');
    return;
  }
  const culprit = blame.culprit;
  if (writesToMain(BASE)) await report(repo, culprit, tests, probed, runUrl, jobs);
  else console.log(`culprit ${culprit}; a search on \`${BASE}\`, not main: nothing written to pull requests or issues`);
  // The revert job (main-bisect.yml revert-open) opens the culprit's revert through the normal seal.
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `culprit=${culprit}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`✖ bisect-main: ${e.message}`);
    process.exit(1);
  });
}
