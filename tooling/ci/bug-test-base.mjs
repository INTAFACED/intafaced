#!/usr/bin/env node
/**
 * A BUG FIX'S TEST, SHOWN FAILING ON THE CODE BEFORE THE FIX (INTAFACED/intafaced#11267).
 *
 * A fix for a `bug` issue carries a test that fails without the fix. That used to be shown only by pushing the test
 * alone first, and the fix's push cancelled that run before it went red (#11112, #11087, #11180, #11210, #11093, #11130),
 * or the test came with the fix and never ran alone (#11115, #10758, #11136, #10782). This reads the pull request's
 * head instead, so the order of pushes no longer matters:
 *
 *   1. every file the change touches that is not a test file goes back to the base (main: HEAD^1 of the pull request's
 *      merge commit); a file the change added is removed;
 *   2. each test file the change added or changed runs there, alone (vitest in its package, or node:test);
 *   3. the job passes when at least one of them fails by its own assertion: an `expect` or `assert` (an AssertionError,
 *      or Testing Library's not-found error) in a test that ran.
 *
 * A test that fails on the base for another reason is not shown failing, and says why: a file that does not load (a
 * module or export only the fix adds: for TypeScript the compiler is asked first, since vitest turns a missing export
 * into `undefined` and an `expect` on it would look like a real failure), a TypeError or other thrown error, or no test
 * that ran (every one skipped). A test that passes on the base fails the job with the fix named:
 * "`<test>` passes on the code before this fix, so it does not catch #N. Make it fail on the base."
 *
 * Not run here, and named as a gap on the run: a real-app journey test (`*.pw.mjs`, which needs the whole stack: the
 * Real-app journeys run proves it on the head), a Rust test, a Foundry forge test (`*.t.sol`, which CI's forge job
 * runs on the head; this job has no forge), a Java test under a Maven `src/test/java/` folder (its package's own test
 * script runs Maven on the head; this job has no Maven run, #7232) and any file whose package runs neither vitest nor node:test. A change
 * whose only tests are of those kinds passes with that warning. A change that touches no test file fails.
 *
 * A change whose every changed file is a test (the bug was in a test, as in #11305) has no code before the fix: nothing
 * goes back to the base, so the base run would be the head run and could never fail. It is not run there; it passes
 * with a notice that the fix is in the tests themselves and that their head run, the package's own CI tests, is the
 * proof (#11309). One changed file that is not a test brings the base run back at full strength.
 *
 * A change whose every changed file is a generated list in `GENERATED_LISTS` (docs/roadmap/journeys.json and
 * slices.json, rewritten by `roadmap.mjs --index` from words this public repository cannot read) has no code before the
 * fix and no test that could show the list right: it passes with a notice naming the list's own staleness check, which
 * is its proof (#11985, the Journey words workflow's `bug` issue). Any other changed file, a test included, brings back
 * the run above in full.
 *
 * A test added later for a bug already closed has no fix in its own change, and on main, where the fix has long merged,
 * it can only pass. Its pull request names the code before that bug's fix (`Pre-fix commit: <sha>`, pre-fix commit
 * words and a commit on one line), and `--before <sha>` runs its tests there instead: the whole checkout goes to that
 * commit, the change's test paths come back from the head, and the verdict above is the same, with one more bar. On old
 * code a test of any later feature fails by its own assertion, so a test failing there shows nothing alone: each test
 * that failed by its own check runs again on the commit after it on the default branch (`--after`, the fix itself), and
 * counts only where one of its tests that failed before passes there. A fix that took several merges is named as the
 * pull request's `Fix commit: <sha>`, taken only on the default branch after the pre-fix commit and no later than the
 * bug's close. `--which` takes the named
 * commit only when GitHub shows it on the default branch, no older than the default branch when the bug was opened
 * (code from before the bug was found may lack what the test reaches, and fail for that); any other named commit fails
 * the job. A pull request for a closed bug that names none runs as before.
 *
 * A fix that merged before this job existed, or whose pull request ran it on no link to its bug, is replayed by the Bug
 * test on a merged fix workflow (.github/workflows/bug-test-merged.yml), started by hand on the default branch with the
 * bug and the merged pull request: `--merged <pr> --issue <n>` checks that the pull request merged and is that bug's fix
 * (its closing words, its claim branch, GitHub's closing link, or the bug closed by its merge commit) and names the
 * merge commit; the run above then judges that commit against its first parent, or, for a later test of a bug closed
 * before it merged, against the pre-fix commit it names, checked as `--which` checks it. The same workflow, given a test
 * file instead of a pull request (`--main-test <path> --before <sha> [--fix <sha>]`), judges a class check already on the
 * default branch that no fix or later pull request added: it runs on the pre-fix commit and must flip on the fix.
 *
 * In a run on a named pre-fix commit, the test support the change's tests reach through relative imports (a testkit,
 * fixtures, mocks or a `testing/` folder: isSupportPath) comes from the head with them, even when the change did not
 * touch it; a product module they import never does, so a test that needs one the fix added still does not load.
 *
 * It changes the checkout and puts it back at the end; files the base's build writes (`dist/`) stay, and after a
 * `--before` run that installed the old dependencies, so do they.
 * Run it on a clean checkout of the change:
 *
 *   node tooling/ci/bug-test-base.mjs --issue <n> [--base <rev>] [--before <rev> [--after <rev>]]   (base: HEAD^1)
 *   node tooling/ci/bug-test-base.mjs --which                         (CI: which bug issue the pull request fixes)
 *   node tooling/ci/bug-test-base.mjs --merged <pr> --issue <n>       (CI: the merge commit of a merged fix)
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { plan as runAllPlan } from '../vitest/run-all.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

// The checkout it runs in: the current folder, its root (as every tooling/ci script is run).
const ROOT = process.cwd();
const REPORTER = fileURLToPath(new URL('./bug-test-base-reporter.mjs', import.meta.url));

/** A test file by its name. Helper files in test folders (fixtures, snapshots) stay at the head but are not run. */
export const TEST_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const JOURNEY = /\.pw\.[cm]?[jt]s$/;
/** A Java test in a Maven layout (`services/svc-fix/src/test/java/...Test.java`, #7232). */
const JAVA_TEST = /(?:^|\/)src\/test\/java\/.+\.java$/;
const TEST_DIRS = new Set(['__tests__', '__fixtures__', '__snapshots__', 'fixtures', 'tests', 'test']);
/** The errors that are a test's own check failing. */
export const OWN_CHECK = /^(?:AssertionError|TestingLibraryElementError)\b/;
// Vitest re-stacks a failed `rejects`/`resolves` matcher on the Error its getter made, so the first line says `Error:`
// and the first frame is that getter (#11484). A promise that rejected where the test awaited a value is the code
// throwing, judged as a thrown error is.
const ASYNC_MATCHER = /^\s*at \S*__VITEST_(?:REJECTS|RESOLVES)__\b/;
const REJECTED_NOT_RESOLVED = /^Error: promise rejected .* instead of resolving$/;
/** The compiler's words for an import the base does not have: no such module, no such export. */
export const IMPORT_CODES = new Set([2305, 2307, 2459, 2460, 2614, 2724, 2792]);

