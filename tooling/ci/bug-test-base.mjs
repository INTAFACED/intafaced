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
 * A change that alters only comments (`commentOnly`, #13194) leaves the code before the fix and after it the same, so no
 * test can fail on one and pass on the other: it passes with a notice saying so.
 *
 * It changes the checkout and puts the changed files back at the end; files the base's build writes (`dist/`) stay.
 * Run it on a clean checkout of the change:
 *
 *   node tooling/ci/bug-test-base.mjs --issue <n> [--base <rev>]      (default base: HEAD^1)
 *   node tooling/ci/bug-test-base.mjs --which                         (CI: which bug issues the pull request fixes)
 *
 * A fix that merged before this job existed, or whose pull request was not linked to its bug, was never shown so. The
 * Bug test on a merged fix workflow (.github/workflows/bug-test-merged.yml) replays one, started by hand on the default
 * branch with the bug and the merged pull request: `--merged` ties them only by records nobody can edit later (the
 * bug's last close names the pull request or its merge commit), and the same run then judges the merge commit against
 * its first parent, the code before the fix, installing it with `--install` so that nothing of the fix's runs outside
 * this script's fenced output. There each test shown failing on the base runs again on the merge commit, and only one
 * that passes there is shown: "`<test>` fails on the code before this fix and passes on the fix" (a test that has
 * rotted since its merge fails on both and shows nothing):
 *
 *   node tooling/ci/bug-test-base.mjs --merged <pr> --issue <n>       (CI: the merge commit a merged fix replays)
 *   node tooling/ci/bug-test-base.mjs --issue <n> --base HEAD^1 --install
 *
 * A check written after a bug's fix, in a pull request of its own, has no code before it that still holds the bug: its
 * merge commit's first parent already has the fix. The Bug test on the found code workflow
 * (.github/workflows/bug-test-found.yml, project-state#4434) replays one on the code the bug was found on: started by
 * hand on the default branch with the bug, the merged pull request that adds the check and the commit the bug was found
 * on. `--found-fix` ties the pull request to the bug only by its merge commit's own message (a closing word for the
 * bug, as the pull request read when it merged), and takes the found commit only when it is on the default branch's
 * history before that merge. Which commit the bug was found on is the bug's own record (the beta build the walk saw),
 * and the reader of this run (project-state tooling/board/four.mjs) counts it only when the commit it names is that
 * record's: this run names it in its verdict. `--found-code` then checks out that commit whole, installs it, puts the
 * check files in as main has them and runs them; then the same on main. Only a check that fails there by its own
 * check and passes on main is shown: "`<test>` fails on the code #N was found on (<sha>) and passes on main":
 *
 *   node tooling/ci/bug-test-base.mjs --found-fix <pr> --issue <n> --found <sha>   (CI: the check and the found commit)
 *   node tooling/ci/bug-test-base.mjs --issue <n> --found-code <sha> --files '<path> ...'
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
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
/** A Java test in a Maven layout (`packages/sbe-codec/src/test/java/...Test.java`, #7232). */
const JAVA_TEST = /(?:^|\/)src\/test\/java\/.+\.java$/;
/**
 * A shared helper only tests import, by its name (`desk-render.test-util.tsx`, `recorded-venue.testkit.ts`): kept at the
 * head with the tests, never run as one (#13448's test-only fix renamed an export in one and failed here). No product
 * file imports either kind; a `testing/` folder is not one, as product fakes and published subpaths import from it.
 */
const TEST_HELPER = /\.(?:test-util|testkit)\.[cm]?[jt]sx?$/;
// `render-record`: the Customer app's recorded render, a snapshot compare-parts.tsx compares against (#13817).
const TEST_DIRS = new Set(['__tests__', '__fixtures__', '__snapshots__', 'fixtures', 'tests', 'test', 'render-record']);
/** The errors that are a test's own check failing. */
export const OWN_CHECK = /^(?:AssertionError|TestingLibraryElementError)\b/;
// Vitest re-stacks a failed `rejects`/`resolves` matcher on the Error its getter made, so the first line says `Error:`
// and the first frame is that getter (#11484). A promise that rejected where the test awaited a value is the code
// throwing, judged as a thrown error is.
const ASYNC_MATCHER = /^\s*at \S*__VITEST_(?:REJECTS|RESOLVES)__\b/;
const REJECTED_NOT_RESOLVED = /^Error: promise rejected .* instead of resolving$/;
// fast-check's failure of a property (fc.assert), its counterexample and shrinking below it.
const PROPERTY_FAILED = /^Error: Property failed after \d+ tests?$/;
/** The compiler's words for an import the base does not have: no such module, no such export. */
export const IMPORT_CODES = new Set([2305, 2307, 2459, 2460, 2614, 2724, 2792]);

/** A path that is part of the tests: kept at the head while every other changed file goes back to the base. */
export function isTestPath(path) {
  if (TEST_NAME.test(path) || TEST_HELPER.test(path) || JOURNEY.test(path) || path.endsWith('.snap')) return true;
  if (/^crates\/[^/]+\/tests\//.test(path)) return true;
  return path
    .split('/')
    .slice(0, -1)
    .some((d) => TEST_DIRS.has(d));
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

/**
 * A vitest failure message that is the test's own check: an assertion, a query, a `rejects`/`resolves` matcher, or a
 * fast-check property whose counterexample failed one of those (`Got AssertionError: ...`, which fast-check writes only
 * when the property is run with `{ includeErrorInReport: true }`: vitest's report drops the error's `cause`).
 */
export function ownVitestCheck(message) {
  const lines = String(message ?? '')
    .split('\n')
    .filter((l) => l.trim() !== '');
  const first = lines[0]?.trim() ?? '';
  if (OWN_CHECK.test(first)) return true;
  if (PROPERTY_FAILED.test(first)) return lines.some((l) => /^Got (?:AssertionError|TestingLibraryElementError)\b/.test(l.trim()));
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
  if (caught)
    return { state: 'caught', test: caught.fullName, why: `${caught.fullName}: ${firstLine(caught.failureMessages.find(ownVitestCheck))}` };
  const fileError = entries.map((e) => firstLine(e.message)).find(Boolean);
  if (fileError && !tests.length) return { state: 'not-loaded', why: fileError };
  if (failed.length) {
    const message = String(failed[0].failureMessages?.[0] ?? '');
    const hint =
      PROPERTY_FAILED.test(firstLine(message)) && !/^\s*Got /m.test(message)
        ? '; run its fc.assert with { includeErrorInReport: true } so the failure names its assertion'
        : '';
    return { state: 'other-error', why: `${failed[0].fullName}: ${firstLine(message) || 'failed'}${hint}` };
  }
  if (fileError) return { state: 'other-error', why: fileError };
  if (!tests.some((t) => t.status === 'passed')) return { state: 'no-tests', why: 'every test in it was skipped' };
  const passed = tests.filter((t) => t.status === 'passed').map((t) => t.fullName);
  return { state: 'passes', passed, why: `${passed.length} test(s) passed` };
}

/** The same from the node:test reporter's lines (bug-test-base-reporter.mjs). */
export function judgeNode(absFile, lines) {
  const events = lines.filter((e) => !e.file || e.file === absFile);
  const own = (e) => e.error && (e.error.code === 'ERR_ASSERTION' || OWN_CHECK.test(e.error.name));
  // A skipped or TODO test's failure is not a check: node:test lets it fail and the run pass.
  const caught = events.find((e) => !e.passed && !e.skipped && own(e));
  if (caught) return { state: 'caught', test: caught.name, why: `${caught.name}: ${caught.error.name}: ${caught.error.message}` };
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
  const passed = events.filter((e) => e.passed && !e.skipped).map((e) => e.name);
  return { state: 'passes', passed, why: `${passed.length} test(s) passed` };
}

/**
 * A test file's outcome held to its run's exit statuses (#4322): a report saying a check failed counts only when a run
 * that wrote it failed too. A report is a file any process the tests start can write, so a run that passed cannot have
 * it show a check failing. Pure.
 */
export function agreed(result, statuses) {
  // A status that is not a number (a run killed or timed out: null) is no evidence either way.
  if (result.state !== 'caught' || statuses.some((s) => Number.isInteger(s) && s !== 0)) return result;
  return { state: 'other-error', why: `its report says ${result.why}, but its test run passed, so the report is not the run's own` };
}

/**
 * A vitest file's outcome over its package's configs, each report held to its own config's run (GPT's third read on
 * project-state#4324): one config's failed run never vouches for another config's report. `runs`: [{ report, status }].
 * Shown failing when one config's report says so and that config's run failed; else as all reports read together,
 * where a failure no single run vouches for is not shown failing. Pure.
 */
export function judgeVitestRuns(absFile, runs) {
  const caught = runs.map((r) => agreed(judgeVitest(absFile, [r.report]), [r.status])).find((r) => r.state === 'caught');
  if (caught) return caught;
  return agreed(
    judgeVitest(
      absFile,
      runs.map((r) => r.report),
    ),
    [],
  );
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
export function verdict({ issue, results, testOnly = false, generated = null, onFix = false }) {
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
    if (r.state === 'caught' && onFix && r.onFix !== 'passes')
      say(
        'error',
        `\`${r.file}\` fails on the code before this fix by its own check (${r.why}), but it does not pass on the fix either (${r.onFix ?? 'not run'}), so it does not show the fix.`,
      );
    else if (r.state === 'caught' && onFix)
      say('notice', `\`${r.file}\` fails on the code before this fix and passes on the fix, by its own check (${r.why}).`);
    else if (r.state === 'caught') say('notice', `\`${r.file}\` fails on the code before this fix, by its own check (${r.why}).`);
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
    else if (r.state === 'no-tests')
      say('error', `\`${r.file}\` ran no test on the code before this fix (${r.why}), so it is not shown failing.`);
    else say('warning', `\`${r.file}\` is not run on the base here: ${r.why}. This job does not show it catches #${issue}.`);
  }
  if (!ran.length) return { ok: true, lines };
  const ok = ran.some((r) => r.state === 'caught' && (!onFix || r.onFix === 'passes'));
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
  // Nor are the runner's command files named to it: what it runs reaches the job only through the fenced output.
  for (const name of ['GITHUB_ENV', 'GITHUB_PATH', 'GITHUB_OUTPUT', 'GITHUB_STATE', 'GITHUB_STEP_SUMMARY']) delete env[name];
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
    const runs = configs.map((config, i) => {
      const report = join(out, `${file.replaceAll('/', '_')}.${i}.json`);
      const r = run(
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
      return { report: readJson(report), status: r.status };
    });
    results.push({ file, ...judgeVitestRuns(join(ROOT, file), runs), statuses: runs.map((x) => x.status) });
  }
  return results;
}

function runNode(file, out) {
  const reporter = join(out, 'reporter.mjs');
  const report = join(out, `${file.replaceAll('/', '_')}.node.jsonl`);
  const r = run(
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
  return { file, ...agreed(judgeNode(join(ROOT, file), lines), [r.status]), statuses: [r.status] };
}

/**
 * Every candidate that is a `bug` issue, in order (#14294: a pull request that fixes several gets each one judged).
 * `read(n)` answers fetch's Response. An issue that can't be read (a refusal or a network error) is checked as a bug: the
 * bug test runs for it, rather than the job stopping.
 */
export async function bugsOf(candidates, read, warn = (line) => console.log(`::warning::${line}`)) {
  const bugs = [];
  for (const n of candidates) {
    let issue;
    try {
      const res = await read(n);
      if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
      issue = await res.json();
    } catch (e) {
      warn(`could not read #${n} (${e.message}); the bug test runs for it`);
      bugs.push(String(n));
      continue;
    }
    if (!issue.pull_request && (issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) bugs.push(String(n));
  }
  return bugs;
}

/** The first candidate that is a `bug` issue, or '' (the pre-push check's one claim branch). */
export async function bugOf(candidates, read, warn) {
  return (await bugsOf(candidates, read, warn))[0] ?? '';
}

/**
 * How many bugs one pull request's `Bug test on the base` job judges: ci.yml holds one judging step per slot, named after
 * its bug (`issue`, `issue_2` … `issue_<BUG_SLOTS>`), since a job's steps are fixed before it runs. project-state's
 * escaped-bugs count reads each bug's green judging step by its number (tooling/board/four.mjs judgedFor).
 */
export const BUG_SLOTS = 5;

/**
 * The `--which` outputs for `bugs`: `issue=<first>` and `issue_<k>=<k-th>` for every slot (empty where there is none),
 * or a refusal when there are more bugs than slots: none of them is left unjudged in silence.
 */
export function whichOutputs(bugs) {
  if (bugs.length > BUG_SLOTS)
    return {
      refusal: `this pull request fixes ${bugs.length} bugs (${bugs.map((b) => `#${b}`).join(', ')}), and the Bug test on the base judges at most ${BUG_SLOTS} in one pull request: split it, or add a judging step to ci.yml's bug-test job and raise BUG_SLOTS in tooling/ci/bug-test-base.mjs`,
    };
  const lines = [`issue=${bugs[0] ?? ''}`];
  for (let k = 2; k <= BUG_SLOTS; k++) lines.push(`issue_${k}=${bugs[k - 1] ?? ''}`);
  return { lines };
}

/**
 * Which `bug` issues the pull request fixes, written to GITHUB_OUTPUT as `issue=<first>` and `issue_<k>=<k-th>` (empty:
 * none; whichOutputs). CI runs main's copy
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
  const bugs = await bugsOf([...new Set([...named, ...linked])], (n) =>
    githubFetch(`https://api.github.com/repos/${repo}/issues/${n}`, { headers }),
  );
  const out = whichOutputs(bugs);
  if (out.refusal) {
    console.log(`::error::${out.refusal}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    bugs.length
      ? `this pull request fixes ${bugs.length === 1 ? 'bug' : 'bugs'} ${bugs.map((b) => `#${b}`).join(', ')}`
      : 'this pull request closes no `bug` issue: nothing to check',
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${out.lines.join('\n')}\n`);
}

/**
 * Whether merged pull request `pr` (GitHub's pull request record) is bug `issue`'s fix, read only from records nobody can
 * edit later: the issue's last close, as GitHub recorded it when it happened, names that pull request or its merge commit
 * in this repository (`closer`: `{ commit, pr, repo }`, the commit from the closed event or the pull request from the
 * close's own link, and the repository GitHub names for it). Its body, its branch and links added since are not read.
 * `files`: GitHub's list of its changed files (`{ filename, previous_filename }`), whole (`pr.changed_files` of them).
 * A fix that changes `.github/` (a rename's old path too) is not judged by a run of CI it changed, and one that changes
 * the dependencies is not judged at all: the replay installs the merge commit's, and the code before the fix would run
 * on them (DEPENDENCY_FILES). Pure: `{ sha }` or `{ refusal }`.
 */
export function mergedFix({ pr, issue, files = [], closer = {}, main = 'main', repo = 'INTAFACED/intafaced' }) {
  const n = pr?.number;
  if (!pr?.merged_at || !pr.merge_commit_sha) return { refusal: `#${n} is not merged` };
  if (pr.base?.ref !== main) return { refusal: `#${n} merged into ${pr.base?.ref}, not ${main}` };
  if (!issue || issue.pull_request) return { refusal: `#${issue?.number} is not an issue` };
  if (!(issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) return { refusal: `#${issue.number} is not a \`bug\` issue` };
  if (issue.state !== 'closed') return { refusal: `#${issue.number} is open: only its close ties a fix to it` };
  const here = closer.repo === repo;
  const byCommit = here && Boolean(closer.commit) && closer.commit === pr.merge_commit_sha;
  const byPr = here && closer.pr != null && Number(closer.pr) === n;
  if (!byCommit && !byPr) {
    const named = closer.commit
      ? `commit ${String(closer.commit).slice(0, 12)}`
      : closer.pr != null
        ? `#${closer.pr}`
        : 'no commit or pull request';
    if (closer.repo !== repo && (closer.commit || closer.pr != null))
      return { refusal: `#${issue.number}'s last close names ${named} of ${closer.repo ?? 'no named repository'}, not of ${repo}` };
    return { refusal: `#${issue.number}'s last close names ${named}, not #${n} or its merge commit, so #${n} is not shown to be its fix` };
  }
  if (files.length !== Number(pr.changed_files))
    return { refusal: `GitHub listed ${files.length} of #${n}'s ${pr.changed_files} changed files, so its change is not read whole` };
  const paths = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const deps = paths.filter(isDependencyFile);
  if (deps.length)
    return {
      refusal: `#${n} changes ${deps.map((f) => `\`${f}\``).join(', ')}: its tests would run the code before it on the dependencies it brought, so it is not replayed`,
    };
  const ci = paths.filter((f) => f.startsWith('.github/'));
  if (ci.length)
    return { refusal: `#${n} changes ${ci.map((f) => `\`${f}\``).join(', ')}: a fix that changes CI is not judged by a run of it` };
  return { sha: pr.merge_commit_sha };
}

/** The files that set what an install puts in place: a change to one makes the merge commit's install not the base's. */
const DEPENDENCY_FILES = /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|\.pnpmfile\.cjs)$/;
export const isDependencyFile = (path) => DEPENDENCY_FILES.test(path);

/** The GraphQL query for what GitHub recorded as closing issue `number` the last time it closed. */
export function closerQuery(repo, number) {
  const [owner, name] = String(repo).split('/');
  return `query { repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { issue(number: ${Number(number)}) { timelineItems(itemTypes: [CLOSED_EVENT], last: 1) { nodes { ... on ClosedEvent { closer { __typename ... on PullRequest { number repository { nameWithOwner } } ... on Commit { oid repository { nameWithOwner } } } } } } } } }`;
}

/** closerQuery's answer as `{ commit, repo }` or `{ pr, repo }`, empty where GitHub names neither. Pure. */
export function closerOf(data) {
  const c = data?.repository?.issue?.timelineItems?.nodes?.at(-1)?.closer;
  const repo = c?.repository?.nameWithOwner;
  if (c?.__typename === 'PullRequest') return { pr: Number(c.number), repo };
  if (c?.__typename === 'Commit') return { commit: c.oid, repo };
  return {};
}

/**
 * The merge commit a merged fix replays, written to GITHUB_OUTPUT as `sha=<sha>`: main's copy of this script reads the
 * pull request, its files, the bug and its close, and refuses (`mergedFix`) unless the close ties them and the merge
 * commit is on the default branch's history. A record it can't read stops it: nothing is judged on a guess.
 */
async function merged(prNumber, issueNumber) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const main = process.env.DEFAULT_BRANCH || 'main';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (path) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return res.json();
  };
  const all = async (path) => {
    const out = [];
    for (let page = 1; ; page += 1) {
      const got = await get(`${path}?per_page=100&page=${page}`);
      out.push(...got);
      if (got.length < 100) return out;
    }
  };
  const pr = await get(`pulls/${prNumber}`);
  const issue = await get(`issues/${issueNumber}`);
  const files = (await all(`pulls/${prNumber}/files`)).map((f) => ({ filename: f.filename, previous_filename: f.previous_filename }));
  const closed = (await all(`issues/${issueNumber}/events`)).filter((e) => e.event === 'closed').at(-1);
  let link = {};
  try {
    const res = await githubFetch('https://api.github.com/graphql', {
      method: 'POST',
      headers,
      body: JSON.stringify({ query: closerQuery(repo, issueNumber) }),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const answer = await res.json();
    if (!answer?.data) throw new Error(answer?.errors?.[0]?.message ?? 'no data');
    link = closerOf(answer.data);
  } catch (e) {
    console.log(
      `::warning::could not read what GitHub recorded as closing #${issueNumber} (${e.message}); only its closed event's commit can tie it`,
    );
  }
  // The closed event's commit, in the repository its own address names; else the close's link, with its repository.
  const commitRepo = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/commits\//.exec(closed?.commit_url ?? '')?.[1];
  const closer = closed?.commit_id ? { commit: closed.commit_id, repo: commitRepo } : link;
  const fix = mergedFix({ pr, issue, files, closer, main, repo });
  if (fix.refusal) throw new Error(fix.refusal);
  const onMain = await get(`compare/${main}...${fix.sha}`);
  if (!['behind', 'identical'].includes(onMain.status))
    throw new Error(`#${prNumber}'s merge commit ${fix.sha.slice(0, 12)} is not on ${main}'s history (${onMain.status})`);
  console.log(
    `#${prNumber} merged as ${fix.sha.slice(0, 12)} on ${main}, and #${issueNumber}'s last close names it: its tests are judged there`,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${fix.sha}\n`);
}

/**
 * Whether merged pull request `pr` adds a check for bug `issue` that may be replayed on the code the bug was found on
 * (`found`: the commit GitHub resolved the named one to, `{ sha, onMain, beforeMerge }`). Read only from records nobody
 * can edit later: its merge commit's message (`message`, the pull request's words as it merged) names the bug with a
 * closing word; its body, its branch and links added since are not read. `files`: GitHub's list of its changed files
 * (`{ filename, status, previous_filename }`), whole. A pull request that changes `.github/` is not judged by a run of
 * CI it changed. Pure: `{ sha, files }` (the checks it adds or changes, runnable here) or `{ refusal }`.
 */
export function foundFix({ pr, issue, files = [], message = '', found = {}, main = 'main' }) {
  const n = pr?.number;
  if (!pr?.merged_at || !pr.merge_commit_sha) return { refusal: `#${n} is not merged` };
  if (pr.base?.ref !== main) return { refusal: `#${n} merged into ${pr.base?.ref}, not ${main}` };
  if (!issue || issue.pull_request) return { refusal: `#${issue?.number} is not an issue` };
  if (!(issue.labels ?? []).some((l) => (l.name ?? l) === 'bug')) return { refusal: `#${issue.number} is not a \`bug\` issue` };
  if (issue.state !== 'closed') return { refusal: `#${issue.number} is open: a check counts for a fixed bug only` };
  if (!bugCandidates({ body: message }).includes(Number(issue.number)))
    return { refusal: `#${n}'s merge commit does not say it fixes or closes #${issue.number}, so its check is not shown to be that bug's` };
  if (files.length !== Number(pr.changed_files))
    return { refusal: `GitHub listed ${files.length} of #${n}'s ${pr.changed_files} changed files, so its change is not read whole` };
  const ci = files.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean)).filter((f) => f.startsWith('.github/'));
  if (ci.length)
    return { refusal: `#${n} changes ${ci.map((f) => `\`${f}\``).join(', ')}: a check that changes CI is not judged by a run of it` };
  const checks = files.filter((f) => f.status !== 'removed' && TEST_NAME.test(f.filename)).map((f) => f.filename);
  if (!checks.length) return { refusal: `#${n} adds or changes no test file that runs here` };
  if (!/^[0-9a-f]{40}$/.test(found.sha ?? '')) return { refusal: 'the commit the bug was found on is not a commit of this repository' };
  if (!found.onMain) return { refusal: `the found commit ${found.sha.slice(0, 12)} is not on ${main}'s history` };
  if (!found.beforeMerge)
    return { refusal: `the found commit ${found.sha.slice(0, 12)} is not before #${n}'s merge, so the check was already there` };
  return { sha: found.sha, files: checks };
}

/**
 * The check a merged pull request adds for a bug and the commit the bug was found on, written to GITHUB_OUTPUT as
 * `sha=<found commit>` and `files=<checks>`: main's copy of this script reads the pull request, its files, its merge
 * commit, the bug and the named commit, and refuses (`foundFix`) unless they hold. A record it can't read stops it.
 */
async function foundSetup(prNumber, issueNumber, named) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'INTAFACED/intafaced';
  const main = process.env.DEFAULT_BRANCH || 'main';
  const headers = { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json' };
  const get = async (path) => {
    const res = await githubFetch(`https://api.github.com/repos/${repo}/${path}`, { headers });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
    return res.json();
  };
  const all = async (path) => {
    const out = [];
    for (let page = 1; ; page += 1) {
      const got = await get(`${path}?per_page=100&page=${page}`);
      out.push(...got);
      if (got.length < 100) return out;
    }
  };
  if (!/^[0-9a-f]{10,40}$/.test(named ?? '')) throw new Error('--found takes the commit the bug was found on, 10 to 40 hex digits');
  const pr = await get(`pulls/${prNumber}`);
  const issue = await get(`issues/${issueNumber}`);
  const files = (await all(`pulls/${prNumber}/files`)).map((f) => ({
    filename: f.filename,
    status: f.status,
    previous_filename: f.previous_filename,
  }));
  const message = pr.merge_commit_sha ? ((await get(`commits/${pr.merge_commit_sha}`)).commit?.message ?? '') : '';
  const sha = (await get(`commits/${named}`)).sha;
  const onMain = ['behind', 'identical'].includes((await get(`compare/${main}...${sha}`)).status);
  const beforeMerge = pr.merge_commit_sha ? (await get(`compare/${sha}...${pr.merge_commit_sha}`)).status === 'ahead' : false;
  const fix = foundFix({ pr, issue, files, message, found: { sha, onMain, beforeMerge }, main });
  if (fix.refusal) throw new Error(fix.refusal);
  console.log(
    `#${prNumber}'s merge commit fixes #${issueNumber}; its checks ${fix.files.join(', ')} are judged on ${sha.slice(0, 12)} and on ${main}`,
  );
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\nfiles=${fix.files.join(' ')}\n`);
}

/** A workflow command's message as the runner reads it: a test's name or error may hold `%` or a line break (#4322). */
export function commandData(text) {
  return String(text).replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/** A comment a tool reads (a lint or type directive, a scan's allowance, a bundler's hint): code here. */
const TOOL_COMMENT =
  /@(?:ts-|vite|jsx|license|preserve)|[#@]__[A-Z]|[#@] source(?:Mapping)?URL|webpack|^\/\s*<|\w-(?:allow|disable|ignore|keep|ok|skip)\b/i;

/**
 * Whether the change from `base` to HEAD (`changedStatus`: its `--name-status`) alters no code, only comments: every file
 * is JavaScript or TypeScript changed in place, and holds the same syntax tree (its strings and JSX text exactly) and the
 * same characters, blank space and comments aside. What can't be read for certain is code: another kind of file, one
 * that does not parse, or a checkout without the parser. So is a test file: its runner reads its comments
 * (`// Stack: fresh`, the whole fix in #8478).
 */
export function commentOnly(base, changedStatus) {
  const source = (c) => c.status === 'M' && /\.[cm]?[jt]sx?$/.test(c.path) && !isTestPath(c.path);
  if (!changedStatus.length || !changedStatus.every(source)) return false;
  // A file's mode changes with status M too.
  if (git(['diff', '--summary', '--no-renames', base, 'HEAD']).trim()) return false;
  let parseSync;
  try {
    // CI runs main's copy of this script from a folder with nothing installed: the checkout it judges has the parser.
    const require = createRequire(import.meta.url);
    ({ parseSync } = require(require.resolve('oxc-parser', { paths: [ROOT, dirname(fileURLToPath(import.meta.url))] })));
  } catch {
    return false;
  }
  const codeOf = (rev, path) => {
    const text = git(['show', `${rev}:${path}`]);
    const { program, comments, errors } = parseSync(path, text);
    if (errors.length) return null;
    let rest = text;
    for (const c of comments.toReversed()) if (!TOOL_COMMENT.test(c.value)) rest = rest.slice(0, c.start) + rest.slice(c.end);
    const place = (k, v) => (k === 'start' || k === 'end' ? undefined : typeof v === 'bigint' ? String(v) : v);
    return JSON.stringify(program, place) + rest.replace(/\s+/g, '');
  };
  return changedStatus.every(({ path }) => {
    const before = codeOf(base, path);
    return before !== null && before === codeOf('HEAD', path);
  });
}

function check(issue, base, { onFix = false } = {}) {
  if (git(['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('the checkout has changes of its own; run this on a clean checkout of the change');
  const changed = git(['diff', '--name-status', '--no-renames', base, 'HEAD'])
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'))
    .map(([status, path]) => ({ status: status[0], path }));
  if (commentOnly(base, changed)) {
    const text = `this fix for #${issue} changes only comments or blank space: the code is the same with and without it, so no test can show it and none is needed.`;
    console.log(`::notice::${text}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- notice: ${text}\n`);
    return true;
  }
  // Every changed file a generated list: nothing goes back and nothing runs; its own check is named (see the top).
  const proof = generatedProof(changed);
  const code = proof ? [] : changed.filter((c) => !isTestPath(c.path));
  const tests = proof ? [] : changed.filter((c) => c.status !== 'D' && isTestPath(c.path));
  // What goes back: the code, and every file the fix deleted, a helper under a tests/ folder too, since base code may
  // import it (#14406). A deleted test is not in `tests`, so it never runs; it does not make the fix more than tests.
  const back = proof ? [] : changed.filter((c) => !isTestPath(c.path) || c.status === 'D');
  const out = mkdtempSync(join(tmpdir(), 'bug-test-base-'));
  // The reporter runs from there: a change that adds it has it removed from the checkout below.
  copyFileSync(REPORTER, join(out, 'reporter.mjs'));
  const results = [];
  console.log(
    `base ${git(['rev-parse', '--short', base]).trim()}: ${code.length} changed file(s) go back to it; ${tests.length} test path(s) stay`,
  );
  // Every changed file a test: nothing goes back, so the base is the head; each test is named, not run (see the top).
  const testOnly = !proof && code.length === 0;
  try {
    for (const c of back) {
      if (c.status === 'A') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', base, '--', c.path]);
    }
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
  } finally {
    for (const c of back) {
      if (c.status === 'D') rmSync(join(ROOT, c.path), { force: true });
      else git(['checkout', 'HEAD', '--', c.path]);
    }
    git(['reset', '--quiet']);
  }
  try {
    // A replay (--install) runs each test shown failing again on the fix itself: one that fails there too has rotted
    // since its merge (a date, a runtime, a setup it no longer gets) and shows nothing about the fix.
    if (onFix) runOnFix(results, out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  const v = verdict({ issue, results, testOnly, onFix, generated: proof && { files: changed.map((c) => c.path), checks: proof } });
  const summary = [`### A test for #${issue}, run on the code before the fix`, ''];
  for (const l of v.lines) {
    console.log(`::${l.level}::${commandData(l.text)}`);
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
  // The summary holds test names and errors: fenced, so none of their lines is read as a command (#4322).
  process.stdout.write(fenced(summary.join('\n')));
  return v.ok;
}

/** Each test shown failing on the base, run again on the head (the fix), its outcome kept as `onFix`. */
function runOnFix(results, out) {
  const caught = results.filter((r) => r.state === 'caught');
  // The base run's reports go first, so a head run that writes none can't be read as the base's.
  for (const f of readdirSync(out)) if (f !== 'reporter.mjs') rmSync(join(out, f), { force: true });
  const again = [];
  const vitest = new Map();
  for (const r of caught) {
    const pkg = packageOf(r.file);
    const kind = kindOf(r.file, readFileSync(join(ROOT, r.file), 'utf8'), pkg.json);
    if (kind === 'node') again.push(runNode(r.file, out));
    else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), r.file] });
  }
  for (const { pkg, files } of vitest.values()) again.push(...runVitestPackage(pkg, files, out));
  for (const r of caught) {
    const h = again.find((a) => a.file === r.file);
    r.onFix = h?.state === 'passes' ? 'passes' : h ? `${h.state}: ${h.why}` : 'not run';
  }
}

/**
 * The verdict of a check replayed on the code bug `issue` was found on (`sha`) and on main: `before` and `after`, each
 * file's outcome there. Shown only when it fails on the found code by its own check and passes on main. Pure.
 */
export function foundVerdict({ issue, sha, before, after }) {
  const lines = [];
  const say = (level, text) => lines.push({ level, text });
  for (const b of before) {
    const a = after.find((x) => x.file === b.file);
    const same = a?.state === 'passes' && (a.passed ?? []).includes(b.test) && (a.statuses ?? []).every((x) => x === 0);
    if (b.state === 'caught' && same)
      say('notice', `\`${b.file}\` fails on the code #${issue} was found on (${sha}) and passes on main, by its own check (${b.why}).`);
    else if (b.state === 'caught' && a?.state === 'passes')
      say(
        'error',
        `\`${b.file}\` fails on the code #${issue} was found on by its own check (${b.why}), but on main that test ("${b.test}") did not pass in a run that exited cleanly, so it does not show the fix.`,
      );
    else if (b.state === 'caught')
      say(
        'error',
        `\`${b.file}\` fails on the code #${issue} was found on by its own check (${b.why}), but it does not pass on main (${a ? `${a.state}: ${a.why}` : 'not run'}), so it does not show the fix.`,
      );
    else if (b.state === 'passes') say('error', `\`${b.file}\` passes on the code #${issue} was found on, so it does not catch #${issue}.`);
    else if (b.state === 'gap' || !b.state) say('warning', `\`${b.file}\` is not run here: ${b.why ?? 'not a test this job runs'}.`);
    else
      say(
        'error',
        `\`${b.file}\` is not shown failing on the code #${issue} was found on (${b.state}: ${b.why}): it must fail by its own expect or assert.`,
      );
  }
  return { ok: lines.some((l) => l.level === 'notice'), lines };
}

/** Libraries only tests use, which a check may import though the code under test never declared them (project-state#4693). */
const TEST_LIBS = ['fast-check'];
const version = (d) => (/@(\d+)\.(\d+)\.(\d+)/.exec(d) ?? []).slice(1).map(Number);
const newer = (a, b) => {
  const [x, y] = [version(a), version(b)];
  for (let i = 0; i < 3; i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/**
 * A property test written after a fix imports fast-check, which the found commit's package may not have declared then,
 * so it would not load there. When the found commit's own install holds the library for another package
 * (`node_modules/.pnpm/<lib>@<version>`), it is linked into the check's package, newest version first. Only a library of
 * TEST_LIBS that the check imports and its package can't resolve is linked; the code under test is untouched.
 * [`<package>/node_modules/<lib> -> <store folder>`], each link made.
 */
export function linkTestLibs(files, root = ROOT, pkgDir = (f) => packageOf(f).dir) {
  const store = join(root, 'node_modules', '.pnpm');
  const made = [];
  for (const file of files) {
    const text = readFileSync(join(root, file), 'utf8');
    const dir = pkgDir(file);
    for (const lib of TEST_LIBS) {
      if (!new RegExp(`(?:from\\s+|import\\s*\\(\\s*|require\\(\\s*)['"]${lib}['"]`).test(text)) continue;
      const at = join(dir, 'node_modules', lib);
      if (existsSync(at)) continue;
      const copy = (existsSync(store) ? readdirSync(store) : [])
        .filter((d) => d.startsWith(`${lib}@`))
        .sort(newer)
        .at(-1);
      if (!copy) continue;
      mkdirSync(dirname(at), { recursive: true });
      symlinkSync(join(store, copy, 'node_modules', lib), at, 'dir');
      made.push(`${relative(root, dir) || '.'}/node_modules/${lib} -> ${copy}`);
    }
  }
  return made;
}

/** Each of `files` run where the checkout stands: [{ file, state, why }]. */
function runChecks(files, out) {
  const results = [];
  const vitest = new Map();
  for (const file of files) {
    const pkg = packageOf(file);
    const kind = kindOf(file, readFileSync(join(ROOT, file), 'utf8'), pkg.json);
    if (kind === 'node') results.push(runNode(file, out));
    else if (kind === 'vitest') vitest.set(pkg.dir, { pkg, files: [...(vitest.get(pkg.dir)?.files ?? []), file] });
    else results.push({ file, state: 'gap', why: kind?.gap ?? 'not a test this job runs' });
  }
  for (const { pkg, files: f } of vitest.values()) results.push(...runVitestPackage(pkg, f, out));
  return results;
}

/**
 * The checks `files`, as main (HEAD) has them, run on the commit bug `issue` was found on (`found`), checked out whole
 * with its own install, then on HEAD with its own. Their install, build and tests run only here, fenced. The checkout
 * ends back at HEAD.
 */
function foundCheck(issue, found, files) {
  // Each phase starts from its commit alone: nothing one phase built, generated or installed (ignored files too) is
  // left for the other, and each phase's reports go to a folder of its own.
  if (git(['status', '--porcelain', '--untracked-files=no']).trim())
    throw new Error('the checkout has changes of its own; run this on a clean checkout of main');
  const head = git(['rev-parse', 'HEAD']).trim();
  const sha = git(['rev-parse', `${found}^{commit}`]).trim();
  const texts = new Map(files.map((f) => [f, git(['show', `${head}:${f}`])]));
  const dirs = [];
  const fresh = () => {
    const out = mkdtempSync(join(tmpdir(), 'bug-test-found-'));
    copyFileSync(REPORTER, join(out, 'reporter.mjs'));
    dirs.push(out);
    return out;
  };
  const clean = () => git(['clean', '-ffdxq']);
  const installs = () => run('pnpm', ['install', '--frozen-lockfile'], ROOT).status === 0;
  let before;
  let after;
  let links = [];
  try {
    git(['checkout', '-q', '--detach', sha]);
    clean();
    const there = new Set(files.filter((f) => spawnSync('git', ['cat-file', '-e', `${sha}:${f}`], { cwd: ROOT }).status === 0));
    try {
      for (const [f, text] of texts) {
        mkdirSync(dirname(join(ROOT, f)), { recursive: true });
        writeFileSync(join(ROOT, f), text);
      }
      before = installs()
        ? ((links = linkTestLibs(files)), runChecks(files, fresh()))
        : files.map((file) => ({ file, state: 'not-loaded', why: `the code #${issue} was found on does not install` }));
    } finally {
      for (const f of files) {
        if (there.has(f)) git(['checkout', sha, '--', f]);
        else rmSync(join(ROOT, f), { force: true });
      }
      git(['reset', '--quiet']);
    }
    git(['checkout', '-q', '--detach', head]);
    clean();
    after = installs() ? runChecks(files, fresh()) : files.map((file) => ({ file, state: 'not-loaded', why: 'main does not install' }));
  } finally {
    if (git(['rev-parse', 'HEAD']).trim() !== head) git(['checkout', '-q', '--force', '--detach', head]);
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
  }
  const v = foundVerdict({ issue, sha, before, after });
  const summary = [`### A check for #${issue}, run on the code it was found on (${sha}) and on main`, ''];
  if (links.length)
    summary.push(`Linked into the found code for the check (a test-only library its package had not declared): ${links.join(', ')}`, '');
  for (const l of v.lines) {
    console.log(`::${l.level}::${commandData(l.text)}`);
    summary.push(`- ${l.level}: ${l.text}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
  process.stdout.write(fenced(summary.join('\n')));
  return v.ok;
}

async function main(argv) {
  if (argv.includes('--which')) return which();
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const issue = arg('--issue');
  if (!/^\d+$/.test(issue ?? ''))
    throw new Error(
      'usage: node tooling/ci/bug-test-base.mjs --issue <n> [--base <rev>] [--install] | --which | --merged <pr> --issue <n> | --found-fix <pr> --issue <n> --found <sha> | --issue <n> --found-code <sha> --files <paths>',
    );
  if (argv.includes('--found-fix')) {
    const pr = arg('--found-fix');
    if (!/^\d+$/.test(pr ?? '')) throw new Error("--found-fix takes the merged pull request's number");
    return foundSetup(Number(pr), Number(issue), arg('--found'));
  }
  if (argv.includes('--found-code')) {
    const files = String(arg('--files') ?? '')
      .split(/\s+/)
      .filter(Boolean);
    if (!files.length || !files.every((f) => TEST_NAME.test(f))) throw new Error('--files takes the check files to replay');
    if (!foundCheck(Number(issue), arg('--found-code'), files)) process.exitCode = 1;
    return;
  }
  if (argv.includes('--merged')) {
    const pr = arg('--merged');
    if (!/^\d+$/.test(pr ?? '')) throw new Error("--merged takes the merged pull request's number");
    return merged(Number(pr), Number(issue));
  }
  // A merged fix's install runs here, its output fenced, never as a step of its own that could write the job's commands.
  if (argv.includes('--install')) {
    // Its install is the merge commit's: the code before the fix runs on it only when the two share every dependency.
    const deps = git(['diff', '--name-only', '--no-renames', arg('--base') ?? 'HEAD^1', 'HEAD'])
      .split('\n')
      .filter(isDependencyFile);
    if (deps.length) throw new Error(`the fix changes ${deps.join(', ')}: the code before it would run on the fix's dependencies`);
    if (run('pnpm', ['install', '--frozen-lockfile'], ROOT).status !== 0) throw new Error("the fix's merge commit does not install");
  }
  if (!check(Number(issue), arg('--base') ?? 'HEAD^1', { onFix: argv.includes('--install') })) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((e) => {
    console.log(`::error::bug-test-base: ${commandData(e.message)}`);
    process.exitCode = 1;
  });
}
