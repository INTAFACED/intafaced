#!/usr/bin/env node
/**
 * THE JOURNEYS VERDICT: whether a Real-app journeys run is red, read against the list of steps not built yet
 * (docs/runbooks/journey-baseline.json, read by the rules of docs/runbooks/regression-issue-state.md).
 *
 * Why: the run on main runs every written step, built or not, so it was red on every run since 23 Oct 21:09 UTC (run
 * 40024672126) whether or not anything broke, and a red that is always red says nothing. With this verdict the run's
 * own conclusion says it: green when only listed steps fail by the runbook's rules, red when anything else does.
 *
 * Red when any of these holds (green otherwise):
 *   - a step failed and is not in the baseline's `steps` (a step in `notBaselined` counts as failing, as the runbook says);
 *   - a step that passed in the baseline's named run is skipped or missing now (on a targeted run, only steps whose test
 *     file the run named). A step this commit's docs/roadmap/journeys.json no longer lists (the head's, for a pull
 *     request judged with its own rule) and that is missing now is retired, not red: the journey-list guard lets a step
 *     leave the list only on an owner's `Journey-retired:` line. The verdict names it as retired. A step still on the
 *     list stays red when missing, money or not, and a retired step that is skipped or fails now stays red;
 *   - a failing step's entry is listed twice, its `money` disagrees with the money rule at this run's commit, or its
 *     state is not one the runbook allows;
 *   - an `unbuilt` step passed in a finished run on main after the baseline's named run (it was built, so a failure now
 *     is a regression); the runs up to the named run are the baseline's own claim, which its PR proved (`runsRead`). A
 *     run off main (a pull request's or a branch's) is held only to main's runs on commits its head contains
 *     (branchRuns): a step built on main after the branch was cut is not the branch's to keep passing;
 *   - a `regression` step is money, or its issue is not an open regression issue whose newest state line, by an owner,
 *     member or collaborator, is `parked` with a blocker;
 *   - a test in a journey file with no step title (`part of #n`, `starts:`, `ends:`, `outside:`, a custodial check kept
 *     beside a venue step) failed or was skipped after it passed on main: in the baseline's named run or in a finished
 *     run on main since (the `unbuilt` rule, project-state #2232, the lead's call under row d69). One that never passed
 *     tests work not built yet and stays out until it first passes. No set-aside excuses one;
 *   - an input could not be read: this run's report, the named run's report, the pass history since it, or an issue.
 *     Every unreadable input is red (fail closed), never green.
 * Those rules judge a run on main. A run off main (a pull request's, a branch's) reads none of main's
 * runs: it is judged on its own report against the proven list, PROVEN_PATH (judgeOwn, project-state #4385).
 * Not red on a beta pull request's run: a red step outside the beta's own journeys, money and sign-in (the beta lane,
 * BETA_GATE and betaLane below); it is listed apart. Every other run, main's included, judges every step.
 * The workflow adds the rest: a shard with no report, and a shard job red for any reason other than its journeys failing
 * (setup, the stack, the time limit, the Content-Security-Policy check), are red too.
 *
 * THE SET-ASIDE (owner decision 2026-11-07, project-state OWNER 225 and 227: flaky tests set aside by the machine, money
 * checks never waived). A run on main retries a failed journey test once (JOURNEY_RETRIES in real-app-journeys.yml), so
 * a test that fails and then passes on the same commit ends "flaky" in Playwright's report. The set-aside list is kept
 * by the machine alone: each run on main writes it into its own artifact (set-aside.json, --set-aside-out) and the next
 * run on main reads it from there (--fetch), so no file or issue anyone can edit feeds it:
 *   - a non-money step that is flaky in a run on main is set aside from that run for SET_ASIDE_DAYS; its owner is its
 *     journey's module area (docs/roadmap/journeys.json), and a step with no owner is never set aside. Once that ends it
 *     is not set aside again for another
 *     SET_ASIDE_DAYS, so the time stays limited;
 *   - a money step is never set aside (setAsideGuard: the money rule above, a wallet, bank, pay or p2p journey,
 *     J-ops-console-27, or a step with no slices or a slice that touches nothing), and neither is a step whose set-aside
 *     ended;
 *   - a pass on the retry is a pass, money step or not (the lead's decision of 12 Nov 2026 under OWNER 296 and 297,
 *     which replaced OWNER 278's red for money steps): it never turns the verdict red and is never proven from that run
 *     (notProven), and on main a step no set-aside tracks is listed (`flaky`) for Main trust's one `flaky` issue. A step
 *     that fails on every try still fails, and starts its revert (journeys-revert.mjs);
 *   - a set-aside step still runs, and the summary shows its result; while it is set aside, a failure leaves the verdict
 *     green only when the run just before this one on main showed it passing (two failures in a row is broken, not
 *     flaky; a missing or incomplete record of that run excuses nothing). Skipped or missing is never excused;
 *   - only on main: a branch run or a targeted run neither adds to the list nor is excused by it. With no complete
 *     earlier list to read (none among main's last PRIOR_LOOKBACK runs), this run's list is incomplete and excuses
 *     nothing; a list starts fresh only when main never had one, so a step's cool-down is never forgotten;
 *   - its `notProven` names every set-aside step and every step with a test Playwright called flaky, so a count of proven
 *     steps leaves them out; `notOnBeta` names apart each step whose test showed a screen the hosted beta hides
 *     (tooling/ci/beta-hides.mjs), and `betaUnread` says the beta's rule couldn't be read, for the count to leave out too (project-state tooling/scoreboard/scoreboard.mjs reads it). In this repo no reader of
 *     report.json counts a pass only on the retry as a pass (post-merge-trust.mjs stepStates, roadmap.mjs
 *     passedSteps). Main trust opens one issue per set-aside naming its owner and end date
 *     (post-merge-trust.mjs).
 *
 * The rules are ported from the reader that already judged this baseline for the finish plan (project-state
 * tooling/truth/ready-journeys.mjs judgeJourneys and ready.mjs regressionState), so the run and that reader agree.
 *
 *   node tooling/ci/journey-verdict.mjs --report <report.json> [--baseline <file>] [--target "<files>"]
 *        [--named-report <report.json>] [--history-dir <dir of <run number>/report.json>]
 *        [--issues-file <json { "<n>": { issue, comments } }>]
 *        [--prior-set-aside <set-aside.json>] [--run-number <n>] [--now <ISO time>]       (offline)
 *   (CI) GH_TOKEN GITHUB_REPOSITORY GITHUB_RUN_ID node tooling/ci/journey-verdict.mjs --report <report.json> --fetch
 *        reads the named run's report, the pass history since it, the regression issues and the last run on main's
 *        set-aside.json with GET requests only.
 *   Either form takes --set-aside-out <file>: the set-aside list as JSON, written even when the verdict is red, and
 *   --beta-rule <script>, a stand-in for tooling/ci/beta-hides.mjs (the tests').
 * Exit 0 = green, 1 = red. Writes the verdict to GITHUB_STEP_SUMMARY when it is set.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { BUDGET_TITLE, ghResetWait, waitLine } from './api-budget.mjs';
import { countCall } from './api-count.mjs';
import { BETA_SCREENS } from '../scripts/journey-screens.mjs';

export const BASELINE_PATH = 'docs/runbooks/journey-baseline.json';
export const JOURNEYS_FILE = 'real-app-journeys.yml';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';
export const LEDGER_CLIENT = '@intafaced/ledger-client';
/**
 * More finished runs on main than this that one verdict must download (since the baseline's named run, not covered by
 * the newest stored pass history; toDownload): red, and the baseline is rewritten. It bounds what one verdict spends:
 * two API calls and a report download per run read. Until 14 Nov 2026 it counted every run since the named run, which
 * the stored history (12 Nov) made a count of age rather than of cost: run 1719's baseline passed 150 runs on 14 Nov
 * 05:12 UTC and every verdict went red on that input alone (intafaced PR #8295, run 43557297708). What still grows
 * with every run since the named run: the list of runs (one call per 100, ghPages stops at 20 pages, 2000 runs) and
 * the stored file (one entry per run with a report).
 */
export const HISTORY_MAX = 150;
/** How long the machine sets a flaky step aside, from the first run on main where it was flaky. */
export const SET_ASIDE_DAYS = 7;

/**
 * The verdict's summary line, its red count last, the red rows (`- ` lines) after it; `own`: a pull request's run judged
 * alone (project-state #4385). RED_SUMMARY reads the count from either wording: the held pass reads a run's red rows
 * by it (journeys-revive.mjs verdictReds). Planted: from #13711 (5 Dec 2026, 10:51 UTC) a pull request's run said
 * "red: **N**." where the held pass looked only for main's wording, and read every pull request as "no verdict summary"
 * (#13417, #14063 on 6 Dec, held by J-agents-08#7 after main had lost it: project-state#2548).
 */
export const redSummary = (verdict, { own }) =>
  own
    ? `Failing steps, and proven steps missing: ${verdict.failing}; red: **${verdict.red.length}**.`
    : `Failing or missing steps: ${verdict.failing}; tests with no step title failing after a pass on main: ${verdict.testsFailing ?? 0}; outside the list or against its rules: **${verdict.red.length}**.`;
/**
 * The verdict's section naming each test with no step title that failed or was skipped in this run, by its run file, with
 * its error's first line. It turns no verdict red (a test with no step title is judged as judge() and judgeOwn say); it
 * is there so a red one reads as failed in the run's own summary, never as passed by a green verdict (#14160: run
 * 47640052394 was green while J-wallet-01-custodial.pw.mjs failed). The merge seal holds a pull request that changes
 * such a file on the same reds (journey-seal.mjs judgeTouchedRun). `runTests` is readReport()'s.
 */
export function stepLessLines(runTests) {
  const rows = [];
  for (const [f, byTitle] of Object.entries(runTests ?? {}).sort(([a], [b]) => a.localeCompare(b)))
    for (const [title, x] of Object.entries(byTitle))
      if (x !== 'passed') rows.push(`- ${f} › ${title}: ${x.status}: ${stripVTControlCharacters(String(x.first ?? '')).slice(0, 200)}`);
  return [
    `### Tests with no step title that failed or were skipped in this run: ${rows.length}`,
    '',
    "They don't turn this verdict red on their own; the merge seal holds a pull request that changes their file until each passes or fails the same way on main.",
    '',
    ...(rows.length ? rows : ['None.']),
    '',
  ];
}
export const RED_SUMMARY = /(?:; red|outside the list or against its rules): \*\*(\d+)\*\*\.$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;
/** A test title's journey step (`J-tax-01#3`), or null for a test that is not a numbered step (setup, `starts:`). */
export const stepOf = (title) => {
  const m = STEP_TITLE.exec(title ?? '');
  return m ? `${m[1]}#${Number(m[2])}` : null;
};
const MEMBERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const REGRESSION_TITLE = /^(Journey broken on main|Broken on main): /;
const STATE_LINE = /^Regression state: (fixed|reverted|parked)\b/;
const PARKED = /^Regression state: parked\s+[—–-]+\s*(\S.*)$/;
const MAIN_EVENTS = new Set(['push', 'schedule', 'workflow_dispatch']);
const MAIN_REF = 'refs/heads/main';
const byStep = (a, b) => a.localeCompare(b, 'en', { numeric: true });

/**
 * Each journey step in a Playwright JSON report: { states: { step: "passed"|"flaky"|"failed"|"skipped" }, files: { step: file },
 * ran: [every journey file the report has a step from, and every look sweep whose tests all passed], retried }. `files` keeps one file a step, so it can't say which
 * files ran when two share a step id (J-wallet-04 #7 is in J-wallet-04.pw.mjs and J-wallet-04-security-lock.pw.mjs);
 * `ran` does.
 * Main trust's rule (post-merge-trust.mjs stepStates): a step with any test that did not end expected or flaky failed,
 * and a failing duplicate title never hides behind a passing one. A step whose tests all passed, at least one only on its
 * retry, is "flaky": a test Playwright calls flaky counts only when an attempt failed (or timed out) and a later attempt
 * passed. Playwright also calls a failed test whose retry was skipped flaky; that is a failure. `retried` holds every
 * step with a test Playwright called flaky, which a count of proven steps must leave out whatever its state.
 */