/** A path that is part of the tests: kept at the head while every other changed file goes back to the base. */
export function isTestPath(path) {
  if (TEST_NAME.test(path) || JOURNEY.test(path) || path.endsWith('.snap')) return true;
  if (/^crates\/[^/]+\/tests\//.test(path)) return true;
  return path
    .split('/')
    .slice(0, -1)
    .some((d) => TEST_DIRS.has(d));
}

/** Test support by its name or folder (`*.testkit.ts`, `*.fixtures.ts`, `*.test-util.ts`, `testing/`): never product code. */
const SUPPORT_NAME = /\.(?:testkit|test-?utils?|test-?helpers?|fixtures?|mocks?)\.[cm]?[jt]sx?$/;
export const isSupportPath = (path) => isTestPath(path) || SUPPORT_NAME.test(path) || /(?:^|\/)testing\//.test(path);

/** The relative modules a file names: static and dynamic imports, re-exports, require and vi.mock. Pure. */
export function relativeImports(text) {
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|\bvi\.mock\(\s*)['"](\.\.?\/[^'"]+)['"]/g;
  return [...new Set([...String(text ?? '').matchAll(re)].map((m) => m[1]))];
}

/** The files an import `spec` from `file` may name: as written, TypeScript's `.js` for `.ts`, no extension, a folder. */
function importCandidates(file, spec) {
  const at = join(dirname(file), spec).replaceAll('\\', '/');
  const out = [at];
  const ext = /\.([cm]?)jsx?$/.exec(at);
  if (ext) out.push(at.replace(/\.[cm]?jsx?$/, `.${ext[1]}ts`), at.replace(/\.[cm]?jsx?$/, `.${ext[1]}tsx`));
  if (!/\.[cm]?[jt]sx?$/.test(at))
    for (const e of ['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx', '/index.js']) out.push(`${at}${e}`);
  return out;
}

/**
 * The test support the head's tests reach through relative imports, followed through support files only: in a run on
 * the code before a past fix, these come from the head with the tests (a testkit added to main after that commit), while
 * every product module they import stays as it was there. `readAt(path)`: the file's text at the head, or null. Pure.
 */
export function supportFiles(tests, readAt) {
  const seen = new Set(tests);
  const found = [];
  const queue = [...tests];
  while (queue.length) {
    const file = queue.shift();
    const text = readAt(file);
    if (text == null) continue;
    for (const spec of relativeImports(text)) {
      const hit = importCandidates(file, spec).find((c) => isSupportPath(c) && readAt(c) != null);
      if (!hit || seen.has(hit)) continue;
      seen.add(hit);
      found.push(hit);
      queue.push(hit);
    }
  }
  return found;
}

/**
 * Lists written by code, each with the check that fails when it is stale: a fix that only rewrites one is proven by that
 * check, not by a test (#11985). Only lists whose sources are not in this repository belong here; a list built from
 * this repository's own code is proven by its check on the pull request and needs no entry.
 */
export const GENERATED_LISTS = [
  {
    paths: ['docs/roadmap/journeys.json', 'docs/roadmap/slices.json'],
    check:
      '`node tooling/scripts/roadmap.mjs --check` against the journey words, run by the Journey words workflow (.github/workflows/journey-words.yml) on main after this merges; it keeps the drift issue open until the list follows the words',
  },
];

/**
 * The checks that prove a change whose every changed file (git's `--name-status`) is a generated list, rewritten in
 * place (status M: a regenerated list is never added or deleted). Null when any file is something else.
 */
export function generatedProof(changedStatus) {
  if (!changedStatus.length) return null;
  const checks = new Set();
  for (const c of changedStatus) {
    const list = GENERATED_LISTS.find((l) => l.paths.includes(c.path));
    if (!list || c.status !== 'M') return null;
    checks.add(list.check);
  }
  return [...checks];
}

/**
 * The issues a pull request says it closes, and the one its claim branch names, in order, once each. A claim branch is
 * `fix/<n>`, or `fix/<n>-<words>` / `fix/<n>/<words>` (#12437's `fix/12398-edge` had no closing line and was skipped).
 * The title is not read: of 200 bug-linked merges to 2 Dec 2026, 3 named their bug only there, and two of those were
 * daily recordings runs that no base test fits (#11993, #12425).
 */
export function bugCandidates({ body = '', headRef = '' } = {}) {
  const found = [];
  const re = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s*:?\s+(?:INTAFACED\/intafaced)?#(\d+)\b/gi;
  for (const m of String(body ?? '').matchAll(re)) found.push(Number(m[1]));
  const branch = /^fix\/(\d+)(?:[-/].+)?$/.exec(String(headRef ?? ''));
  if (branch) found.push(Number(branch[1]));
  return [...new Set(found)];
}

/**
 * The issues GitHub links to the pull request as ones it closes (its Development links too, which its body and branch
 * need not show), then those each pull request it names closes: a follow-up on a branch named after the fix it follows
 * (#12479, on fix/12469-…, followed #12469, which closed bug #12405; its bug test was skipped). `data`: linkQuery's
 * answer, read as far as GitHub answered it. Pure.
 */
export function linkedCandidates(data, named = []) {
  const closing = (node) => (node?.closingIssuesReferences?.nodes ?? []).map((i) => Number(i.number));
  const repo = data?.repository ?? {};
  return [...new Set([...closing(repo.self), ...named.flatMap((n) => closing(repo[`n${n}`]))])];
}

/** The GraphQL query linkedCandidates reads: pull request `number`'s closing issues, and each named pull request's. */
export function linkQuery(repo, number, named = []) {
  const [owner, name] = String(repo).split('/');
  const refs = 'closingIssuesReferences(first: 20) { nodes { number } }';
  const self = Number.isInteger(number) ? `self: pullRequest(number: ${number}) { ${refs} }` : '';
  const each = named.map((n) => `n${n}: issueOrPullRequest(number: ${Number(n)}) { ... on PullRequest { ${refs} } }`);
  return `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${[self, ...each].join(' ')} } }`;
}

/** The commit a pull request names as the code before its bug's fix: on a line with pre-fix commit words. Pure. */
export function namedPreFix(body = '') {
  for (const line of String(body ?? '').split('\n')) {
    if (!/\bpre-?fix\b|\bbefore (?:the|its|that|this) (?:bug's )?fix\b/i.test(line)) continue;
    const sha = /(?<![\w/#-])([0-9a-f]{7,40})(?![\w-])/i.exec(line.replace(/#\d+/g, ''))?.[1];
    if (sha && /[a-f]/i.test(sha)) return sha.toLowerCase();
  }
  return null;
}

/** The commit a pull request names as its bug's fix, where its test must pass (`Fix commit: <sha>`). Pure. */
export function namedFix(body = '') {
  for (const line of String(body ?? '').split('\n')) {
    if (!/\bfix(?:ed)? (?:commit|at)\b/i.test(line) || /\bpre-?fix\b/i.test(line)) continue;
    const sha = /(?<![\w/#-])([0-9a-f]{7,40})(?![\w-])/i.exec(line.replace(/#\d+/g, ''))?.[1];
    if (sha && /[a-f]/i.test(sha)) return sha.toLowerCase();
  }
  return null;
}

/**
 * The commit a later test must pass on: `named` (a fix that took several merges) when GitHub shows it on the default
 * branch after the pre-fix commit and no later than the bug's close, so the test flips while the bug was open; else the
 * commit right after the pre-fix commit (childOn). { sha } or { error }.
 */
export async function fixOn(named, before, issue, baseSha, get) {
  if (!named) {
    const sha = await childOn(before, baseSha, get);
    return sha ? { sha } : { error: `no commit after ${before.slice(0, 12)} on the default branch, so its fix can't be run` };
  }
  const commit = await get(`commits/${named}`);
  const sha = commit?.sha;
  if (!sha) return { error: `the fix commit ${named} is not a commit of this repository` };
  if ((await get(`compare/${before}...${sha}`))?.status !== 'ahead')
    return { error: `the fix commit ${sha.slice(0, 12)} does not come after the pre-fix commit ${before.slice(0, 12)}` };
  if (!['ahead', 'identical'].includes((await get(`compare/${sha}...${baseSha}`))?.status))
    return { error: `the fix commit ${sha.slice(0, 12)} is not on the default branch` };
  if (!(Date.parse(commit.commit?.committer?.date ?? '') <= Date.parse(issue.closed_at ?? '')))
    return {
      error: `the fix commit ${sha.slice(0, 12)} is later than #${issue.number}'s close, so a test passing there may pass for a later change`,
    };
  return { sha };
}

/**
 * Whether `named` may stand for the code before a closed bug's fix, asked of GitHub through `get(path)` (JSON, or a
 * throw): a commit on the default branch (`baseSha`, the pull request's base), not older than the default branch when the
 * bug was opened. { sha } or { error }.
 */
export async function preFixOn(named, issue, baseSha, get) {
  const ancestor = (status) => status === 'ahead' || status === 'identical';
  const commit = await get(`commits/${named}`);
  const sha = commit?.sha;
  if (!sha) return { error: `the pre-fix commit ${named} is not a commit of this repository` };
  if (!ancestor((await get(`compare/${sha}...${baseSha}`))?.status))
    return { error: `the pre-fix commit ${sha.slice(0, 12)} is not on the default branch, so it is not the code the bug was in` };
  const opened = (await get(`commits?sha=${baseSha}&until=${encodeURIComponent(issue.created_at)}&per_page=1`))?.[0]?.sha;
  if (!opened) return { error: `no commit of the default branch is older than #${issue.number}'s opening` };
  if (!ancestor((await get(`compare/${opened}...${sha}`))?.status))
    return {
      error: `the pre-fix commit ${sha.slice(0, 12)} is older than the default branch when #${issue.number} was opened (${opened.slice(0, 12)}): name a commit from there on, before its fix`,
    };
  return { sha };
}

/** The commit after `rev` on the default branch's first-parent line, from local history (a full clone). */
function childOnMain(rev) {
  const line = git(['rev-list', '--first-parent', '--reverse', '--ancestry-path', `${rev}..HEAD^1`])
    .split('\n')[0]
    ?.trim();
  if (!line) throw new Error(`no commit after ${rev.slice(0, 12)} on this checkout's first-parent line; pass --after <the fix>`);
  return line;
}

/**
 * The commit after `sha` on the default branch (`baseSha`), asked of GitHub through `get`: the one whose first parent it
 * is, among the branch's commits since it (squash merges: one line). Null when none is found within `pages` pages.
 */
export async function childOn(sha, baseSha, get, pages = 40) {
  const at = (await get(`commits/${sha}`))?.commit?.committer?.date;
  if (!at) return null;
  for (let page = 1; page <= pages; page++) {
    const list = await get(`commits?sha=${baseSha}&since=${encodeURIComponent(at)}&per_page=100&page=${page}`);
    const hit = list.find((c) => c.parents?.[0]?.sha === sha);
    if (hit) return hit.sha;
    if (list.length < 100) break;
  }
  return null;
}

/**
 * Whether merged pull request `pr` (REST) is bug `issue`'s fix: its closing words or claim branch name it, GitHub links
 * it as closing (`linked`), or the bug's close names its merge commit (`closedBy`). { sha: the merge commit } or { error }.
 * Pure.
 */
export function mergedFix({ pr, issue, linked = [], closedBy = [] }) {
  if (!pr?.merged_at || !pr.merge_commit_sha) return { error: `#${pr?.number} has not merged` };
  if (issue?.pull_request || !(issue?.labels ?? []).some((l) => (l.name ?? l) === 'bug'))
    return { error: `#${issue?.number} is not a \`bug\` issue` };
  if (issue.state !== 'closed') return { error: `#${issue.number} is still open` };
  const n = Number(issue.number);
  const tied =
    bugCandidates({ body: pr.body, headRef: pr.head?.ref }).includes(n) || linked.includes(n) || closedBy.includes(pr.merge_commit_sha);
  if (!tied)
    return {
      error: `#${pr.number} is not linked to #${n}: no closing words, claim branch or closing link, and its merge did not close it`,
    };
  return { sha: pr.merge_commit_sha };
}

/** How a changed test file is run here: `vitest`, `node`, or `{ gap }` naming why it is not. Null: not a test to run. */
export function kindOf(path, text, pkg) {
  if (JOURNEY.test(path))
    return { gap: 'a real-app journey test: it needs the whole stack, and the Real-app journeys run proves it on the head' };
  if (path.endsWith('.rs')) return { gap: 'a Rust test, not run on the base here' };
  if (path.endsWith('.t.sol')) return { gap: "a forge test, not run on the base here: CI's forge job runs it on the head" };
  if (JAVA_TEST.test(path))
    return { gap: "a Java test, not run on the base here: its package's test script runs it with Maven on the head" };
  if (!TEST_NAME.test(path)) return null;
  if (/from\s+['"]node:test['"]|require\(\s*['"]node:test['"]\s*\)/.test(text)) return 'node';
  const script = String(pkg?.scripts?.test ?? '');
  if (/\bvitest\b|run-all\.mjs/.test(script)) return 'vitest';
  return { gap: `its package's test script (${script || 'none'}) runs neither vitest nor node:test` };
}

/** The vitest configs a package's test script runs: [null] for vitest's default, else each named config. */
export function vitestConfigs(script) {
  const words = String(script ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const at = words.findIndex((w) => w.endsWith('run-all.mjs'));
  if (at >= 0) return runAllPlan(words.slice(at + 1)).map((args) => args[2]);
  const config = words.findIndex((w) => w === '--config' || w === '-c');
  return config >= 0 && words[config + 1] ? [words[config + 1]] : [null];
}

const firstLine = (s) =>
  String(s ?? '')
    .split('\n')
    .find((l) => l.trim() !== '')
    ?.trim() ?? '';

/** A vitest failure message that is the test's own check: an assertion, a query, or a `rejects`/`resolves` matcher. */
export function ownVitestCheck(message) {
  const lines = String(message ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  const first = lines[0]?.trim() ?? '';
  if (OWN_CHECK.test(first)) return true;
  const frame = lines.find((l) => /^\s*at /.test(l));
  return first.startsWith('Error: ') && !REJECTED_NOT_RESOLVED.test(first) && ASYNC_MATCHER.test(frame ?? '');
}

/**
 * One test file's outcome on the base from vitest's JSON reports (one per config the file may belong to).
 * States: caught (failed by its own check), passes, not-loaded, other-error, no-tests.
 */
export function judgeVitest(absFile, reports) {
  const entries = reports.flatMap((r) => r?.testResults ?? []).filter((t) => t.name === absFile);
  if (!entries.length) return { state: 'no-tests', why: 'no vitest config of its package ran it' };
  const tests = entries.flatMap((e) => e.assertionResults ?? []);
  const failed = tests.filter((t) => t.status === 'failed');
  const caught = failed.find((t) => (t.failureMessages ?? []).some(ownVitestCheck));
  if (caught) return { state: 'caught', why: `${caught.fullName}: ${firstLine(caught.failureMessages.find(ownVitestCheck))}` };
  const fileError = entries.map((e) => firstLine(e.message)).find(Boolean);
  if (fileError && !tests.length) return { state: 'not-loaded', why: fileError };
  if (failed.length)
    return { state: 'other-error', why: `${failed[0].fullName}: ${firstLine(failed[0].failureMessages?.[0]) || 'failed'}` };
  if (fileError) return { state: 'other-error', why: fileError };
  if (!tests.some((t) => t.status === 'passed')) return { state: 'no-tests', why: 'every test in it was skipped' };
  return { state: 'passes', why: `${tests.filter((t) => t.status === 'passed').length} test(s) passed` };
}

/** The tests of one file that failed by their own check, and those that passed, by name, from vitest's reports. */
export function vitestNames(absFile, reports) {
  const tests = reports
    .flatMap((r) => r?.testResults ?? [])
    .filter((t) => t.name === absFile)
    .flatMap((e) => e.assertionResults ?? []);
  return {
    caughtNames: tests.filter((t) => t.status === 'failed' && (t.failureMessages ?? []).some(ownVitestCheck)).map((t) => t.fullName),
    passedNames: tests.filter((t) => t.status === 'passed').map((t) => t.fullName),
  };
}

/** The same from the node:test reporter's lines. */
export function nodeNames(absFile, lines) {
  const events = lines.filter((e) => !e.file || e.file === absFile);
  const own = (e) => e.error && (e.error.code === 'ERR_ASSERTION' || OWN_CHECK.test(e.error.name));
  return {
    caughtNames: events.filter((e) => !e.passed && own(e)).map((e) => e.name),
    passedNames: events.filter((e) => e.passed && !e.skipped).map((e) => e.name),
  };
}

/** The same from the node:test reporter's lines (bug-test-base-reporter.mjs). */
export function judgeNode(absFile, lines) {
  const events = lines.filter((e) => !e.file || e.file === absFile);
  const own = (e) => e.error && (e.error.code === 'ERR_ASSERTION' || OWN_CHECK.test(e.error.name));
  const caught = events.find((e) => !e.passed && own(e));
  if (caught) return { state: 'caught', why: `${caught.name}: ${caught.error.name}: ${caught.error.message}` };
  const failed = events.filter((e) => !e.passed && !e.skipped);
  // A file that could not load is one failure named after the file, and no test of it ran.
  const fileLevel = failed.find((e) => absFile.endsWith(`/${e.name}`) || e.name === absFile);
  if (fileLevel && !events.some((e) => e !== fileLevel && !e.skipped))
    return { state: 'not-loaded', why: 'the file failed before any test ran (a module or export it imports is missing)' };
  // A describe that failed only because a test in it did is not a failure of its own.
  const real = failed.filter((e) => !/^\d+ subtests? failed$/.test(e.error?.message ?? ''));
  if (real.length)
    return {
      state: 'other-error',
      why: `${real[0].name}: ${real[0].error ? `${real[0].error.name}: ${real[0].error.message}` : 'failed'}`,
    };
  if (!events.some((e) => e.passed && !e.skipped)) return { state: 'no-tests', why: 'every test in it was skipped' };
  return { state: 'passes', why: `${events.filter((e) => e.passed && !e.skipped).length} test(s) passed` };
}

/**
 * The compiler's import errors in one file, from `tsc --pretty false` output (paths relative to the project). An import
 * of a type alone (`import type`, `{ type X }`) is left out: vitest erases it, so the test still runs as written.
 */
export function importProblems(output, relFile, text = '') {
  const source = String(text).split('\n');
  const out = [];
  for (const line of String(output).split('\n')) {
    const m = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/.exec(line.trim());
    if (!m || m[1].replaceAll('\\', '/') !== relFile || !IMPORT_CODES.has(Number(m[4]))) continue;
    const row = Number(m[2]) - 1;
    const at = source[row] ?? '';
    // The statement's first line: an import's names may sit on the lines after `import type {`.
    let start = row;
    while (start > 0 && !/^\s*(?:import|export)\b/.test(source[start] ?? '')) start -= 1;
    if (/^\s*(?:import|export)\s+type\b/.test(source[start] ?? '') || /\btype\s+$/.test(at.slice(0, Number(m[3]) - 1))) continue;
    out.push(`TS${m[4]}: ${m[5]}`);
  }
  return out;
}

/**
 * The job's verdict: { ok, lines: [{ level: error|warning|notice, text }] }. `testOnly`: every file the change touches
 * is a test, so `results` are the test files found, not run on the base (there is no code before the fix to run them on).
 * `generated`: every file the change touches is a generated list, `{ files, checks }` (generatedProof's checks).
 */
export function verdict({ issue, results, testOnly = false, generated = null }) {
  const lines = [];
  const say = (level, text) => lines.push({ level, text });
  const ran = results.filter((r) => r.state !== 'gap');
  if (generated?.files?.length && generated.checks?.length) {
    say(
      'notice',
      `every file this fix for #${issue} changes is a generated list (${generated.files.map((f) => `\`${f}\``).join(', ')}), written by code from sources outside this repository, so there is no code before the fix and no test to add. Its own staleness check is the proof: ${generated.checks.join('; ')}.`,
    );
    return { ok: true, lines };
  }
  if (!results.length) {
    say(
      'error',
      `this fix for #${issue} adds or changes no test file, so nothing shows it catches the bug. Add a test that fails on the code before the fix.`,
    );
    return { ok: false, lines };
  }
  if (testOnly) {
    say(
      'notice',
      `every file this fix for #${issue} changes is a test (${results.map((r) => `\`${r.file}\``).join(', ')}), so the fix is in the tests themselves: there is no code before the fix, and the base would run the head's own code. Their head run, the package's own CI tests, is the proof.`,
    );
    return { ok: true, lines };
  }
  for (const r of results) {
    if (r.state === 'caught') say('notice', `\`${r.file}\` fails on the code before this fix, by its own check (${r.why}).`);
    else if (r.state === 'passes')
      say('error', `\`${r.file}\` passes on the code before this fix, so it does not catch #${issue}. Make it fail on the base.`);
    else if (r.state === 'not-loaded')
      say(
        'error',
        `\`${r.file}\` does not load on the code before this fix (${r.why}), so it is not shown failing: it must fail by its own expect or assert, not by importing something only the fix adds.`,
      );
    else if (r.state === 'other-error')
      say(
        'error',
        `\`${r.file}\` fails on the code before this fix only with ${r.why}, not by its own expect or assert, so it is not shown failing.`,
      );
    else if (r.state === 'not-flipped')
      say(
        'error',
        `\`${r.file}\` fails on the code before this fix by its own check, but ${r.why}, so it is not shown catching #${issue}: it fails there for something changed since.`,
      );
    else if (r.state === 'no-tests')
      say('error', `\`${r.file}\` ran no test on the code before this fix (${r.why}), so it is not shown failing.`);
    else say('warning', `\`${r.file}\` is not run on the base here: ${r.why}. This job does not show it catches #${issue}.`);
  }
  if (!ran.length) return { ok: true, lines };
  const ok = ran.some((r) => r.state === 'caught');
  // With one test shown failing, the others' lines are only told, never a red of their own.
  if (ok) for (const l of lines) if (l.level === 'error') l.level = 'warning';
  return { ok, lines };
}

// ── Running it ────────────────────────────────────────────────────────────────────────────────────────────────────

function git(args, opts = {}) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr || r.error?.message}`);
  return r.stdout;
}

/**
 * A child's output, fenced so the runner reads no workflow command in it (#12345): a test that prints
 * `::notice::... fails on the code before this fix` must not pass as this job's own verdict. The token is new each run,
 * so the output cannot end the fence itself.
 */
export function fenced(output, token = randomBytes(16).toString('hex')) {
  if (!output) return '';
  return `::stop-commands::${token}\n${output}${output.endsWith('\n') ? '' : '\n'}::${token}::\n`;
}

function run(cmd, args, cwd) {
  console.log(`::group::${relative(ROOT, cwd) || '.'}$ ${cmd} ${args.join(' ')}`);
  // A run started from inside a node:test file (this script's own test) must not tell node:test it is nested.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(cmd, args, { cwd, env, encoding: 'utf8', maxBuffer: 256 << 20, timeout: 15 * 60_000 });
  process.stdout.write(fenced(`${r.stdout ?? ''}${r.stderr ?? ''}`));
  console.log('::endgroup::');
  return { status: r.status, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** The package a file belongs to: its nearest folder holding a package.json, and that file. */
function packageOf(path) {
  let dir = dirname(join(ROOT, path));
  while (dir.startsWith(ROOT)) {
    const file = join(dir, 'package.json');
    if (existsSync(file)) return { dir, json: JSON.parse(readFileSync(file, 'utf8')) };
    if (dir === ROOT) break;
    dir = dirname(dir);
  }
  return { dir: ROOT, json: {} };
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
};

/**
 * The turbo filter that builds what a package's tests import from the base: an app's dependencies (`X^...`; its own
 * tests run from source), a package's dependencies and itself (`X...`). Never `...X`, which selects X's dependents.
 */
export function buildFilter(name, isApp) {
  return `${name}${isApp ? '^' : ''}...`;
}

function runVitestPackage(pkg, files, out) {
  const results = [];
  const isApp = relative(ROOT, pkg.dir).startsWith('apps/');
  const name = pkg.json.name;
  if (name && pkg.dir !== ROOT) {
    // What its tests import: its dependencies' dist (an app's tests run from source), built from the base.
    const build = run('pnpm', ['turbo', 'run', 'build', `--filter=${buildFilter(name, isApp)}`], ROOT);
    if (build.status !== 0) return files.map((file) => ({ file, state: 'not-loaded', why: 'the base does not build' }));
  }
  const tsconfig = ['tsconfig.test.json', 'tsconfig.json'].find((c) => existsSync(join(pkg.dir, c)));
  const configs = vitestConfigs(pkg.json.scripts?.test);
  for (const file of files) {
    const rel = relative(pkg.dir, join(ROOT, file));
    if (tsconfig && /\.[cm]?tsx?$/.test(file)) {
      const probe = join(pkg.dir, 'tsconfig.bug-test-base.json');
      writeFileSync(probe, JSON.stringify({ extends: `./${tsconfig}`, compilerOptions: { noEmit: true }, include: [], files: [rel] }));
      try {
        const tsc = run(
          'node',
          [join(ROOT, 'tooling/scripts/tsc.mjs'), '-p', 'tsconfig.bug-test-base.json', '--noEmit', '--pretty', 'false'],
          pkg.dir,
        );
        const problems = importProblems(tsc.output, rel, readFileSync(join(ROOT, file), 'utf8'));
        if (problems.length) {
          results.push({ file, state: 'not-loaded', why: problems.join('; ') });
          continue;
        }
      } finally {
        rmSync(probe, { force: true });
      }
    }
    const reports = configs.map((config, i) => {
      const report = join(out, `${file.replaceAll('/', '_')}.${i}.json`);
      run(
        'pnpm',
        [
          'exec',
          'vitest',
          'run',
          ...(config ? ['--config', config] : []),
          '--passWithNoTests',
          '--reporter=json',
          `--outputFile=${report}`,
          rel,
        ],
        pkg.dir,
      );
      return readJson(report);
    });
    results.push({ file, ...judgeVitest(join(ROOT, file), reports), ...vitestNames(join(ROOT, file), reports) });
  }
  return results;
}

function runNode(file, out) {
  const reporter = join(out, 'reporter.mjs');
  const report = join(out, `${file.replaceAll('/', '_')}.node.jsonl`);
  run(
    'node',
    [
      '--test',
      `--test-reporter=${pathToFileURL(reporter).href}`,
      `--test-reporter-destination=${report}`,
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      file,
    ],
    ROOT,
  );
  const lines = existsSync(report)
    ? readFileSync(report, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : [];
  return { file, ...judgeNode(join(ROOT, file), lines), ...nodeNames(join(ROOT, file), lines) };
}

/**
 * The first candidate that is a `bug` issue, or ''. `read(n)` answers fetch's Response. An issue that can't be read (a
 * refusal or a network error) is checked as a bug: the bug test runs, rather than the job stopping.
 */
export async function bugOf(candidates, read, warn = (line) => console.log(`::warning::${line}`)) {
  for (const n of candidates) {
    let issue;
    try {
      const res = await read(n);
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      issue = await res.json();
    } catch (e) {
      warn(`could not read #${n} (${e.message}); the bug test runs for it`);
      return String(n);
    }
    if (!issue.pull_request && (issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) return String(n);
  }
  return '';
}

/**
 * Which `bug` issue the pull request fixes, written to GITHUB_OUTPUT as `issue=<n>` (empty: none). CI runs main's copy
 * of this script for it, so a pull request can't turn its own bug test off by changing this file. A link GitHub can't
 * be asked for leaves the body and the branch to decide, as before GitHub's links were read.
 */
async function which() {
  const event = readJson(process.env.GITHUB_EVENT_PATH ?? '') ?? {};
  const pr = event.pull_request ?? {};
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const named = bugCandidates({ body: pr.body, headRef: pr.head?.ref });
  let linked = [];
  try {
    const res = await githubFetch('https://api.github.com/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: linkQuery(repo, pr.number, named) }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const answer = await res.json();
    if (!answer?.data) throw new Error(answer?.errors?.[0]?.message ?? 'no data');
    linked = linkedCandidates(answer.data, named);
  } catch (e) {
    console.log(`::warning::could not read the issues GitHub links to this pull request (${e.message}); its body and branch decide`);
  }
  const bug = await bugOf([...new Set([...named, ...linked])], (n) =>
    githubFetch(`https://api.github.com/repos/${repo}/issues/${n}`, { headers }),
  );
  console.log(bug ? `this pull request fixes bug #${bug}` : 'this pull request closes no `bug` issue: nothing to check');
  let before = '';
  let after = '';
  const preFixNamed = bug ? namedPreFix(pr.body) : null;
  if (preFixNamed) {
    const get = async (path) => {
      const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, { headers });
      if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path.split('?')[0]}`);
      return res.json();
    };
    const issue = await get(`issues/${bug}`);
    if (issue.state === 'closed') {
      const at = await preFixOn(preFixNamed, issue, pr.base?.sha, get);
      if (at.error) throw new Error(`#${bug} is closed and this pull request names its pre-fix commit, but ${at.error}`);
      before = at.sha;
      const fix = await fixOn(namedFix(pr.body), before, issue, pr.base?.sha, get);
      if (fix.error) throw new Error(`#${bug} is closed and this pull request names its pre-fix commit, but ${fix.error}`);
      after = fix.sha;
      console.log(
        `#${bug} is closed: its tests run on ${before}, the code before its fix this pull request names, and on ${after} after it`,
      );
    }
  }
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `issue=${bug}\nbefore=${before}\nafter=${after}\n`);
}

