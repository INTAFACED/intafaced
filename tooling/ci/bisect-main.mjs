#!/usr/bin/env node
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { githubFetch } from './github-fetch.mjs';

export const SHA = /^[0-9a-f]{40}$/;
const TEST_PATH = /^(apps|services|packages|tooling)\/[\w.-]+\/[\w./@-]+\.(test|spec|compare)\.[cm]?[jt]sx?$/;
const COMPARE_PATH = /\.compare\.tsx$/;
export const BROWSER_CHECK = /^(?:apps\/customer\/src|packages\/ui\/app-screens)\/[\w./@-]+\.playwright\.config\.mjs$/;
export const MAIN_RED_TITLE = 'Main is red';
export const MONEY_RED_TITLE = 'Broken on main: Customer Money browser checks';
export const redIssueTitle = (tests) => (tests.some((t) => BROWSER_CHECK.test(t)) ? MONEY_RED_TITLE : MAIN_RED_TITLE);
export const MAX_COMMITS = 200;
export const JOB_PROBES = {
  'Doctrine gates': ['pnpm', 'gates'],
  'Tooling tests (1/4)': ['node', 'tooling/scripts/tooling-tests.mjs', '--shard', '1/4'],
  'Tooling tests (2/4)': ['node', 'tooling/scripts/tooling-tests.mjs', '--shard', '2/4'],
  'Tooling tests (3/4)': ['node', 'tooling/scripts/tooling-tests.mjs', '--shard', '3/4'],
  'Tooling tests (4/4)': ['node', 'tooling/scripts/tooling-tests.mjs', '--shard', '4/4'],
  'Typecheck & build': ['sh', '-c', 'pnpm build && pnpm typecheck'],
};
export const RED_LABELS = { untraced: 'main-unknown-red', traced: 'regression' };

export function parseJobs(text) {
  const jobs = String(text || '')
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const bad = jobs.filter((j) => !Object.hasOwn(JOB_PROBES, j));
  if (bad.length) throw new Error(`no probe for job: ${bad.join(', ')}`);
  return [...new Set(jobs)];
}

export function firstBad(commits, isBad) {
  let lo = -1;
  let hi = commits.length - 1;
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

const { GH_TOKEN: _token, ...PROBE_ENV } = process.env;

function sh(cmd, args) {
  return spawnSync(cmd, args, { stdio: 'inherit', env: PROBE_ENV });
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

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

export function browserOrStop(run = sh) {
  for (let attempt = 1; attempt <= 2; attempt++)
    if (run('timeout', ['--kill-after=30', '240', 'pnpm', 'exec', 'playwright', 'install', 'chromium']).status === 0) return;
  throw new Error("can't probe: the browser couldn't be readied twice at this commit; stopping with no culprit");
}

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
    if (!existsSync(join(dir, rel))) continue;
    byPkg.set(dir, [...(byPkg.get(dir) ?? []), rel]);
  }
  if (!byPkg.size) return false;
  installOrStop();
  for (const [dir, files] of byPkg) {
    const name = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name;
    if (sh('pnpm', ['exec', 'turbo', 'run', 'build', `--filter=${name}^...`]).status !== 0) return true;
    const groups = [
      { files: files.filter((f) => !COMPARE_PATH.test(f)), extra: [] },
      { files: files.filter((f) => COMPARE_PATH.test(f)), extra: ['--config', 'vitest.render.config.ts'] },
    ].filter((g) => g.files.length);
    for (const g of groups) {
      for (let attempt = 1; attempt <= 2; attempt++) {
        const r = sh('pnpm', ['--filter', name, 'exec', 'vitest', 'run', ...g.extra, ...g.files]);
        if (r.status === 0) break;
        if (attempt === 2) return true;
      }
    }
  }
  return false;
}

async function gh(method, path, body) {
  const res = await githubFetch(path, {
    method,
    headers: {
      authorization: `Bearer ${process.env.GH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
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

export async function noteTracedRed(repo, body, title = MAIN_RED_TITLE) {
  const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
  const found = await gh('GET', `/search/issues?q=${q}&per_page=5`);
  const issue = (found.json?.items ?? []).find((i) => i.title === title);
  if (!issue) return null;
  await gh('POST', `/repos/${repo}/issues/${issue.number}/comments`, { body });
  await gh('POST', `/repos/${repo}/issues/${issue.number}/labels`, { labels: [RED_LABELS.traced] });
  const off = await gh('DELETE', `/repos/${repo}/issues/${issue.number}/labels/${RED_LABELS.untraced}`);
  if (off.status !== 200 && off.status !== 404) throw new Error(`could not remove ${RED_LABELS.untraced}: HTTP ${off.status}`);
  return issue.number;
}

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
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `culprit=${culprit}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((e) => {
    console.error(`✖ bisect-main: ${e.message}`);
    process.exit(1);
  });
}