const FAILED_ATTEMPT = new Set(['failed', 'timedOut']);
export const passedAfterFailing = (t) => {
  const r = (t.results ?? []).map((x) => x.status);
  const firstFail = r.findIndex((x) => FAILED_ATTEMPT.has(x));
  return firstFail !== -1 && r.slice(firstFail + 1).includes('passed');
};
/** Whether one Playwright test passed by this rule: it ended expected (a `test.fail()` that failed is expected), or
 *  Playwright called it flaky and an attempt passed after a failing one. journey-reach-map.mjs reads tests by it too. */
export const testPassed = (t) => t.status === 'expected' || (t.status === 'flaky' && passedAfterFailing(t));
/** A journey test file, as the real-app folder names them. */
const PARTIAL_JOURNEY_FILE = /^J-[a-z0-9-]+\.pw\.mjs$/;
/** Whether a run file's name is a journey file's. Main trust leaves these to the verdict (post-merge-trust.mjs, #14211). */
export const isJourneyFile = (file) => PARTIAL_JOURNEY_FILE.test(file);
/** Any run file in the real-app folder, a journey's or a look sweep's. */
const RUN_FILE_NAME = /^[A-Za-z0-9._-]+\.pw\.mjs$/;
/**
 * The key of a test with no step title in a journey file: `J-x-NN#test <file> › <title>`. Its journey (the title's
 * leading id, else the file's) comes before the `#`, as a step's does, so readers that take a step's journey from its
 * key (journey-seal.mjs journeyOf) read it the same; a step key's `#` is followed by a number, this one's never is.
 */
export const TEST_KEY = '#test ';
export const testKey = (file, title) => {
  const id = /^(J-[a-z0-9-]+?-\d+)\b/.exec(title ?? '')?.[1] ?? /^(J-[a-z0-9-]+?-\d+)[-.]/.exec(file)?.[1] ?? file;
  return `${id}${TEST_KEY}${file} › ${title}`;
};
export const isTestKey = (key) => String(key).includes(TEST_KEY);
/** A test key without its file: `J-x-NN › <title>`. A test moved to another file of its journey (a rename into a
 *  `<journey>-custodial.pw.mjs` part file, #11102) keeps it, so its pass on main follows it (judge). */
export const testOfKey = (key) => {
  const s = String(key);
  const at = s.indexOf(TEST_KEY);
  const rest = s.slice(at + TEST_KEY.length);
  return `${s.slice(0, at)} › ${rest.slice(rest.indexOf(' › ') + 3)}`;
};
/**
 * How one test in a run file with no journey steps failed, so the seal can tell a red main already has from a new one
 * (journey-seal.mjs judgeTouchedRun): its Playwright status, its error's first line, and the changed lines of an expect
 * diff (`+ "x",`, `- "y",`; not the `- Expected`/`+ Received` counts), colour codes stripped, from its last failing try.
 * Null when it passed.
 */
const DIFF_COUNT = /^[-+] (?:Expected|Received)\b/;
export function failureOf(tests) {
  if (tests?.length && tests.every(testPassed)) return null;
  const t = (tests ?? []).find((x) => !testPassed(x));
  const r = [...(t?.results ?? [])].reverse().find((x) => x?.error?.message);
  const lines = stripVTControlCharacters(String(r?.error?.message ?? '')).split('\n');
  return { status: String(t?.status ?? 'none'), first: lines[0], diff: lines.filter((l) => /^[-+] /.test(l) && !DIFF_COUNT.test(l)) };
}
export function readReport(report) {
  const states = {};
  // Each test with no step title, by its run file (a look sweep's, or a journey file's `part of #n`, `starts:` and the
  // like): { file: { title: failureOf(tests) ?? 'passed' } }. Two tests of one title in a file keep both failures, in the order the report lists them, so main's run and a head's read the same way.
  const runTests = {};
  const files = {};
  // Tests with no step title in journey files: { key: "passed"|"flaky"|"failed"|"skipped" } by the steps' rule, and
  // each one's file (testKey). The verdict judges them once they have passed on main (judge).
  const tests_ = {};
  const testFiles = {};
  const retried = new Set();
  const ran = new Set();
  const partial = new Set();
  const partialFailed = new Set();
  // Each step's customer-app screens, from its tests' `beta screens` annotations (apps/customer/tests/real-app/journey.mjs).
  const screens = {};
  const walk = (suite, file) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const key = stepOf(spec.title);
      if (!key) {
        // A test that proves part of a step says so in its title ("J-identity-15, part of #1: …") and is no step's
        // state. Its file still ran: listed only when every such test in it passed, so a failing one is never "ran"
        // and the seal's touched-journeys check fails closed on it. Without this a file with no whole-step test was
        // never listed, and every pull request the map sends to it was held for good (#7750's seal, run 42743957395).
        // Another run file (a look sweep, `*.pw.mjs`) is listed the same way, so a pull request that changes it and runs
        // it (journey-touch.mjs pullPick) is sealed only once every test in it passed; it has no step or test key.
        const tests = spec.tests ?? [];
        const f = String(spec.file ?? here ?? '')
          .split('/')
          .pop();
        // Each test with no step title, in a journey file or another run file, keeps how it failed (runTests), so a
        // file with no steps that ran red is named failed with its error, never "not run" (#14160).
        if (RUN_FILE_NAME.test(f)) {
          const byTitle = (runTests[f] ??= {});
          const was = byTitle[spec.title];
          const now = failureOf(tests) ?? 'passed';
          byTitle[spec.title] =
            was === undefined || was === 'passed'
              ? now
              : now === 'passed'
                ? was
                : { status: `${was.status} | ${now.status}`, first: `${was.first} | ${now.first}`, diff: [...was.diff, ...now.diff] };
        }
        if (!PARTIAL_JOURNEY_FILE.test(f)) {
          if (RUN_FILE_NAME.test(f)) (tests.length && tests.every(testPassed) ? partial : partialFailed).add(f);
          continue;
        }
        if (tests.length && tests.every(testPassed)) partial.add(f);
        else partialFailed.add(f);
        const k = testKey(f, spec.title);
        const state = specState(tests);
        const had = tests_[k];
        tests_[k] = ['failed', 'flaky', 'passed'].find((s) => had === s || state === s) ?? 'skipped';
        testFiles[k] = f;
        continue;
      }
      const tests = spec.tests ?? [];
      if (tests.some((t) => t.status === 'flaky')) retried.add(key);
      for (const path of betaScreensOf(tests)) (screens[key] ??= new Set()).add(path);
      const state = specState(tests);
      const had = states[key];
      states[key] = ['failed', 'flaky', 'passed'].find((s) => had === s || state === s) ?? 'skipped';
      const f = spec.file ?? here;
      if (f) ran.add(String(f).split('/').pop());
      if (f && !files[key]) files[key] = String(f).split('/').pop();
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file);
  for (const f of partial) if (!partialFailed.has(f) && !ran.has(f)) ran.add(f);
  return { states, files, ran: [...ran].sort(), retried, tests: tests_, testFiles, screens, runTests };
}
/** The paths a spec's tests annotated as their screens, on the test or on any of its results; a bad annotation is none. */
export function betaScreensOf(tests) {
  const out = new Set();
  for (const t of tests ?? [])
    for (const a of [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])]) {
      if (a?.type !== BETA_SCREENS) continue;
      try {
        for (const path of JSON.parse(a.description)) if (typeof path === 'string') out.add(path);
      } catch {
        /* not a list: no screens */
      }
    }
  return out;
}
/**
 * The steps whose test showed a screen the hosted beta hides (owner decision 24 Nov 2026: a step counts as proven only
 * when it passes on the build the beta serves), each with those paths, by `hidden(paths)`: tooling/ci/beta-hides.mjs, the
 * beta build's own rule. A step with no screens (no page) is none. If the rule can't be read, `unread` says why.
 */
export function notOnBeta(screens, hidden) {
  const all = [...new Set(Object.values(screens ?? {}).flatMap((set) => [...set]))].sort();
  if (!all.length) return { steps: [] };
  let hides;
  try {
    const got = hidden(all);
    if (!Array.isArray(got)) throw new Error('the rule gave no list');
    hides = new Set(got);
  } catch (e) {
    return { steps: [], unread: String(e?.message ?? e).split('\n')[0] };
  }
  const steps = Object.entries(screens)
    .map(([step, set]) => ({ step, paths: [...set].filter((path) => hides.has(path)).sort() }))
    .filter((r) => r.paths.length)
    .sort((a, b) => byStep(a.step, b.step));
  return { steps };
}
export const BETA_RULE = fileURLToPath(new URL('./beta-hides.mjs', import.meta.url));

/**
 * THE BETA LANE: what a beta pull request waits on (project-state decision PR #4060, the owner's "yes", 25 Nov 2026
 * 13:02 WITA, to "a beta screen's pull request waits only on what it can break: the tester path; the Order 1 screens the
 * beta shows; every money step those screens reach"; widened by project-state decision PR #4061, his 13:25 and 13:30
 * words, to "Only what protects testers blocks a beta change": "the tests for the beta's own screens; every money, wallet
 * and sign-in test"). A beta pull request is one whose head branch starts `beta/` (BETA_BRANCH) in this repository. On
 * its run, a red journey step holds neither this verdict nor the merge seal unless it is one of the beta's own: money by
 * the set-aside's guard (setAsideGuard: a step it doesn't know is money, and every wallet, bank, pay and p2p step is),
 * on the tester path (TESTER_PATH: sign-up and sign-in, the wallet, Home and the menus, the desks, the charts, the
 * portfolio), or an Order 1 step its test didn't show on a screen the beta hides (notOnBeta). A test with no step title
 * holds it unless its journey is outside the tester path, not Order 1, and has no step the guard calls money. Every
 * other red is listed apart (`offBeta`), never dropped. Every other pull request, and main, is judged as before; main
 * runs every journey after the merge, and a red there is reverted (journeys-revert.mjs). Proof is unchanged: a step on a
 * hidden screen is never proven (notOnBeta, owner decision 24 Nov 2026). The beta rule unread, or a run with no list:
 * nothing is set apart, and everything gates as before.
 * Switch it back here, in one place: BETA_GATE = 'full'.
 */
export const BETA_GATE = 'lane';
export const BETA_BRANCH = /^beta\//;
/** The tester path's modules (docs/roadmap/journeys.json `module`): sign-up and sign-in, the funded wallet, Home and
 *  the menus, the spot and futures desks, the charts and the portfolio, through to an order on the venue. */
export const TESTER_PATH = new Set(['identity', 'wallet', 'home-ia', 'cex-spot', 'derivatives', 'charts-desk', 'portfolio']);
/** Whether a pull request is a beta one: its head branch starts `beta/`, and (when `repo` is given) it is this repository's. */
export const isBetaPull = ({ headRef, headRepo, repo = null }) =>
  BETA_BRANCH.test(String(headRef ?? '')) && (repo === null || headRepo === repo);
export const NO_LANE = { on: false, has: () => false };
/**
 * The beta lane's advisory reds for a beta pull request's run: { on, has(key) }, `has` true for a step or test key whose
 * red holds nothing (BETA_GATE above). `beta` is notOnBeta()'s answer for the run (or { unread }), `guard` the
 * set-aside's money guard, `modules` and `orders` each journey id's module and order. Nothing is advisory whenever the
 * lane is off or the beta rule can't be read.
 */