/** Why `path` can't be a class check already on the default branch, or null: a test file the checkout holds. Pure. */
export function mainTestRefusal(path, exists) {
  if (!path || !TEST_NAME.test(path) || !isTestPath(path) || path.split('/').includes('..')) return `\`${path}\` is not a test file`;
  if (!exists(path)) return `\`${path}\` is not on the default branch`;
  return null;
}

/**
 * A class check already on the default branch, added by no fix and no later pull request, for closed bug `issueNumber`:
 * written to GITHUB_OUTPUT as the default branch's commit, the pre-fix commit (checked as `--which` checks a named one)
 * and the fix (fixOn), for the run that follows (`--tests`).
 */
async function mainTest(path, issueNumber, beforeNamed, fixNamed) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (p) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${p}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${p.split('?')[0]}`);
    return res.json();
  };
  const refused = mainTestRefusal(path, (f) => existsSync(join(ROOT, f)));
  if (refused) throw new Error(refused);
  if (!/^[0-9a-f]{7,40}$/i.test(beforeNamed ?? ''))
    throw new Error('a class check on the default branch needs --before <the pre-fix commit>');
  const issue = await get(`issues/${issueNumber}`);
  if (issue.pull_request || !(issue.labels ?? []).some((l) => (l.name ?? l) === 'bug'))
    throw new Error(`#${issueNumber} is not a \`bug\` issue`);
  if (issue.state !== 'closed') throw new Error(`#${issueNumber} is still open`);
  const head = git(['rev-parse', 'HEAD']).trim();
  const at = await preFixOn(beforeNamed, issue, head, get);
  if (at.error) throw new Error(at.error);
  const fix = await fixOn(fixNamed, at.sha, issue, head, get);
  if (fix.error) throw new Error(fix.error);
  console.log(`\`${path}\`, on the default branch, runs on ${at.sha} before #${issueNumber}'s fix and on ${fix.sha}`);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `sha=${head}\nbefore=${at.sha}\nafter=${fix.sha}\ntests=${path}\n`);
}

/** The merge commit of merged fix `prNumber` for bug `issueNumber`, written to GITHUB_OUTPUT as `sha=<commit>`. */
async function merged(prNumber, issueNumber) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (path) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path.split('?')[0]}`);
    return res.json();
  };
  const pr = await get(`pulls/${prNumber}`);
  const issue = await get(`issues/${issueNumber}`);
  const closedBy = [];
  for (let page = 1; page <= 10; page++) {
    const events = await get(`issues/${issueNumber}/events?per_page=100&page=${page}`);
    closedBy.push(...events.filter((e) => e.event === 'closed' && e.commit_id).map((e) => e.commit_id));
    if (events.length < 100) break;
  }
  let linked = [];
  try {
    const res = await githubFetch('https://api.github.com/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: linkQuery(repo, Number(prNumber)) }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    linked = linkedCandidates((await res.json())?.data);
  } catch (e) {
    console.log(
      `::warning::could not read the issues GitHub links to #${prNumber} (${e.message}); its body, branch and the bug's close decide`,
    );
  }
  const fix = mergedFix({ pr, issue, linked, closedBy });
  if (fix.error) throw new Error(fix.error);
  // A later test for a bug closed before it merged: its tests run on the pre-fix commit it names, as its own job would.
  let before = '';
  let after = '';
  const preFixNamed = namedPreFix(pr.body);
  if (preFixNamed && Date.parse(issue.closed_at ?? '') < Date.parse(pr.merged_at)) {
    const at = await preFixOn(preFixNamed, issue, fix.sha, get);
    if (at.error) throw new Error(`#${prNumber} is a later test for #${issueNumber} and names its pre-fix commit, but ${at.error}`);
    before = at.sha;
    const fixed = await fixOn(namedFix(pr.body), before, issue, fix.sha, get);
    if (fixed.error) throw new Error(`#${prNumber} is a later test for #${issueNumber}, but ${fixed.error}`);
    after = fixed.sha;
  }
  console.log(
    before
      ? `#${prNumber} merged as ${fix.sha}, a later test for bug #${issueNumber}: its tests run on ${before}, the code before its fix`
      : `#${prNumber} merged as ${fix.sha}, the fix for bug #${issueNumber}: its tests run on its first parent`,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${fix.sha}\nbefore=${before}\nafter=${after}\n`);
}

/** The tests of one run, by file: node:test files one by one, vitest files by package; `testOnly` names them unrun. */
function runTests(tests, out, testOnly = false) {
  const results = [];
  const vitest = new Map();
  for (const t of tests) {
    const text = readFileSync(join(ROOT, t.path), 'utf8');
    const pkg = packageOf(t.path);
    const kind = kindOf(t.path, text, pkg.json);
    if (kind === null) continue;
    if (testOnly) results.push({ file: t.path });
    else if (kind === 'node') results.push(runNode(t.path, out));
    else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), t.path] });
    else results.push({ file: t.path, state: 'gap', why: kind.gap });
  }
  for (const { pkg, files } of vitest.values()) results.push(...runVitestPackage(pkg, files, out));
  return results;
}

/**
 * A later test is shown catching the bug only where it flips on the fix itself: a test that failed by its own check on
 * the pre-fix commit must pass on the commit after it (`after`, the fix). On old code any test of a later feature fails
 * by its own assertion, so failing there alone shows nothing about this bug. Each caught result keeps its state when one
 * of its tests that failed there passes on the fix, else becomes `not-flipped`. Pure.
 */
export function flipped(results, afterResults, after) {
  return results.map((r) => {
    if (r.state !== 'caught') return r;
    const there = afterResults.find((a) => a.file === r.file);
    const flips = (r.caughtNames ?? []).filter((n) => (there?.passedNames ?? []).includes(n));
    if (flips.length) return { ...r, why: `${r.why}; it passes on the fix ${after.slice(0, 12)}` };
    return {
      ...r,
      state: 'not-flipped',
      why: `not one of its tests that failed there passes on the fix itself (${after.slice(0, 12)}: ${there ? `${there.state}, ${there.why}` : 'not run'})`,
    };
  });
}

function check(issue, base, before = null, afterRev = null, only = null) {
  if (git(['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('the checkout has changes of its own; run this on a clean checkout of the change');
  const head = git(['rev-parse', 'HEAD']).trim();
  const branch = spawnSync('git', ['symbolic-ref', '-q', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  const preFix = before ? git(['rev-parse', '--verify', `${before}^{commit}`]).trim() : null;
  const after = preFix ? git(['rev-parse', '--verify', `${afterRev || childOnMain(preFix)}^{commit}`]).trim() : null;
  if (only && !preFix) throw new Error('--tests runs tests already on the default branch, so it needs --before');
  const changed = only
    ? only.map((path) => ({ status: 'M', path }))
    : git(['diff', '--name-status', '--no-renames', base, 'HEAD'])
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split('\t'))
        .map(([status, path]) => ({ status: status[0], path }));
  // Every changed file a generated list: nothing goes back and nothing runs; its own check is named (see the top).
  const proof = preFix ? null : generatedProof(changed);
  const code = proof || preFix ? [] : changed.filter((c) => !isTestPath(c.path));
  const tests = proof ? [] : changed.filter((c) => c.status !== 'D' && isTestPath(c.path));
  const out = mkdtempSync(join(tmpdir(), 'bug-test-base-'));
  // The reporter runs from there: a change that adds it has it removed from the checkout below.
  copyFileSync(REPORTER, join(out, 'reporter.mjs'));
  let results = [];
  console.log(
    preFix
      ? `before the fix ${preFix.slice(0, 12)}: the checkout goes there; ${tests.length} test path(s) of this change come back from the head`
      : `base ${git(['rev-parse', '--short', base]).trim()}: ${code.length} changed file(s) go back to it; ${tests.length} test path(s) stay`,
  );
  // Every changed file a test: nothing goes back, so the base is the head; each test is named, not run (see the top).
  const testOnly = !proof && !preFix && code.length === 0;
  // The dependencies installed now: the head's, until a run on another commit installs that commit's.
  let installed = head;
  const atHead = (path) => {
    const r = spawnSync('git', ['show', `${head}:${path}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20 });
    return r.status === 0 ? r.stdout : null;
  };
  /** The checkout at `rev`, with the change's tests and the test support they reach from the head. */
  const testsAt = (rev) => {
    git(['checkout', '-q', '--force', '--detach', rev]);
    for (const t of tests) git(['checkout', head, '--', t.path]);
    const support = supportFiles(
      tests.map((t) => t.path),
      atHead,
    );
    for (const f of support) git(['checkout', head, '--', f]);
    if (support.length) console.log(`test support from the head beside the tests: ${support.join(', ')}`);
    const lock = spawnSync('git', ['diff', '--quiet', installed, rev, '--', 'pnpm-lock.yaml'], { cwd: ROOT });
    if (lock.status !== 0) {
      if (run('pnpm', ['install', '--frozen-lockfile'], ROOT).status !== 0)
        throw new Error(`the dependencies of ${rev.slice(0, 12)} do not install`);
      installed = rev;
    }
  };
  try {
    if (preFix) testsAt(preFix);
    for (const c of code) {
      if (c.status === 'A') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', base, '--', c.path]);
    }
    results = runTests(tests, out, testOnly);
    const caught = new Set(results.filter((r) => r.state === 'caught').map((r) => r.file));
    if (preFix && caught.size) {
      console.log(`the fix ${after.slice(0, 12)}: each test shown failing before it runs again there, where it must pass`);
      testsAt(after);
      results = flipped(
        results,
        runTests(
          tests.filter((t) => caught.has(t.path)),
          out,
        ),
        after,
      );
    }
  } finally {
    if (preFix) git(['checkout', '-q', '--force', ...(branch ? [branch] : ['--detach', head])]);
    for (const c of code) {
      if (c.status === 'D') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', 'HEAD', '--', c.path]);
    }
    git(['reset', '--quiet']);
    rmSync(out, { recursive: true, force: true });
  }
  const v = verdict({ issue, results, testOnly, generated: proof && { files: changed.map((c) => c.path), checks: proof } });
  const summary = [
    preFix
      ? `### A test for #${issue}, run on ${preFix.slice(0, 12)}, the code before its fix that this pull request names, and on the fix ${after.slice(0, 12)}`
      : `### A test for #${issue}, run on the code before the fix`,
    '',
  ];
  for (const l of v.lines) {
    console.log(`::${l.level}::${l.text}`);
    summary.push(`- ${l.level === 'notice' && !testOnly && !proof ? 'shown failing' : l.level}: ${l.text}`);
  }
  summary.push(
    '',
    proof && v.ok
      ? 'Not run on the base: the fix is a generated list, proven by its own check.'
      : testOnly && v.ok
        ? 'Not run on the base: the fix is in the tests.'
        : v.ok
          ? 'Shown failing on the base.'
          : 'Not shown failing on the base.',
  );
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  console.log(summary.join('\n'));
  return v.ok;
}

async function main(argv) {
  if (argv.includes('--which')) return which();
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const issue = arg('--issue');
  const usage =
    'usage: node tooling/ci/bug-test-base.mjs --issue <n> [--base <rev>] [--before <rev> [--after <rev>] [--tests <a,b>]] | --which | --merged <pr> --issue <n> | --main-test <path> --issue <n> --before <sha> [--fix <sha>]';
  if (!/^\d+$/.test(issue ?? '')) throw new Error(usage);
  if (argv.includes('--merged')) {
    if (!/^\d+$/.test(arg('--merged') ?? '')) throw new Error(usage);
    return merged(Number(arg('--merged')), Number(issue));
  }
  if (argv.includes('--main-test')) return mainTest(arg('--main-test'), Number(issue), arg('--before'), arg('--fix') || null);
  const only = arg('--tests') ? arg('--tests').split(',').filter(Boolean) : null;
  if (!check(Number(issue), arg('--base') ?? 'HEAD^1', arg('--before') || null, arg('--after') || null, only)) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.log(`::error::bug-test-base: ${e.message}`);
    process.exitCode = 1;
  });
}