export function betaLane({ beta, guard, modules, orders, mode = BETA_GATE }) {
  if (mode !== 'lane' || !beta || beta.unread || !Array.isArray(beta.steps)) return NO_LANE;
  const hidden = new Set(beta.steps.map((r) => r?.step));
  const journeyOf = (k) => String(k).split('#')[0];
  // A journey it knows, off the tester path; an unknown one is the beta's.
  const outside = (id) => typeof modules?.[id] === 'string' && !TESTER_PATH.has(modules[id]);
  const stepOff = (k) => {
    const id = journeyOf(k);
    return guard?.[k] === false && outside(id) && (orders?.[id] !== 1 || hidden.has(k));
  };
  const testOff = (k) => {
    const id = journeyOf(k);
    if (!outside(id) || orders?.[id] === 1) return false;
    const steps = Object.keys(guard ?? {}).filter((s) => journeyOf(s) === id);
    return steps.length > 0 && steps.every((s) => guard[s] === false);
  };
  return { on: true, has: (k) => (isTestKey(k) ? testOff(k) : stepOff(k)) };
}
/** The beta rule (`rule`, BETA_RULE unless --beta-rule names a stand-in), run as its own process: it loads the app's
 *  TypeScript through tsx. */
export const betaHidden = (paths, { rule = BETA_RULE, exec = execFileSync } = {}) =>
  JSON.parse(exec(process.execPath, [rule], { input: JSON.stringify(paths), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })).hidden;
/** One spec's state from its tests (one per project): skipped when all skipped, passed or flaky when all passed
 *  (testPassed), else failed. */
function specState(tests) {
  return tests.length && tests.every((t) => t.status === 'skipped')
    ? 'skipped'
    : tests.length && tests.every(testPassed)
      ? tests.some((t) => t.status === 'flaky')
        ? 'flaky'
        : 'passed'
      : 'failed';
}

/** The money rule (regression-issue-state.md "Money"; the same as project-state ready-journeys.mjs moneyRule). */
export const touchRoot = (t) =>
  /^svc-[a-z0-9-]+$/.test(t)
    ? `services/${t}`
    : /^packages\/[a-z0-9-]+$/.test(t)
      ? t
      : t.startsWith('customer: ')
        ? 'apps/customer'
        : t.startsWith('admin: ')
          ? 'apps/admin'
          : null;
export const dependsOnLedgerClient = (m) =>
  ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].some((k) => m?.[k] && Object.hasOwn(m[k], LEDGER_CLIENT));
// A Rust service (`crates/svc-<x>`, manifestsAt) has no package.json to depend on the ledger client through: it holds its
// own ledger and outside clients, and each one replaced a TypeScript service that depended on it (svc-tax, svc-academy).
// It counts as money, failing closed, so a touch of `svc-<x>` stays money when its TypeScript is deleted.
const isMoneyPackage = (m) => m?.name === LEDGER_CLIENT || dependsOnLedgerClient(m) || m?.rustService === true;
/** The money code AGENTS.md "How work flows" 8 names: packages/ledger-client, every package that depends on it directly,
 *  and svc-edge, svc-ops and svc-protocol. `manifests` is manifestsAt(root). Their folders, e.g. `services/svc-bank`. */
export const moneyCodeDirs = (manifests) =>
  new Set([
    // Not a Rust service's crate: the reach is read from the JavaScript coverage, which never reaches Rust.
    ...[...manifests].filter(([, m]) => isMoneyPackage(m) && !m.rustService).map(([dir]) => dir),
    'services/svc-edge',
    'services/svc-ops',
    'services/svc-protocol',
  ]);
export function moneyRule({ journeys, slices, manifests }) {
  const money = new Set([...manifests].filter(([, m]) => isMoneyPackage(m)).map(([root]) => root));
  const bySlice = new Map(slices.map((s) => [s.id, s]));
  const sliceMoney = (id) =>
    (bySlice.get(id)?.touches ?? []).some((t) => {
      const root = touchRoot(t);
      // `svc-<x>` is `services/svc-<x>`, or `crates/svc-<x>` once it is a Rust service.
      return root === null || money.has(root) || (root.startsWith('services/') && money.has(root.replace(/^services\//, 'crates/')));
    });
  const steps = {};
  for (const j of journeys) for (const st of j.steps ?? []) steps[`${j.id}#${st.n}`] = (st.slices ?? []).some(sliceMoney);
  return steps;
}

/**
 * The set-aside's own money guard, wider than the money rule (which stays the baseline's): a step is never set aside
 * when the money rule calls it money, its journey is a wallet, bank, pay or p2p journey (p2p: escrow and settlement)
 * or J-ops-console-27 (the money journeys of project-state's proof definition, plus p2p), it has no slices, or any of its slices touches nothing or is unknown.
 * Unknown means money, as a step missing from journeys.json already does. Returns { step: true when guarded }.
 */
export function setAsideGuard({ journeys, slices, money }) {
  const touches = new Map(slices.map((x) => [x.id, x.touches ?? []]));
  const out = {};
  for (const j of journeys)
    for (const st of j.steps ?? []) {
      const key = `${j.id}#${st.n}`;
      const ids = st.slices ?? [];
      out[key] =
        (money[key] ?? true) ||
        /^J-(wallet|bank|pay|p2p)-/.test(j.id) ||
        j.id === 'J-ops-console-27' ||
        ids.length === 0 ||
        ids.some((id) => !(touches.get(id)?.length > 0));
    }
  return out;
}

/** A body's lines outside fenced or indented code (as ready.mjs outsideCode reads them). */
export function outsideCode(body) {
  const out = [];
  let fence = null;
  for (const line of String(body ?? '')
    .replace(/\r/g, '')
    .split('\n')) {
    const indent = /^[ \t]*/.exec(line)[0].replace(/\t/g, '    ').length;
    const m = /^(`{3,}|~{3,})(.*)$/.exec(line.trimStart());
    if (fence && line.trim() && fence.indent >= 4 && indent < fence.indent) fence = null;
    if (fence) {
      if (m && m[1][0] === fence.run[0] && m[1].length >= fence.run.length && indent <= fence.indent + 3 && !m[2].trim()) fence = null;
    } else if (m && !(m[1][0] === '`' && m[2].includes('`'))) fence = { run: m[1], indent };
    else if (indent < 4) out.push(line);
  }
  return out;
}

/** A regression issue's state: { kind, line } from its newest member comment with a state line, or null (none, or a
 *  `parked` line with no blocker). The runbook's "Reading it". */
export function regressionState(comments) {
  let state = null;
  for (const c of [...comments].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) {
    if (!MEMBERS.has(c.author_association)) continue;
    const line = outsideCode(c.body).find((l) => STATE_LINE.test(l));
    if (line) state = { kind: STATE_LINE.exec(line)[1], line };
  }
  if (state?.kind === 'parked' && !PARKED.test(state.line)) return null;
  return state;
}

/** Why a regression entry's issue doesn't hold, or null when it does. `read` is { issue, comments } or { problem }. */
export function issueProblem(n, read) {
  if (!Number.isInteger(n)) return 'names no issue';
  if (!read) return `#${n} wasn't read`;
  if (read.problem) return `#${n} couldn't be read (${read.problem})`;
  const { issue, comments } = read;
  if (issue.pull_request) return `#${n} is a pull request`;
  if (issue.state !== 'open') return `#${n} is ${issue.state}`;
  if (!REGRESSION_TITLE.test(issue.title ?? '')) return `#${n} is not a regression issue (its title)`;
  const s = regressionState(comments ?? []);
  if (s?.kind !== 'parked') return `#${n}'s state is ${s ? s.kind : 'unset'}, not parked with a blocker`;
  return null;
}

const RAN = new Set(['passed', 'flaky', 'failed']);
const PASSED_BEFORE = new Set(['passed', 'flaky']);

/**
 * The set-aside list after this run: { step: { since, sinceAt, until, active, owner, before } }. `prior` is the rows of
 * the last run on main's set-aside.json ([{ step, since, sinceAt, until, state }]); `states` is this run's readReport()
 * states (only on main: a branch run never retries); `run` is { number, at } for this run; `money` is the set-aside's
 * guard (setAsideGuard: true means never set aside); `owners` maps a journey id to
 * its module area. A prior entry stays until SET_ASIDE_DAYS after its end (`active` while before the end), so a step
 * gets one set-aside at a time; a non-money step flaky in this run with no entry gets a new one. A money step never.
 * `before` is the step's state in the run just before this one, or null when `prior` is not that run's complete list
 * (`priorIsPrevious` false): then no failure is excused this run (fail closed).
 */
export function setAsideSteps({ prior = [], priorIsPrevious = true, states = {}, money, owners = {}, run, days = SET_ASIDE_DAYS }) {
  const now = Date.parse(run.at);
  // A step with no owner (its journey names no module) is never set aside: B8 gives every set-aside an owner.
  const owner = (step) => (owners[step.split('#')[0]] ? `the ${owners[step.split('#')[0]]} area` : null);
  const out = {};
  for (const e of prior) {
    // The end date is re-derived from the start, never taken as written; a start that is missing or after now carries nothing.
    const start = Date.parse(e?.sinceAt);
    if (typeof e?.step !== 'string' || (money[e.step] ?? true) || !(start <= now) || !owner(e.step)) continue;
    const until = new Date(start + days * DAY_MS).toISOString();
    if (!(now < Date.parse(until) + days * DAY_MS)) continue;
    out[e.step] = {
      since: e.since,
      sinceAt: e.sinceAt,
      until,
      active: now < Date.parse(until),
      owner: owner(e.step),
      before: priorIsPrevious ? (e.state ?? null) : null,
    };
  }
  for (const [step, s] of Object.entries(states))
    if (s === 'flaky' && !out[step] && !(money[step] ?? true) && owner(step))
      out[step] = {
        since: run.number,
        sinceAt: run.at,
        until: new Date(now + days * DAY_MS).toISOString(),
        active: true,
        owner: owner(step),
      };
  return out;
}

/** An entry a pull request's baseline adds as `unbuilt` after a stricter test, the kind the baseline guard judges. */
export const addedAfterStricterTest = (e) => e?.state === 'unbuilt' && (e.strengthenedIn !== undefined || e.strengthenedBy !== undefined);

/**
 * The verdict. `newest` and `named` are readReport() results for this run and the baseline's named run; `passedSince`
 * maps a step to the newest run on main after the named run that passed it; `issues` maps an issue number to its read;
 * `target` is the set of journey file names a targeted run ran, or null for a full run; `setAside` is setAsideSteps();
 * `guard` is setAsideGuard() (the money rule when not given): a guarded step is never set aside.
 * `onMain` is runIsOnMain(): only there are the steps that passed only on their retry listed for Main trust's `flaky`
 * issue. Returns { failing, red, setAside, flaky, moneyByHead } (setAside: the steps a set-aside kept out of the red, with their state
 * this run; flaky: on main, the steps that failed, then passed on their retry, that no set-aside tracks).
 * `headMoney` is the money rule at a pull request's own head, which only the merge seal gives (journey-seal.mjs): a step
 * whose baseline money flag `money` (main's rule) disagrees with is red, marked `mismatch`, unless the head's own rule
 * agrees with the baseline; then the entry is checked under the baseline's flag and any red the step still gives counts as
 * money (the stricter of the two), so it is never passed over as inherited. `moneyByHead` lists those steps. (Failure it
 * prevents: #9539 made apps/admin money on main, so 8 regression steps read "the baseline says money false, the money rule
 * at this commit says true" on every pull request's seal, #9601's fix and #9603's revert included, and none could merge.)
 * `headBaseline`, given with `headMoney`, is the baseline the merge would hold (the head's when the pull request changes it,
 * else main's): a step whose flag there the head's own rule disagrees with is red too, as money, so a change that makes a
 * baselined step money without moving its entry is stopped before main's verdict is. (Failure it prevents: #9539's own
 * verdict was red on those 8 steps, and the seal, reading main's consistent rule, passed it.)
 * An `unbuilt` entry the head's baseline adds after a stricter test (`strengthenedIn` this pull request, or
 * `strengthenedBy` a commit on main) holds its failing step as main's entry would: the baseline guard, run from main in
 * Rules from main, has judged that entry on this exact head, and the seal needs that job green (ci-jobs-seal.mjs). Its
 * money flag must be the head's rule's. A stricter test and its baseline then land in one pull request (#14444, 7 Dec
 * 2026: alone it turned main red, and its entries first would have read "called unbuilt, but passed on main"); the
 * other half, that such a step fails on the head, is judgeOwn's. Nino's word for this narrowing of the proof count's hold:
 * project-state decision PR #4591.
 */
export function judge({
  newest,
  named,
  baseline,
  money,
  guard = money,
  passedSince = {},
  issues = {},
  target = null,
  setAside = {},
  onMain = false,
  headMoney = null,
  headBaseline = null,
  offBeta = NO_LANE,
}) {
  const inScope = (step, files) => !target || target.has(files[step]);
  const asideNow = (step) => setAside[step]?.active && !(guard[step] ?? true);
  // A pass on the retry is a pass, money step or not (the lead's decision of 12 Nov 2026 under OWNER 296 and 297: "A step
  // that passes on its retry is a pass with a `flaky` issue, money step or not"). It is never proven from this run
  // (notProven), and on main it is listed for its one `flaky` issue unless a set-aside already tracks it. A step that
  // fails both attempts still fails.
  const failing = new Set(
    Object.entries(newest.states)
      .filter(([, s]) => s === 'failed')
      .map(([k]) => k),
  );
  const flakySteps = onMain
    ? Object.entries(newest.states)
        .filter(([k, s]) => s === 'flaky' && !asideNow(k))
        .map(([k]) => k)
        .sort(byStep)
    : [];
  // A step the journey list no longer holds (the head's rule when given, else this commit's: each holds every step of
  // docs/roadmap/journeys.json) left with its test, so its absence is the retirement, not a lost pass. Only absent: a
  // retired step whose test still runs and is skipped or fails stays red. (Failure it prevents: #10592 retired J-bank-05
  // #4 and #5 on the owner's line, OWNER 291, and the verdict read them as "passed in run 1719, missing now", run
  // 45304484379, so no retirement could pass.) Keyed by step, never by file: a journey file renamed or deleted while its
  // steps are still listed stays red; a journey retired whole leaves the list with all its steps.
  const listed = new Set(Object.keys(headMoney ?? money ?? {}));
  const retired = [];
  for (const [step, s] of Object.entries(named.states))
    if ((s === 'passed' || s === 'flaky') && !RAN.has(newest.states[step]) && inScope(step, named.files)) {
      if (newest.states[step] === undefined && !listed.has(step)) retired.push(step);
      else failing.add(step);
    }
  retired.sort(byStep);
  const entries = new Map();
  const dupes = new Set();
  for (const e of baseline?.steps ?? []) entries.has(e.step) ? dupes.add(e.step) : entries.set(e.step, e);
  const notBaselined = new Set((baseline?.notBaselined ?? []).map((e) => e.step));
  const runNo = baseline?.run?.number;
  const red = [];
  // The beta lane (betaLane): a red that is not money, of a step or test it calls advisory, is listed here instead of `red`.
  const hiddenRed = [];
  const kept = [];
  const moneyByHead = [];
  const headEntries = new Map();
  if (headMoney) for (const e of headBaseline?.steps ?? []) if (!headEntries.has(e?.step)) headEntries.set(e?.step, e);
  for (const step of [...failing].sort(byStep)) {
    const ruled = money[step] ?? true; // a step missing from journeys.json counts as money
    const e = entries.get(step);
    // The head's own rule agrees with the baseline where this rule does not (headMoney above): the stricter flag marks
    // the step's reds, and the entry is read under the baseline's flag, which the head holds too.
    const byHead = Boolean(e && headMoney && e.money !== ruled && (headMoney[step] ?? true) === e.money);
    const isMoney = byHead ? ruled || e.money : ruled;
    const entryMoney = byHead ? e.money : ruled;
    if (byHead) moneyByHead.push(step);
    const he = headEntries.get(step);
    const headRuled = headMoney?.[step] ?? true;
    const headOff = Boolean(he && he.money !== headRuled);
    const no = (why, mark = {}) => {
      const r = { step, why, money: isMoney, ...mark };
      (offBeta.has(step) && !r.money ? hiddenRed : red).push(r);
    };
    // Set aside by the machine: it ran and failed, it is not money, its set-aside lasts, the run just before this one
    // showed it passing (two failures in a row is broken; an unknown previous result excuses nothing), and its baseline
    // entry (if any) is well formed. Skipped or missing never.
    if (
      asideNow(step) &&
      newest.states[step] === 'failed' &&
      PASSED_BEFORE.has(setAside[step].before) &&
      !dupes.has(step) &&
      !headOff &&
      (!e || e.money === isMoney)
    ) {
      kept.push(step);
      continue;
    }
    if (!e && addedAfterStricterTest(he)) {
      if (he.money !== headRuled)
        no(`this pull request adds it as unbuilt with money ${he.money}, but the money rule at its head says ${headRuled}`, {
          money: true,
        });
      continue;
    }
    if (!e) {
      if (notBaselined.has(step)) no(`listed as notBaselined in run ${runNo}'s baseline, so it counts as failing`);
      else
        no(
          newest.states[step] === 'failed'
            ? 'failing, not in the baseline'
            : `passed in run ${runNo}, ${newest.states[step] ?? 'missing'} now`,
        );
    } else if (dupes.has(step)) no('listed more than once in the baseline');
    else if (e.money !== entryMoney)
      no(`the baseline says money ${e.money}, the money rule at this commit says ${ruled}`, { mismatch: true });
    else if (headOff)
      no(`with this pull request, the baseline says money ${he.money}, the money rule at its head says ${headRuled}`, { money: true });
    else if (e.state === 'unbuilt') {
      if (passedSince[step] !== undefined)
        no(`called unbuilt, but passed on main in run ${passedSince[step]}, after the baseline's run ${runNo}`);
    } else if (e.state === 'regression') {
      if (entryMoney) no('a money step may be in the baseline only as unbuilt');
      else {
        const why = issueProblem(e.issue, issues[e.issue]);
        if (why) no(`regression: ${why}`);
      }
    } else no(`state "${e.state}" is not one the baseline allows`);
  }
  // Tests with no step title (project-state #2232): one that passed on main, in the named run or a run since, and
  // fails or is skipped now is red, as an `unbuilt` step that passed is. One that never passed stays out. Each counts
  // as money when its journey has a money step, or no step the money rule knows.
  const journeyMoney = (id) => {
    const known = Object.entries(money).filter(([k]) => k.split('#')[0] === id);
    return !known.length || known.some(([, m]) => m);
  };
  // A test that passed on main under another file of its journey (its file renamed, or the test moved) is judged as
  // having passed: same journey, same title. Without this, moving J-portfolio-03's custodial branch into its part file
  // left every moved test unjudged until it next passed on main (CI review on #11389).
  const passedAs = {};
  for (const [k, s] of Object.entries(named?.tests ?? {})) if (isTestKey(k) && PASSED_BEFORE.has(s)) passedAs[testOfKey(k)] = runNo;
  const sinceAs = {};
  for (const [k, when] of Object.entries(passedSince))
    if (isTestKey(k)) sinceAs[testOfKey(k)] = Math.max(sinceAs[testOfKey(k)] ?? when, when);
  for (const [t, when] of Object.entries(sinceAs)) passedAs[t] ??= when;
  let testsFailing = 0;
  for (const [k, s] of Object.entries(newest.tests ?? {}).sort(([a], [b]) => byStep(a, b))) {
    if (s !== 'failed' && s !== 'skipped') continue;
    const when = PASSED_BEFORE.has(named?.tests?.[k]) ? runNo : (passedSince[k] ?? passedAs[testOfKey(k)]);
    if (when === undefined) continue;
    testsFailing++;
    const r = { step: k, why: `a test with no step title: passed on main in run ${when}, ${s} now`, money: journeyMoney(k.split('#')[0]) };
    (offBeta.has(k) && !r.money ? hiddenRed : red).push(r);
  }
  return { failing: failing.size, testsFailing, red, setAside: kept, flaky: flakySteps, moneyByHead, retired, offBeta: hiddenRed };
}

/**
 * THE PROVEN LIST (project-state decision PR #4389, on issue #4385, 5 Dec 2026): the steps main's proof count holds proven, kept in this
 * repository at PROVEN_PATH and rewritten from that count (tooling/ci/proven-steps.mjs). A pull request's run is judged
 * on its own report against it (judgeOwn), never against main's pass history: main's own reds landed on pull requests
 * that didn't cause them (about 15 in the 7 days to 5 Dec, against about 5 real catches; #4355, row T2).
 */
export const PROVEN_PATH = 'tooling/ci/proven-steps.json';
const STEP_ID = /^J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+#\d+$/;
/**
 * The proven list from its file's text: { steps: Set, run, problem }. Anything off (not JSON, no `steps` array, a step
 * that is not `J-x-NN#n`, one listed twice, a `count` that disagrees, an empty list) is a `problem`, which the verdict
 * reads as red (fail closed): an unreadable list never lets a pull request through.
 */
export function readProven(text) {
  let f;
  try {
    f = JSON.parse(text);
  } catch (e) {
    return { steps: new Set(), problem: `${PROVEN_PATH} is not JSON (${e.message})` };
  }
  const list = f?.steps;
  if (!Array.isArray(list) || !list.length) return { steps: new Set(), problem: `${PROVEN_PATH} has no list of steps` };
  const bad = list.filter((s) => typeof s !== 'string' || !STEP_ID.test(s));
  if (bad.length)
    return {
      steps: new Set(),
      problem: `${PROVEN_PATH} holds ${bad.length} entry(ies) that are not a step id, first ${JSON.stringify(bad[0])}`,
    };
  const steps = new Set(list);
  if (steps.size !== list.length) return { steps, problem: `${PROVEN_PATH} lists a step more than once` };
  if (f.count !== undefined && f.count !== steps.size)
    return { steps, problem: `${PROVEN_PATH} says count ${f.count} but lists ${steps.size}` };
  return { steps, run: f.run ?? null, problem: null };
}
/** The proven list a checkout at `root` holds (readProven). A missing file is a problem, never an empty list. */
export function provenAt(root) {
  try {
    return readProven(readFileSync(join(root, PROVEN_PATH), 'utf8'));
  } catch (e) {
    return { steps: new Set(), problem: `${PROVEN_PATH} couldn't be read (${e.code ?? e.message})` };
  }
}
/** A journey file's journey id (`J-wallet-04-security-lock.pw.mjs` → `J-wallet-04`), or null. */
const JOURNEY_FILE_ID = /^(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
export const journeyOfFile = (f) =>
  JOURNEY_FILE_ID.exec(
    String(f ?? '')
      .split('/')
      .pop(),
  )?.[1] ?? null;
/**
 * A pull request's own verdict (project-state #4385): its run against the proven list, nothing of main's runs.
 * `newest` is readReport() for the run; `proven` is readProven()'s answer from the default branch (the merge seal) or
 * this commit (the run's own step); `money` the money rule; `baseline` the committed list of steps not built yet, read
 * only for a money step; `target` the journey files a targeted run named, or null for a full run; `listed` every step
 * docs/roadmap/journeys.json holds; `offBeta` the beta lane (betaLane). Red when:
 *   - the proven list can't be read (fail closed);
 *   - a proven step failed in this run;
 *   - a proven step this run should have run is skipped or missing: on a full run every proven step; on a targeted run
 *     each proven step of a journey it ran (a run takes every file of a journey it names, journey-touch.mjs
 *     withSiblings). A proven step the journey list no longer holds and that is missing now is retired, not red;
 *   - a money step failed and the committed baseline doesn't hold it by judge()'s money rules (money checks are never
 *     waived, OWNER 225 and 227): judge() itself reads each failing step, given no named run and no pass history, and
 *     its money reds stand, `headMoney` and `headBaseline` (the merge seal's, judge()) included. So a money step that
 *     fails and is not in the baseline, an entry whose money flag the rule disagrees with, and a change that makes a
 *     baselined step money without moving its entry stay red, as before; a non-money step off the proven list does not.
 *     A step is money here when main's rule or the head's (`headMoney`) says so, the stricter of the two.
 *     `issues` are the regression issues judge() reads for such a step (fetchInputs with `issuesOnly`).
 * Nothing is set aside: a pull request's run never was. A red outside the beta's own journeys on a beta pull request's
 * run is listed apart (the beta lane), never a money one. Main's runs keep judge() and every rule above it.
 * Returns judge()'s shape; each red carries `own: true` and its `kind` (failed, skipped or missing), so the seal matches
 * an inherited red by its step and kind (journey-seal.mjs sameOnMain).
 */
export function judgeOwn({
  newest,
  proven,
  money = {},
  baseline = null,
  target = null,
  listed = null,
  offBeta = NO_LANE,
  headMoney = null,
  headBaseline = null,
  issues = {},
}) {
  const red = [];
  const hiddenRed = [];
  const states = newest?.states ?? {};
  const moneyAt = (step) => (money[step] ?? true) || (headMoney ? (headMoney[step] ?? true) : false);
  const no = (step, why, isMoney, mark = {}) => {
    const r = { step, why, money: isMoney, own: true, kind: states[step] === undefined ? 'missing' : states[step], ...mark };
    (offBeta.has(step) && !r.money ? hiddenRed : red).push(r);
  };
  if (!proven || proven.problem) {
    red.push({ step: '(input)', why: `the proven list couldn't be read: ${proven?.problem ?? 'none given'}`, money: true, own: true });
    return { failing: 0, testsFailing: 0, red, setAside: [], flaky: [], moneyByHead: [], retired: [], offBeta: [] };
  }
  const steps = proven.steps;
  const ranJourneys = new Set([...(target ?? newest?.ran ?? [])].map(journeyOfFile).filter(Boolean));
  const expected = (step) => !target || ranJourneys.has(step.split('#')[0]);
  const onList = listed ? new Set(listed) : null;
  const failing = new Set(
    Object.entries(states)
      .filter(([, s]) => s === 'failed')
      .map(([k]) => k),
  );
  const retired = [];
  // The unbuilt entries this pull request's baseline adds after a stricter test (only the seal gives headBaseline).
  const onMainBaseline = new Set((baseline?.steps ?? []).map((e) => e?.step));
  const headAddedEntries = headMoney
    ? (headBaseline?.steps ?? []).filter((e) => addedAfterStricterTest(e) && !onMainBaseline.has(e.step))
    : [];
  const headAdded = new Set(headAddedEntries.map((e) => e.step));
  // judge()'s money reds on this run's failing steps, with no named run and no pass history (above).
  const none = { states: {}, files: {}, tests: {} };
  const byMoney = new Map();
  const asMoney = judge({
    newest: { ...none, states: Object.fromEntries([...failing].map((k) => [k, 'failed'])) },
    named: none,
    baseline,
    money,
    issues,
    headMoney,
    headBaseline: headMoney ? (headBaseline ?? baseline) : null,
  });
  // Every red judge() gives that touches money: money by its own reading, a money flag the baseline disagrees on, or a
  // step money by main's rule or the head's.
  for (const r of asMoney.red) if (r.money || r.mismatch || moneyAt(r.step)) byMoney.set(r.step, r);
  for (const step of [...failing].sort(byStep)) {
    const m = byMoney.get(step);
    // `mismatch` goes on, so the merge seal reads the head's own money rule for it, as it does for judge()'s.
    const mark = m?.mismatch ? { mismatch: true } : {};
    // A proven step this pull request lists as unbuilt after a stricter test it carries (addedAfterStricterTest, the
    // baseline guard's to judge) leaves the proven list with the merge: its red is the stricter test's, not a break.
    if (steps.has(step) && !(headAdded.has(step) && !m))
      no(step, `proven on main, failing in this run${m ? `; ${m.why}` : ''}`, moneyAt(step) || Boolean(m), mark);
    else if (m) no(step, m.why, true, mark);
  }
  // An entry this pull request adds as unbuilt after a stricter test (judge(), addedAfterStricterTest) must fail here, ran
  // and failed: one that passes is no stricter test's red (on main it would read "called unbuilt, but passed"), and one
  // skipped or missing proves nothing (CI review on ca8ba4540d).
  for (const e of headAddedEntries) {
    const s = states[e.step];
    if (s !== 'failed')
      no(
        e.step,
        `this pull request adds it as unbuilt after a stricter test, but it ${
          s === 'flaky' ? 'passed on its retry' : s === 'passed' ? 'passes' : s === undefined ? 'is missing' : `is ${s}`
        } on this head: only a step the stricter test fails may be listed`,
        moneyAt(e.step),
      );
  }
  let missing = 0;
  for (const step of [...steps].sort(byStep)) {
    if (failing.has(step) || !expected(step)) continue;
    const s = states[step];
    if (s === 'passed' || s === 'flaky') continue;
    if (s === undefined && onList && !onList.has(step)) {
      retired.push(step);
      continue;
    }
    missing++;
    no(step, `proven on main, ${s ?? 'missing'} in this run`, moneyAt(step));
  }
  return {
    failing: failing.size + missing,
    testsFailing: 0,
    red,
    setAside: [],
    flaky: [],
    moneyByHead: asMoney.moneyByHead,
    retired,
    offBeta: hiddenRed,
  };
}

/** A git command's exit: 0 or 1 (a plain no). Any other failure (a missing object, a shallow clone, no git) throws, so a
 *  git error is never read as "no" (CI review on #7363, 7a3b0af). `exec` stands in for execFileSync in tests. */
function gitYes(args, exec = execFileSync) {
  try {
    exec('git', args, { stdio: 'ignore' });
    return true;
  } catch (e) {
    if (e?.status === 1) return false;
    throw new Error(`git ${args[0]} failed (${e?.status ?? e?.code ?? e?.message}), so the set-aside list can't be read`);
  }
}
/** Whether `sha` is this checkout's HEAD or an ancestor of it. Throws on a git error, never false. */
export function isAncestor(sha, exec) {
  if (!/^[0-9a-f]{40}$/i.test(String(sha))) throw new Error(`not a commit: ${sha}`);
  return gitYes(['merge-base', '--is-ancestor', String(sha), 'HEAD'], exec);
}
/** Whether the journeys workflow at `sha` writes a set-aside list. A run on a commit before it never had one. */
export function writesSetAside(sha, exec) {
  if (!/^[0-9a-f]{40}$/i.test(String(sha))) throw new Error(`not a commit: ${sha}`);
  return gitYes(['grep', '-q', '-F', '-e', '--set-aside-out', String(sha), '--', `.github/workflows/${JOURNEYS_FILE}`], exec);
}
/** The verdict reads main's history (isAncestor, writesSetAside), so a shallow clone is an error, never a short history. */
export function assertFullHistory(exec = execFileSync) {
  const out = String(exec('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' })).trim();
  if (out !== 'false') throw new Error(`this checkout is shallow (${out || 'unknown'}): the verdict job needs fetch-depth: 0`);
}

/** How many of main's newest finished runs to look through for the last complete set-aside list. */
export const PRIOR_LOOKBACK = 5;

/**
 * The last complete set-aside list on main: `runs` is historyRuns() (oldest first), `read(id)` a run's set-aside.json or
 * null (read(id, run) also gets the run), `predates(run)` true when the run's commit is from before the set-aside existed.
 * The newest run whose list is there, complete and written on `refs/heads/main` (never a tag named main) wins, so the end
 * dates carry on. `previous` is true only when that list is the run just before this one's: otherwise the step's
 * previous result is unknown and no failure is excused (setAsideSteps priorIsPrevious). Returns { steps, from, previous }.
 * A fresh list (`fresh`) starts only when main never had one: no runs, or a run from before the set-aside is reached
 * first. Otherwise, with no complete list among PRIOR_LOOKBACK runs, the list is `unreadable`: this run's list is then
 * incomplete and excuses nothing (fail closed), since a fresh start would forget each step's cool-down.
 */
export function priorSetAside(runs, read, predates = () => false) {
  const newest = runs.at(-1);
  for (const r of [...runs].reverse().slice(0, PRIOR_LOOKBACK)) {
    const list = read(r.id, r);
    if (list && list.ref === MAIN_REF && !list.incomplete && Array.isArray(list.steps))
      return { steps: list.steps, from: r.run_number, previous: r === newest };
    if (!list && predates(r)) return { steps: [], from: null, previous: false, fresh: true };
  }
  if (!runs.length) return { steps: [], from: null, previous: false, fresh: true };
  return { steps: [], from: null, previous: false, unreadable: true };
}

/**
 * Whether a verdict run is CI's on main: a full run (no target) that reads its list from main's own runs (--fetch) and
 * runs on refs/heads/main. A run given a --prior-set-aside file is never on main, with --fetch or without, whatever GITHUB_REF says,
 * so no file a person supplies can feed the list or excuse a failure.
 */
export const runIsOnMain = ({ target, fetch, ref, priorFile = false }) => !target && Boolean(fetch) && !priorFile && ref === MAIN_REF;

/** The set-aside judge() may use: only on main, from a complete list. Off main (a branch or a targeted run) and when
 *  this run's list is incomplete it excuses nothing (CI review on #7363, 7a3b0af). */
export const excusedSetAside = ({ setAside, onMain, incomplete }) => (onMain && !incomplete ? setAside : {});

/** The pass history after the named run: for each step, the newest run number that passed it. `reports` is
 *  [[runNumber, readReport() result]]. A pass only on the retry counts here on purpose: a pass means the step was built,
 *  so an `unbuilt` step that passed even once is red when it fails, which is the stricter reading for money steps too. */
export function passesSince(reports) {
  const out = {};
  for (const [n, r] of reports)
    for (const [step, s] of [...Object.entries(r.states), ...Object.entries(r.tests ?? {})])
      if ((s === 'passed' || s === 'flaky') && !(out[step] >= n)) out[step] = n;
  return out;
}

/**
 * The pass history with each `strengthenedBy` entry's passes kept only from runs that contain that commit: the runbook's
 * "test ahead of code" item 4 ("no completed run on main from `strengthenedBy` on passed the step"), and the stricter
 * TEST venue Nino's decision adds (8 Dec 2026, project-state decision PR #4573): a pass the TEST venue gave before it refused what the
 * real venue cannot serve proved nothing the step now asks. `contains(sha, runSha)` is true, false or undefined
 * (unread); `shas` maps a run number to its commit. Main's runs are in commit order, so when the newest pass's run lacks
 * the commit, no earlier pass has it either. An unread compare keeps the pass, so the step stays red (fail closed).
 * (Failure it prevents: J-derivatives-07 #6 passed in run 20933, before #14444, and would read "called unbuilt, but
 * passed on main" against its #4562 entry for as long as the baseline names run 1719.)
 */
export function strongerPassesOnly(passedSince, baseline, shas, contains) {
  const out = { ...passedSince };
  for (const e of baseline?.steps ?? []) {
    const n = out[e?.step];
    if (e?.state !== 'unbuilt' || n === undefined || !SHA.test(String(e.strengthenedBy ?? ''))) continue;
    const runSha = shas?.[n];
    if (SHA.test(String(runSha ?? '')) && contains(e.strengthenedBy, runSha) === false) delete out[e.step];
  }
  return out;
}

/** The finished runs on main to read for the history: after the named run, before this one, never cancelled or skipped,
 *  only main's own (a fork's branch named main reports head_branch "main" too). */
/** One of main's own runs: on main, from this repository (a fork's branch named main reports head_branch "main" too), and
 *  started by a push, the schedule or a dispatch, not a pull request. */
export const isMainRun = (r, repo) => r?.head_branch === 'main' && r?.head_repository?.full_name === repo && MAIN_EVENTS.has(r?.event);
export function historyRuns(runs, { repo, namedCreated, thisCreated, thisId }) {
  return runs
    .filter((r) => r.id !== thisId && isMainRun(r, repo))
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .filter((r) => r.created_at > namedCreated && r.created_at < thisCreated)
    .sort((a, b) => a.run_number - b.run_number);
}

/**
 * THE BRANCH'S OWN HISTORY. A run off main is held only to main's runs on commits its head contains: a step that passed
 * only in main's runs after the branch was cut was built in code the branch does not have, so its failure on the
 * branch is not a regression the branch made (intafaced #8284 at 49bd7d4, 14 Nov 2026: red only on J-agents-09 #1 to
 * #6, built on main by #8282 after its branch was cut, and one push only to merge main). Main's own runs, and every
 * run given no head, keep the whole history. `runs` is historyRuns() (oldest first); `compare(head, base)` is GitHub's
 * compare of `head...base`, the commits on `base` the head lacks. One call, against the newest history run's commit:
 * main is never rewritten, so every history run's commit is on it, and it is on the head exactly when it is not in
 * that list. A compare that can't be read or lists less than all it counts keeps the whole history, the stricter
 * reading, and says why (`kept`). Returns { runs, left: [run numbers left out], kept }.
 */
const SHA = /^[0-9a-f]{40}$/i;
export function branchRuns(runs, { run, repo, compare }) {
  const all = { runs, left: [], kept: null };
  if (!runs.length || isMainRun(run, repo)) return all;
  const head = run?.head_sha;
  const base = runs.at(-1)?.head_sha;
  if (!SHA.test(String(head)) || !SHA.test(String(base))) return { ...all, kept: 'the run or main has no commit to compare' };
  let cmp;
  try {
    cmp = compare(head, base);
  } catch (e) {
    return { ...all, kept: `the compare of ${head.slice(0, 7)} with main couldn't be read (${String(e?.message).split('\n')[0]})` };
  }
  if (!Array.isArray(cmp?.commits) || !Number.isInteger(cmp?.total_commits) || cmp.commits.length !== cmp.total_commits)
    return {
      ...all,
      kept: `the compare of ${head.slice(0, 7)} with main lists ${cmp?.commits?.length ?? 'no'} of ${cmp?.total_commits ?? '?'} commits`,
    };
  const lacking = new Set(cmp.commits.map((c) => String(c?.sha)));
  return {
    runs: runs.filter((r) => !lacking.has(r.head_sha)),
    left: runs.filter((r) => lacking.has(r.head_sha)).map((r) => r.run_number),
    kept: null,
  };
}

/**
 * The pass history's reports: `read(run)` gives a run's report, or null when the finished run kept none (its journeys
 * artifact is missing or has no report.json). A run with no report is skipped, named in `skipped`, never thrown on: a
 * finished main run that saved no report (run 4084, 12 Nov 2026: its shard merge hit GitHub's API rate limit; run 4005,
 * 11 Nov: no shard started) would otherwise fail every pull request's verdict until someone re-ran it. What a skip can let
 * through: a step that passed only in the skipped run, and fails now, counts as not built yet instead of red; main's own
 * next runs, which run every journey, catch it there. A report that can't be read (a refusal, a rate limit, a malformed
 * file) still throws: unreadable is red.
 */
export function readHistory(runs, read) {
  const reports = [];
  const skipped = [];
  for (const r of runs) {
    let report;
    try {
      report = read(r);
    } catch (e) {
      throw new Error(`run ${r.run_number}'s report couldn't be read (${e.message.split('\n')[0]}), so a pass in it can't be ruled out`);
    }
    if (report) reports.push([r.run_number, report]);
    else skipped.push(r.run_number);
  }
  return { reports, skipped };
}

/**
 * THE STORED PASS HISTORY (pass-history.json, in each main run's HISTORY_ARTIFACT). Reading main's
 * history run by run cost 208 API calls and about 10 minutes per verdict on 12 Nov 2026 (98 runs since the baseline, two
 * calls each), and the merge seal read it all again. Each main run now stores, for every history run it read and for
 * itself, the steps that passed there (passed or flaky, as passesSince counts them; `tests`: the same for tests with no
 * step title, since 14 Nov 2026, project-state #2232) and the attempt it read. A later
 * verdict reads the newest such file and only the runs it does not cover: a run newer than the file, a run the file read
 * at another attempt (re-run since), or one with no report (skipped again, so it can never turn every pull request red).
 * The pass history it gives is the same as reading every run: passesSince takes, per step, the newest run that passed it,
 * and each run's entry holds exactly the steps that run passed. Only main's own runs are in the history (historyRuns), so
 * only main's runs write files a verdict reads. A file that is missing or malformed is passed over; none found in the
 * newest STORED_LOOKBACK runs reads every run, as before.
 */
export const HISTORY_FILE = 'pass-history.json';
/** Its own artifact: a main run's report.json is about 25 MB (run 4095), its pass history a small part of that. */
export const HISTORY_ARTIFACT = 'real-app-journeys-pass-history';
export const STORED_LOOKBACK = 5;
export const HISTORY_VERSION = 1;
export const passedSteps = (report) =>
  Object.entries(report.states)
    .filter(([, s]) => s === 'passed' || s === 'flaky')
    .map(([step]) => step)
    .sort(byStep);
/** The tests with no step title a report passed (passed or flaky), keyed by testKey: stored beside `passed` as `tests`.
 *  An entry written before they were stored has no `tests`; it counts none of them as passed. */
export const passedTests = (report) =>
  Object.entries(report.tests ?? {})
    .filter(([, s]) => s === 'passed' || s === 'flaky')
    .map(([k]) => k)
    .sort(byStep);
export const attemptOf = (run) => Number(run.run_attempt || 1);
/** A stored file's run entries, or null when it isn't one this code reads. */
export function storedRuns(file) {
  if (file?.version !== HISTORY_VERSION || !file.runs || typeof file.runs !== 'object') return null;
  for (const e of Object.values(file.runs))
    if (!Number.isInteger(e?.number) || !Number.isInteger(e?.attempt) || !Array.isArray(e?.passed)) return null;
    else if (e.tests !== undefined && !Array.isArray(e.tests)) return null;
  return file.runs;
}
/** The newest stored file among the newest `lookback` history runs: { from: run number, runs } or null. `readFile(run)`
 *  gives the file or null; a refusal it throws is thrown on (unreadable is red); any other failure passes the file over. */
export function findStored(runs, readFile, { lookback = STORED_LOOKBACK, refusal = (e) => refusedDownload(e?.stderr) } = {}) {
  for (const r of [...runs].sort((a, b) => b.run_number - a.run_number).slice(0, lookback)) {
    let file;
    try {
      file = readFile(r);
    } catch (e) {
      if (refusal(e)) throw e;
      continue;
    }
    const got = storedRuns(file);
    if (got) return { from: r.run_number, runs: got };
  }
  return null;
}
/**
 * The pass history through a stored file: `read(run)` downloads one run's report (null when it kept none). Returns
 * readHistory's { reports, skipped } with each report reduced to the steps it passed, plus `entries` (each run's entry,
 * for the next file) and `read` (the run numbers downloaded).
 */
/** The runs historyThrough would download: every run the stored file does not hold at the attempt it finished on
 *  (a run with no report is never in a file, so it counts each time). With no stored file, every run. */
export function toDownload(runs, stored) {
  return runs.filter((r) => stored?.runs[String(r.id)]?.attempt !== attemptOf(r));
}
export function historyThrough(runs, { stored, read }) {
  const entries = {};
  const downloaded = [];
  const got = readHistory(runs, (r) => {
    const e = stored?.runs[String(r.id)];
    if (e && e.attempt === attemptOf(r)) {
      entries[r.id] = e;
      return {
        states: Object.fromEntries(e.passed.map((step) => [step, 'passed'])),
        tests: Object.fromEntries((e.tests ?? []).map((k) => [k, 'passed'])),
      };
    }
    downloaded.push(r.run_number);
    const report = read(r);
    if (report) entries[r.id] = { number: r.run_number, attempt: attemptOf(r), passed: passedSteps(report), tests: passedTests(report) };
    return report;
  });
  return { ...got, entries, read: downloaded };
}

// ── CLI ────────────────────────────────────────────────────────────────────
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
/** GET only. A refusal (403, 429) is thrown, never retried: the verdict is then red. A spent hourly budget is waited
 *  out once where the step allows it (budgetRetry), and its answer then stands. */
const ghApi = (path) =>
  budgetRetry(() => {
    countCall();
    return JSON.parse(
      execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github+json', path], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }),
    );
  });
/**
 * `call()`, and when it throws because the hourly budget is spent and the step allows a wait (api-budget.mjs
 * ghResetWait, API_BUDGET_WAIT_MIN): wait for the reset, then `call()` once more, whose answer or error stands.
 */
export function budgetRetry(call, { wait = pause, waitFor = ghResetWait, log = console.log } = {}) {
  try {
    return call();
  } catch (e) {
    const w = waitFor(`${e?.stderr ?? ''}\n${e?.message ?? ''}`);
    if (!w) throw e;
    log(`::notice title=${BUDGET_TITLE}::${waitLine(w.ms, w.reset)}`);
    wait(w.ms);
    return call();
  }
}
/**
 * Every item of a GitHub list, pages of 100. `most`: the most items GitHub serves for this list. Once that many are read,
 * the next page is empty by GitHub's own rule, so it is not asked for (intafaced#13394).
 */
const ghPages = (path, key, { most = Infinity } = {}) => {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const body = ghApi(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
    const items = key ? body[key] : body;
    out.push(...items);
    if (items.length < 100 || out.length >= most) return out;
  }
  throw new Error(`${path}: more than 20 pages`);
};
/**
 * GitHub serves at most 1,000 runs for a workflow's runs listed with `branch`, `status` or `created` (REST docs, "List
 * workflow runs for a workflow"). Main's history listing since the named run asks all three: on 4 Dec 2026 it held 2,500
 * runs, pages 1 to 10 came back full and page 11 came back empty with a total_count of 0, in every verdict and every seal
 * step (intafaced#13394). Stopping at 1,000 reads exactly the runs the empty page 11 left it with, one call fewer.
 */
const FILTERED_RUNS_MOST = 1000;
/** True only when `gh run download` failed because the run has no such artifact. Any other failure (a refused or
 *  rate-limited call, a network or server error) is not "no artifact": the list is unreadable, and unreadable is red. */
export function missingArtifact(stderr) {
  return /no valid artifacts found to download|no artifact matches any of the names or patterns provided/i.test(String(stderr ?? ''));
}
/** A JSON file from a run's journeys artifact (report.json by default). When `optional`, a run with no such artifact, or an
 *  artifact without the file, gives null; a download that fails for any other reason, or a malformed file, throws. */
/** A refusal (401, 403, 429 or a rate limit) is never retried: it is honoured. */
export function refusedDownload(stderr) {
  return /HTTP 40[13]|HTTP 429|rate limit/i.test(String(stderr ?? ''));
}
/** The last non-empty line gh wrote, so a failed read names gh's own error, not only "Command failed". */
export function lastLine(stderr) {
  return (
    String(stderr ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .pop() ?? ''
  );
}
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** `gh run download` with up to `tries` attempts. A missing artifact or a refusal fails at once; any other failure (a
 *  dropped connection to the artifact store, a 5xx) is tried again after a pause, and the last one throws with gh's own
 *  last line in its first line. */
export function ghDownload(args, { run = execFileSync, wait = pause, tries = 3, pauses = [5_000, 15_000], waitFor = ghResetWait } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      // A spent hourly budget is waited out once where the step allows it (budgetRetry); then it is a refusal as before.
      return budgetRetry(
        () => {
          // `gh run download --name` lists the run's artifacts, then fetches the one: two calls.
          countCall();
          countCall();
          return run('gh', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        },
        { wait, waitFor },
      );
    } catch (e) {
      if (missingArtifact(e.stderr) || refusedDownload(e.stderr) || attempt >= tries) {
        const said = lastLine(e.stderr);
        if (said) e.message = `${e.message.split('\n')[0]}: ${said} (attempt ${attempt} of ${tries})\n${e.message}`;
        throw e;
      }
      wait(pauses[Math.min(attempt - 1, pauses.length - 1)]);
    }
  }
}
export function downloadReport(
  repo,
  runId,
  file = 'report.json',
  optional = file !== 'report.json',
  { artifact = JOURNEYS_ARTIFACT, ...opts } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), 'verdict-'));
  try {
    try {
      ghDownload(['run', 'download', String(runId), '--repo', repo, '--name', artifact, '--dir', dir], opts);
    } catch (e) {
      if (optional && missingArtifact(e.stderr)) return null;
      throw e;
    }
    const f = join(dir, file);
    if (!existsSync(f)) {
      if (optional) return null;
      throw new Error(`run ${runId}'s ${artifact} artifact has no ${file}`);
    }
    return json(f);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
export function manifestsAt(root) {
  const manifests = new Map();
  for (const parent of ['apps', 'services', 'packages', 'tooling']) {
    const dir = join(root, parent);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const f = join(dir, name.name, 'package.json');
      if (name.isDirectory() && existsSync(f)) manifests.set(`${parent}/${name.name}`, json(f));
    }
  }
  // A Rust service: a crate named for the service it is (`crates/svc-tax`), read from its Cargo.toml (isMoneyPackage).
  const crates = join(root, 'crates');
  if (existsSync(crates))
    for (const name of readdirSync(crates, { withFileTypes: true }))
      if (name.isDirectory() && /^svc-[a-z0-9-]+$/.test(name.name) && existsSync(join(crates, name.name, 'Cargo.toml')))
        manifests.set(`crates/${name.name}`, { name: name.name, rustService: true });
  return manifests;
}

/** The set-aside's money guard (setAsideGuard) as a checkout at `root` holds it: what a `flaky` issue's
 *  `<!-- money-flaky: STEP -->` mark is read from (project-state's pull ranks a money flake ahead of journey builds). */
export function moneyGuardAt(root) {
  const journeys = json(join(root, 'docs/roadmap/journeys.json'));
  const slices = json(join(root, 'docs/roadmap/slices.json'));
  return setAsideGuard({ journeys, slices, money: moneyRule({ journeys, slices, manifests: manifestsAt(root) }) });
}

/** The baseline and the money rule as a checkout at `root` holds them (the run's own commit; for the merge seal, the
 *  default branch's copy). */
export function rootInputs(root, baselineFile) {
  const journeys = json(join(root, 'docs/roadmap/journeys.json'));
  const slices = json(join(root, 'docs/roadmap/slices.json'));
  const money = moneyRule({ journeys, slices, manifests: manifestsAt(root) });
  return {
    baseline: json(baselineFile ?? join(root, BASELINE_PATH)),
    money,
    // The set-aside's own money guard and each journey's owner (its module area).
    guard: setAsideGuard({ journeys, slices, money }),
    owners: Object.fromEntries(journeys.map((j) => [j.id, j.module])),
    // Each journey's order (1, 2, 3), for the beta lane.
    orders: Object.fromEntries(journeys.map((j) => [j.id, j.order])),
  };
}

/**
 * The verdict's inputs read from GitHub, GET only: the baseline's named run's report, the pass history on main after it
 * and before the run judged (`thisRunId`, or `thisRun` when already read), and the regression issues the baseline names.
 * Returns { named, passedSince, issues, problems, shas, skipped }; `skipped` lists the history runs that finished with no
 * report (readHistory); `leftOut` the history runs on commits a run off main does not contain (branchRuns); `entries` each history run's stored entry (historyThrough), null when the history couldn't be
 * read. Each input that can't be read is a problem, which is red, never
 * green. `shas` maps the run number of the named run and of each history run to its head commit (the merge seal reads
 * where a step last passed from it). `reports` caches downloaded reports by run id, so the merge seal reading several runs downloads each once.
 */
export function fetchInputs({
  repo,
  baseline,
  thisRunId,
  thisRun,
  reports = new Map(),
  log = console.log,
  readStored = (r) => downloadReport(repo, r.id, HISTORY_FILE, true, { artifact: HISTORY_ARTIFACT }),
  compare = (head, base) => ghApi(`/repos/${repo}/compare/${head}...${base}`),
  get = ghApi,
  pages = ghPages,
  memo = null,
  issuesOnly = false,
}) {
  // `memo` (a Map the caller keeps for one process): each GET this reads is read once, however many runs it judges. The
  // merge seal judges up to MAIN_LOOKBACK of main's runs and every run on the head with the same baseline, and each read
  // main's whole run history since the named run (13 pages on 22 Nov 2026), the named run and every regression issue
  // again: 218 calls for one seal step on #9630, the largest spender of the workflow token's hourly budget. A failed read
  // is not kept, so it is read again and fails again, never stands as an answer.
  const once = (key, read) => {
    if (!memo) return read();
    if (!memo.has(key)) memo.set(key, read());
    return memo.get(key);
  };
  if (memo) {
    const fresh = readStored;
    readStored = (r) => once(`stored ${r.id}`, () => fresh(r));
    const direct = compare;
    compare = (head, base) => once(`compare ${head}...${base}`, () => direct(head, base));
  }
  const problems = [];
  const reportOf = (id, raw) => {
    if (!reports.has(id)) reports.set(id, readReport(raw ?? downloadReport(repo, id)));
    return reports.get(id);
  };
  let skipped = [];
  let leftOut = [];
  let entries = null;
  let named = null;
  let passedSince = {};
  const issues = {};
  const shas = {};
  let judged = null;
  const readIssues = () => {
    for (const n of [...new Set((baseline.steps ?? []).filter((e) => e.state === 'regression').map((e) => e.issue))]) {
      try {
        issues[n] = once(`issue ${n}`, () => ({
          issue: get(`/repos/${repo}/issues/${n}`),
          comments: pages(`/repos/${repo}/issues/${n}/comments`),
        }));
      } catch (e) {
        issues[n] = { problem: e.message.split('\n')[0] };
      }
    }
  };
  // `issuesOnly`: a pull request's own verdict (judgeOwn) reads the regression issues alone, never main's runs.
  if (issuesOnly) {
    readIssues();
    return { named, passedSince, issues, problems, shas, skipped, entries, leftOut, run: judged };
  }
  try {
    named = reportOf(baseline.run.id);
  } catch (e) {
    problems.push(`the baseline's named run ${baseline?.run?.number} (${baseline?.run?.id}) report couldn't be read: ${e.message}`);
  }
  try {
    const namedRun = once(`run ${baseline.run.id}`, () => get(`/repos/${repo}/actions/runs/${baseline.run.id}`));
    const run = thisRun ?? get(`/repos/${repo}/actions/runs/${thisRunId}`);
    judged = run;
    const all = once(`main since ${namedRun.created_at}`, () =>
      pages(
        `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&status=completed&created=${encodeURIComponent(`>=${namedRun.created_at}`)}`,
        'workflow_runs',
        { most: FILTERED_RUNS_MOST },
      ),
    );
    shas[namedRun.run_number] = namedRun.head_sha;
    const runs = historyRuns(all, { repo, namedCreated: namedRun.created_at, thisCreated: run.created_at, thisId: run.id });
    for (const r of runs) shas[r.run_number] = r.head_sha;
    // The newest stored pass history, looked for among every run on main: its entries are per run, so the newest
    // covers the most. The cap counts what is left to download among every run on main (toDownload), so a run off
    // main is held to the same bound as main's own.
    const stored = findStored(runs, readStored);
    const left = toDownload(runs, stored).length;
    if (left > HISTORY_MAX)
      throw new Error(
        `${left} of ${runs.length} finished runs on main since run ${baseline.run.number} are not in a stored pass history, more than ${HISTORY_MAX}: rewrite the baseline from a newer run`,
      );
    // Off main, only main's runs on commits this run's head contains (branchRuns).
    const own = branchRuns(runs, { run, repo, compare });
    leftOut = own.left;
    if (own.kept) log(`pass history: every run on main is read, ${own.kept}`);
    // Then only the runs the stored history doesn't cover (historyThrough). A finished run that kept no report is
    // skipped (readHistory), only in the history: the named run must have one.
    const history = historyThrough(own.runs, {
      stored,
      read: (r) => {
        if (reports.has(r.id)) return reports.get(r.id);
        const got = downloadReport(repo, r.id, 'report.json', true);
        return got ? reportOf(r.id, got) : null;
      },
    });
    skipped = history.skipped;
    entries = history.entries;
    log(
      `pass history: ${history.reports.length} finished run(s) on main after run ${baseline.run.number}` +
        (stored ? `, from run ${stored.from}'s stored history` : ', no stored history found') +
        `; downloaded ${history.read.length}` +
        (skipped.length ? `; skipped, finished with no report: run ${skipped.join(', run ')}` : '') +
        (leftOut.length ? `; left out, on commits this head does not contain: run ${leftOut.join(', run ')}` : ''),
    );
    passedSince = passesSince(history.reports);
    passedSince = strongerPassesOnly(passedSince, baseline, shas, (sha, runSha) => {
      let status;
      try {
        status = compare(sha, runSha)?.status;
      } catch {
        return undefined;
      }
      return status ? ['ahead', 'identical'].includes(status) : undefined;
    });
  } catch (e) {
    problems.push(`the pass history couldn't be read: ${e.message}`);
  }
  readIssues();
  return { named, passedSince, issues, problems, shas, skipped, entries, leftOut, run: judged };
}

function main() {
  const root = process.cwd();
  const red = [];
  const problem = (why) => red.push({ step: '(input)', why, money: true });
  const reportFile = arg('--report');
  const { baseline, money, guard, owners, orders } = rootInputs(root, arg('--baseline'));
  const targetText = arg('--target') ?? process.env.JOURNEYS_TARGET ?? '';
  const target = targetText.trim()
    ? new Set(
        targetText
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((f) => f.split('/').pop()),
      )
    : null;
  const repo = process.env.GITHUB_REPOSITORY;
  const fetch = process.argv.includes('--fetch');
  // A run off main (a pull request's, a branch's) is judged on its own report against the proven list
  // (judgeOwn, project-state #4385); main's runs keep the baseline, its named run and main's pass history (judge).
  // Offline, --own asks for the same.
  const own = process.argv.includes('--own') || (fetch && process.env.GITHUB_REF !== MAIN_REF);

  let newest = null;
  if (!reportFile || !existsSync(reportFile)) problem('this run kept no merged journey report');
  else newest = readReport(json(reportFile));

  let named = null;
  let passedSince = {};
  let issues = {};
  let skipped = [];
  let leftOut = [];
  let entries = null;
  let thisRun = {
    number: Number(arg('--run-number') ?? process.env.GITHUB_RUN_NUMBER) || null,
    at: arg('--now') ?? new Date().toISOString(),
  };
  // This run as fetchInputs read it, so the set-aside list below reads it no second time (intafaced#13349).
  let current = null;
  if (own) {
    // Nothing of main's runs: the proven list is read below, from this commit; only the regression issues, when fetching.
    if (fetch) {
      const got = fetchInputs({ repo, baseline, thisRunId: process.env.GITHUB_RUN_ID, issuesOnly: true });
      issues = got.issues;
      for (const why of got.problems) problem(why);
    } else if (arg('--issues-file')) issues = json(arg('--issues-file'));
  } else if (fetch) {
    const got = fetchInputs({ repo, baseline, thisRunId: process.env.GITHUB_RUN_ID });
    ({ named, passedSince, issues, skipped, entries, leftOut = [] } = got);
    if (String(got.run?.id) === String(process.env.GITHUB_RUN_ID)) current = got.run;
    for (const why of got.problems) problem(why);
  } else {
    try {
      if (arg('--named-report')) named = readReport(json(arg('--named-report')));
      else problem("no report of the baseline's named run was given");
    } catch (e) {
      problem(`the baseline's named run ${baseline?.run?.number} (${baseline?.run?.id}) report couldn't be read: ${e.message}`);
    }
    try {
      if (arg('--history-dir')) {
        const dir = arg('--history-dir');
        const reports = readdirSync(dir)
          .filter((n) => /^\d+$/.test(n) && existsSync(join(dir, n, 'report.json')))
          .map((n) => [Number(n), readReport(json(join(dir, n, 'report.json')))])
          .filter(([n]) => n > baseline.run.number);
        passedSince = passesSince(reports);
      } else problem("no pass history since the baseline's named run was given");
    } catch (e) {
      problem(`the pass history couldn't be read: ${e.message}`);
    }
    if (arg('--issues-file')) issues = json(arg('--issues-file'));
  }

  // The set-aside list: the last run on main's, carried on, plus this run's own flaky steps when it ran on main (a
  // targeted run on a branch never retries). An unreadable list is red, and this run's list says it is incomplete, so
  // the next run reads an earlier one instead of starting over.
  let prior = [];
  let priorIsPrevious = false;
  let incomplete = false;
  const carry = (found, from) => {
    if (found.unreadable) {
      incomplete = true;
      console.log(`::warning::no complete set-aside list ${from}: this run's list is incomplete and excuses nothing`);
      return;
    }
    prior = found.steps;
    priorIsPrevious = found.previous;
  };
  try {
    if (arg('--prior-set-aside')) {
      // Offline: the file stands for the run just before this one; an incomplete one leaves no complete list to read.
      const list = json(arg('--prior-set-aside'));
      carry(list.incomplete ? { unreadable: true } : { steps: list.steps ?? [], previous: true }, 'in the given file');
    } else if (fetch && !own) {
      // A run off main reads none of main's runs (judgeOwn): it excuses nothing, so it carries no set-aside list.
      assertFullHistory();
      current ??= ghApi(`/repos/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`);
      thisRun = { number: current.run_number, at: current.created_at };
      const recent = ghApi(`/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&status=completed&per_page=30`).workflow_runs;
      const found = priorSetAside(
        historyRuns(recent, { repo, namedCreated: '', thisCreated: current.created_at, thisId: current.id }),
        // Only a run whose commit is in this run's history: a run on anything else named main never feeds the list.
        (id, r) => (isAncestor(r.head_sha) ? downloadReport(repo, id, 'set-aside.json') : null),
        (r) => isAncestor(r.head_sha) && !writesSetAside(r.head_sha),
      );
      carry(found, `in main's last ${PRIOR_LOOKBACK} finished runs`);
      console.log(
        found.from
          ? `set-aside list carried on from run ${found.from}${found.previous ? '' : ', not the run just before this one: no failure is excused this run'}`
          : found.fresh
            ? 'no earlier set-aside list on main: it starts from this run'
            : '',
      );
    }
  } catch (e) {
    incomplete = true;
    problem(`the last run on main's set-aside list couldn't be read: ${e.message.split('\n')[0]}`);
  }
  // On main only (runIsOnMain): a branch run, a targeted run or an offline run neither adds to the list nor is excused.
  const onMain = runIsOnMain({ target, fetch, ref: process.env.GITHUB_REF, priorFile: Boolean(arg('--prior-set-aside')) });
  // The stored pass history (HISTORY_FILE) for the next verdicts: on main only, and only when this run read its whole
  // history. Its own entry is this run's report, at this attempt.
  if (arg('--history-out') && onMain && entries) {
    const runs = { ...entries };
    if (newest && process.env.GITHUB_RUN_ID)
      runs[process.env.GITHUB_RUN_ID] = {
        number: thisRun.number,
        attempt: Number(process.env.GITHUB_RUN_ATTEMPT || 1),
        passed: passedSteps(newest),
        tests: passedTests(newest),
      };
    writeFileSync(arg('--history-out'), `${JSON.stringify({ version: HISTORY_VERSION, run: thisRun.number, runs })}\n`);
  }
  const setAside = newest
    ? setAsideSteps({ prior, priorIsPrevious, states: onMain ? newest.states : {}, money: guard, owners, run: thisRun })
    : {};
  // The steps whose test showed a screen the hosted beta hides (notOnBeta), and, on a beta pull request's run, the reds
  // that hold nothing (betaLane). Every other run, main's included, judges every step as before.
  const beta = newest ? notOnBeta(newest.screens, (paths) => betaHidden(paths, { rule: arg('--beta-rule') ?? BETA_RULE })) : { steps: [] };
  const betaPull =
    !onMain &&
    process.env.GITHUB_REF !== MAIN_REF &&
    process.env.GITHUB_EVENT_NAME === 'pull_request' &&
    isBetaPull({ headRef: process.env.GITHUB_HEAD_REF });
  const offBeta = betaPull ? betaLane({ beta, guard, modules: owners, orders }) : NO_LANE;
  const verdict = own
    ? judgeOwn({ newest, proven: provenAt(root), money, baseline, target, listed: Object.keys(money), offBeta, issues })
    : newest && named
      ? judge({
          newest,
          named,
          baseline,
          money,
          guard,
          passedSince,
          issues,
          target,
          setAside: excusedSetAside({ setAside, onMain, incomplete }),
          onMain,
          offBeta,
        })
      : { failing: 0, testsFailing: 0, red: [], setAside: [], flaky: [], retired: [], offBeta: [] };
  verdict.red.unshift(...red);
  const asideRows = Object.entries(setAside)
    .sort(([a], [b]) => byStep(a, b))
    .map(([step, { before, ...a }]) => ({ step, file: newest?.files[step] ?? null, state: newest?.states[step] ?? 'missing', ...a }));
  const showBeta = Boolean(arg('--set-aside-out'));
  if (showBeta) {
    // Not proven from this run: every set-aside step, and every step with a test Playwright called flaky (a pass only on
    // its retry, or a failure whose retry was skipped), money or not.
    const flakyNow = [...(newest?.retried ?? [])];
    const notProven = [...new Set([...asideRows.filter((r) => r.active).map((r) => r.step), ...flakyNow])].sort(byStep);
    // The steps whose test showed a screen the hosted beta hides (`beta`, above): listed apart from notProven, since a
    // reader sends a notProven step to its flaky issue, and a step on a hidden room needs its room built in Volt, not a retry.
    // The ref it ran on: the next run takes the list only from refs/heads/main.
    const out = {
      days: SET_ASIDE_DAYS,
      run: thisRun,
      ref: process.env.GITHUB_REF ?? null,
      ...(incomplete || !newest ? { incomplete: true } : {}),
      steps: asideRows,
      notProven,
      // The steps on a screen the hosted beta hides, each with its hidden paths (owner decision 24 Nov 2026: not proven
      // from this run). `betaUnread`: the beta's rule couldn't be read, so no step of this run is known to be on the beta.
      notOnBeta: beta.steps,
      ...(beta.unread ? { betaUnread: beta.unread } : {}),
      // The steps that passed only on their retry and no set-aside tracks, each with its journey's owner, for Main
      // trust's one `flaky` issue each. Each is in notProven too.
      flaky: verdict.flaky.map((step) => ({
        step,
        file: newest?.files[step] ?? null,
        owner: owners[step.split('#')[0]] ? `the ${owners[step.split('#')[0]]} area` : null,
        // The set-aside's money guard: a money step's issue carries the `money-flaky` mark (unknown means money).
        money: guard[step] ?? true,
        run: thisRun,
      })),
    };
    writeFileSync(arg('--set-aside-out'), `${JSON.stringify(out, null, 2)}\n`);
  }
  const lines = [
    own ? "### Verdict on this run's own report, against the proven list" : '### Verdict against the list of steps not built yet',
    '',
    own
      ? `Off main, so judged on this run alone (project-state #4385): red only for a step in \`${PROVEN_PATH}\` that fails, is skipped or is missing here, or a money step that fails and the baseline doesn't list as unbuilt. Main's runs are not read; main's full run after the merge judges every step.${target ? ` Targeted run: ${[...target].join(', ')}.` : ''}`
      : `Baseline: run ${baseline.run?.number} (\`${BASELINE_PATH}\`).${target ? ` Targeted run: ${[...target].join(', ')}.` : ''}`,
    ...(skipped.length
      ? [
          '',
          `Pass history: skipped main run ${skipped.join(', run ')}, finished with no report. A step that passed only there and fails here counts as not built yet; main's next full run catches it.`,
        ]
      : []),
    ...(leftOut.length
      ? [
          '',
          `Pass history: left out main run ${leftOut.join(', run ')}, on commits this head does not contain. A step built on main after this branch was cut is not held against it; main's own runs still judge it.`,
        ]
      : []),
    redSummary(verdict, { own }),
    '',
    ...(verdict.red.length
      ? verdict.red.map((r) => `- ${r.step}${r.money ? ' (money)' : ''}: ${r.why}`)
      : [
          own
            ? 'No proven step and no money step fails here, so this run is green.'
            : 'Every failing step is on the list by its rules, so this run is green.',
        ]),
    '',
    `### Retired: ${own ? 'proven' : `passed in run ${baseline.run?.number}`}, no longer on the journey list, missing now: ${verdict.retired.length}`,
    '',
    "A step docs/roadmap/journeys.json no longer lists left with its test; the journey-list guard lets a step leave the list only on an owner's `Journey-retired:` line. It does not turn this verdict red. A step still on the list stays red when missing.",
    '',
    ...(verdict.retired.length ? verdict.retired.map((step) => `- ${step}: retired, missing now`) : ['None.']),
    '',
    ...stepLessLines(newest?.runTests),
    `### Set aside by the machine: ${asideRows.filter((r) => r.active).length}`,
    '',
    `A step that failed, then passed on its retry, on main, is set aside for ${SET_ASIDE_DAYS} days from the first such run. It still runs and its result is below; it doesn't count as proven; its failure doesn't turn this verdict red. A money step is never set aside.`,
    '',
    ...(asideRows.length
      ? asideRows.map(
          (r) =>
            `- ${r.step}: ${r.state} in this run; ${r.active ? `set aside until ${r.until}` : `set-aside ended ${r.until}, so it blocks again`} (first flaky in run ${r.since}); owner: ${r.owner}${verdict.setAside.includes(r.step) ? '; its failure was kept out of the red' : ''}`,
        )
      : ['None.']),
    '',
    `### Outside the beta's own journeys, not holding this beta pull request: ${verdict.offBeta.length}`,
    '',
    `The beta lane (journey-verdict.mjs BETA_GATE, ${BETA_GATE}${offBeta.on ? '' : '; off for this run: not a beta pull request, or the beta rule unread'}): on a beta pull request (a \`beta/\` branch), a red step holds it only when it is money, on the tester path, or an Order 1 step on a screen the beta shows. The rest are listed here and don't turn this verdict red. Main runs every journey after the merge, and a red there is reverted. Every other pull request, and main, is judged as before.`,
    '',
    ...(verdict.offBeta.length ? verdict.offBeta.map((r) => `- ${r.step}: ${r.why}`) : ['None.']),
    '',
    ...(showBeta
      ? [
          `### On a screen the hosted beta hides: ${beta.unread ? 'unknown' : beta.steps.length}`,
          '',
          "A step counts as proven only when it passes on the build the hosted beta serves (owner decision, 24 Nov 2026). A step whose test showed a screen the beta hides (a room not yet in Volt, or switched off) still runs, but it is not proven from this run (set-aside.json `notOnBeta`). Being on a hidden screen doesn't turn this verdict red; its failure still does, except on a beta pull request (the beta lane above).",
          '',
          ...(beta.unread
            ? [
                `The beta's rule couldn't be read (${beta.unread}), so no step of this run is known to be on the beta (set-aside.json \`betaUnread\`).`,
              ]
            : beta.steps.length
              ? beta.steps.map((r) => `- ${r.step}: ${r.paths.join(', ')}`)
              : ['None.']),
          '',
        ]
      : []),
    `### Steps that passed only on their retry: ${verdict.flaky.length}`,
    '',
    'A step that fails, then passes on its retry, is a pass, money step or not: it does not turn this verdict red, it never counts as proven from this run, and on main Main trust opens one `flaky` issue for it. Failing on every try still fails, and starts its revert.',
    '',
    ...(verdict.flaky.length
      ? verdict.flaky.map(
          (step) =>
            `- ${step}${(money[step] ?? true) ? ' (money)' : ''}: passed on its retry, not proven in this run; owner: ${owners[step.split('#')[0]] ? `the ${owners[step.split('#')[0]]} area` : 'none named'}`,
        )
      : ['None.']),
  ];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exit(verdict.red.length ? 1 : 0);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
