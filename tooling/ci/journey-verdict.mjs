#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';
import { ghResetWait, pause, runGh } from './api-budget.mjs';
import { countCall } from './api-count.mjs';
import { BETA_SCREENS } from '../scripts/journey-screens.mjs';
import { isEntry } from '../scripts/is-entry.mjs';
import { isLaunch } from './launch-journeys.mjs';

export const BASELINE_PATH = 'docs/runbooks/journey-baseline.json';
export const JOURNEYS_FILE = 'real-app-journeys.yml';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';
export const LEDGER_CLIENT = '@intafaced/ledger-client';
export const HISTORY_MAX = 150;
export const SET_ASIDE_DAYS = 7;

export const redSummary = (verdict, { own }) =>
  own
    ? `Failing steps, and proven steps missing: ${verdict.failing}; red: **${verdict.red.length}**.`
    : `Failing or missing steps: ${verdict.failing}; tests with no step title failing after a pass on main: ${verdict.testsFailing ?? 0}; outside the list or against its rules: **${verdict.red.length}**.`;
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

const FAILED_ATTEMPT = new Set(['failed', 'timedOut']);
export const passedAfterFailing = (t) => {
  const r = (t.results ?? []).map((x) => x.status);
  const firstFail = r.findIndex((x) => FAILED_ATTEMPT.has(x));
  return firstFail !== -1 && r.slice(firstFail + 1).includes('passed');
};
export const testPassed = (t) => t.status === 'expected' || (t.status === 'flaky' && passedAfterFailing(t));
const PARTIAL_JOURNEY_FILE = /^J-[a-z0-9-]+\.pw\.mjs$/;
export const isJourneyFile = (file) => PARTIAL_JOURNEY_FILE.test(file);
const RUN_FILE_NAME = /^[A-Za-z0-9._-]+\.pw\.mjs$/;
export const TEST_KEY = '#test ';
export const testKey = (file, title) => {
  const id = /^(J-[a-z0-9-]+?-\d+)\b/.exec(title ?? '')?.[1] ?? /^(J-[a-z0-9-]+?-\d+)[-.]/.exec(file)?.[1] ?? file;
  return `${id}${TEST_KEY}${file} › ${title}`;
};
export const isTestKey = (key) => String(key).includes(TEST_KEY);
export const testOfKey = (key) => {
  const s = String(key);
  const at = s.indexOf(TEST_KEY);
  const rest = s.slice(at + TEST_KEY.length);
  return `${s.slice(0, at)} › ${rest.slice(rest.indexOf(' › ') + 3)}`;
};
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
  const runTests = {};
  const files = {};
  const tests_ = {};
  const testFiles = {};
  const retried = new Set();
  const ran = new Set();
  const partial = new Set();
  const partialFailed = new Set();
  const screens = {};
  const walk = (suite, file) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const key = stepOf(spec.title);
      if (!key) {
        const tests = spec.tests ?? [];
        const f = String(spec.file ?? here ?? '')
          .split('/')
          .pop();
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
  const carried = new Set(Object.keys(report?.night?.files ?? {}));
  return { states, files, ran: [...ran].sort(), retried, tests: tests_, testFiles, screens, runTests, carried };
}
export function betaScreensOf(tests) {
  const out = new Set();
  for (const t of tests ?? [])
    for (const a of [...(t.annotations ?? []), ...(t.results ?? []).flatMap((r) => r.annotations ?? [])]) {
      if (a?.type !== BETA_SCREENS) continue;
      try {
        for (const path of JSON.parse(a.description)) if (typeof path === 'string') out.add(path);
      } catch {}
    }
  return out;
}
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

export const BETA_GATE = 'lane';
export const BETA_BRANCH = /^beta\//;
export const TESTER_PATH = new Set(['identity', 'wallet', 'home-ia', 'cex-spot', 'derivatives', 'charts-desk', 'portfolio']);
export const isBetaPull = ({ headRef, headRepo, repo = null }) =>
  BETA_BRANCH.test(String(headRef ?? '')) && (repo === null || headRepo === repo);
export const NO_LANE = { on: false, has: () => false };
export function betaLane({ beta, guard, modules, orders, mode = BETA_GATE }) {
  if (mode !== 'lane' || !beta || beta.unread || !Array.isArray(beta.steps)) return NO_LANE;
  const hidden = new Set(beta.steps.map((r) => r?.step));
  const journeyOf = (k) => String(k).split('#')[0];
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
export const betaHidden = (paths, { rule = BETA_RULE, exec = execFileSync } = {}) =>
  JSON.parse(exec(process.execPath, [rule], { input: JSON.stringify(paths), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })).hidden;
function specState(tests) {
  return tests.length && tests.every((t) => t.status === 'skipped')
    ? 'skipped'
    : tests.length && tests.every(testPassed)
      ? tests.some((t) => t.status === 'flaky')
        ? 'flaky'
        : 'passed'
      : 'failed';
}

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
const isMoneyPackage = (m) => m?.name === LEDGER_CLIENT || dependsOnLedgerClient(m) || m?.rustService === true;
export const moneyCodeDirs = (manifests) =>
  new Set([
    ...[...manifests].filter(([, m]) => isMoneyPackage(m) && !m.rustService).map(([dir]) => dir),
    'services/svc-edge',
    'services/svc-ops',
    'services/svc-protocol',
  ]);
const ownMark = (st) => (typeof st.money === 'boolean' ? st.money : null);
export function moneyRule({ journeys, slices, manifests }) {
  const money = new Set([...manifests].filter(([, m]) => isMoneyPackage(m)).map(([root]) => root));
  const bySlice = new Map(slices.map((s) => [s.id, s]));
  const sliceMoney = (id) =>
    (bySlice.get(id)?.touches ?? []).some((t) => {
      const root = touchRoot(t);
      return root === null || money.has(root) || (root.startsWith('services/') && money.has(root.replace(/^services\//, 'crates/')));
    });
  const steps = {};
  for (const j of journeys) for (const st of j.steps ?? []) steps[`${j.id}#${st.n}`] = ownMark(st) ?? (st.slices ?? []).some(sliceMoney);
  return steps;
}

export function setAsideGuard({ journeys, slices, money }) {
  const touches = new Map(slices.map((x) => [x.id, x.touches ?? []]));
  const out = {};
  for (const j of journeys)
    for (const st of j.steps ?? []) {
      const key = `${j.id}#${st.n}`;
      const ids = st.slices ?? [];
      out[key] =
        ownMark(st) ??
        ((money[key] ?? true) ||
          /^J-(wallet|bank|pay|p2p)-/.test(j.id) ||
          j.id === 'J-ops-console-27' ||
          ids.length === 0 ||
          ids.some((id) => !(touches.get(id)?.length > 0)));
    }
  return out;
}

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

export function setAsideSteps({ prior = [], priorIsPrevious = true, states = {}, money, owners = {}, run, days = SET_ASIDE_DAYS }) {
  const now = Date.parse(run.at);
  const owner = (step) => (owners[step.split('#')[0]] ? `the ${owners[step.split('#')[0]]} area` : null);
  const out = {};
  for (const e of prior) {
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

export const addedAfterStricterTest = (e) => e?.state === 'unbuilt' && (e.strengthenedIn !== undefined || e.strengthenedBy !== undefined);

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
  listed = Object.keys(headMoney ?? money ?? {}),
}) {
  const onList = new Set(listed);
  const inScope = (step, files) => !target || target.has(files[step]);
  const asideNow = (step) => setAside[step]?.active && !(guard[step] ?? true);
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
  const retired = [];
  for (const [step, s] of Object.entries(named.states))
    if ((s === 'passed' || s === 'flaky') && !RAN.has(newest.states[step]) && inScope(step, named.files)) {
      if (newest.states[step] === undefined && !onList.has(step)) retired.push(step);
      else failing.add(step);
    }
  retired.sort(byStep);
  const entries = new Map();
  const dupes = new Set();
  for (const e of baseline?.steps ?? []) entries.has(e.step) ? dupes.add(e.step) : entries.set(e.step, e);
  const notBaselined = new Set((baseline?.notBaselined ?? []).map((e) => e.step));
  const runNo = baseline?.run?.number;
  const red = [];
  const hiddenRed = [];
  const kept = [];
  const moneyByHead = [];
  const headEntries = new Map();
  if (headMoney) for (const e of headBaseline?.steps ?? []) if (!headEntries.has(e?.step)) headEntries.set(e?.step, e);
  for (const step of [...failing].sort(byStep)) {
    const ruled = money[step] ?? true;
    const e = entries.get(step);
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
  const journeyMoney = (id) => {
    const known = Object.entries(money).filter(([k]) => k.split('#')[0] === id);
    return !known.length || known.some(([, m]) => m);
  };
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

export const PROVEN_PATH = 'tooling/ci/proven-steps.json';
const STEP_ID = /^J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+#\d+$/;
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
export function provenAt(root) {
  try {
    return readProven(readFileSync(join(root, PROVEN_PATH), 'utf8'));
  } catch (e) {
    return { steps: new Set(), problem: `${PROVEN_PATH} couldn't be read (${e.code ?? e.message})` };
  }
}
const JOURNEY_FILE_ID = /^(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
export const journeyOfFile = (f) =>
  JOURNEY_FILE_ID.exec(
    String(f ?? '')
      .split('/')
      .pop(),
  )?.[1] ?? null;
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
  const onMainBaseline = new Set((baseline?.steps ?? []).map((e) => e?.step));
  const headAddedEntries = headMoney
    ? (headBaseline?.steps ?? []).filter((e) => addedAfterStricterTest(e) && !onMainBaseline.has(e.step))
    : [];
  const headAdded = new Set(headAddedEntries.map((e) => e.step));
  const none = { states: {}, files: {}, tests: {} };
  const byBaseline = new Map();
  const asBaseline = judge({
    newest: { ...none, states: Object.fromEntries([...failing].map((k) => [k, 'failed'])) },
    named: none,
    baseline,
    money,
    issues,
    headMoney,
    headBaseline: headMoney ? (headBaseline ?? baseline) : null,
  });
  for (const r of asBaseline.red) if (baseline != null || r.money || r.mismatch || moneyAt(r.step)) byBaseline.set(r.step, r);
  for (const step of [...failing].sort(byStep)) {
    const m = byBaseline.get(step);
    const mark = m?.mismatch ? { mismatch: true } : {};
    const mMoney = Boolean(m && (m.money || m.mismatch || moneyAt(step)));
    if (steps.has(step) && !(headAdded.has(step) && !m))
      no(step, `proven on main, failing in this run${mMoney ? `; ${m.why}` : ''}`, moneyAt(step) || mMoney, mark);
    else if (m) no(step, m.why, mMoney, mark);
  }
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
    moneyByHead: asBaseline.moneyByHead,
    retired,
    offBeta: hiddenRed,
  };
}

function gitYes(args, exec = execFileSync) {
  try {
    exec('git', args, { stdio: 'ignore' });
    return true;
  } catch (e) {
    if (e?.status === 1) return false;
    throw new Error(`git ${args[0]} failed (${e?.status ?? e?.code ?? e?.message}), so the set-aside list can't be read`);
  }
}
export function isAncestor(sha, exec) {
  if (!/^[0-9a-f]{40}$/i.test(String(sha))) throw new Error(`not a commit: ${sha}`);
  return gitYes(['merge-base', '--is-ancestor', String(sha), 'HEAD'], exec);
}
export function writesSetAside(sha, exec) {
  if (!/^[0-9a-f]{40}$/i.test(String(sha))) throw new Error(`not a commit: ${sha}`);
  return gitYes(['grep', '-q', '-F', '-e', '--set-aside-out', String(sha), '--', `.github/workflows/${JOURNEYS_FILE}`], exec);
}
export function assertFullHistory(exec = execFileSync) {
  const out = String(exec('git', ['rev-parse', '--is-shallow-repository'], { encoding: 'utf8' })).trim();
  if (out !== 'false') throw new Error(`this checkout is shallow (${out || 'unknown'}): the verdict job needs fetch-depth: 0`);
}

export const PRIOR_LOOKBACK = 5;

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

export const runIsOnMain = ({ target, fetch, ref, priorFile = false }) => !target && Boolean(fetch) && !priorFile && ref === MAIN_REF;

export const excusedSetAside = ({ setAside, onMain, incomplete }) => (onMain && !incomplete ? setAside : {});

export function passesSince(reports) {
  const out = {};
  for (const [n, r] of reports)
    for (const [step, s] of [...Object.entries(r.states), ...Object.entries(r.tests ?? {})])
      if ((s === 'passed' || s === 'flaky') && !(out[step] >= n)) out[step] = n;
  return out;
}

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

export const isMainRun = (r, repo) => r?.head_branch === 'main' && r?.head_repository?.full_name === repo && MAIN_EVENTS.has(r?.event);
export function historyRuns(runs, { repo, namedCreated, thisCreated, thisId }) {
  return runs
    .filter((r) => r.id !== thisId && isMainRun(r, repo))
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .filter((r) => r.created_at > namedCreated && r.created_at < thisCreated)
    .sort((a, b) => a.run_number - b.run_number);
}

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

export const HISTORY_FILE = 'pass-history.json';
export const HISTORY_ARTIFACT = 'real-app-journeys-pass-history';
export const STORED_LOOKBACK = 5;
export const HISTORY_VERSION = 1;
export const passedSteps = (report) =>
  Object.entries(report.states)
    .filter(([step, s]) => (s === 'passed' || s === 'flaky') && !report.carried?.has(report.files?.[step]))
    .map(([step]) => step)
    .sort(byStep);
export const passedTests = (report) =>
  Object.entries(report.tests ?? {})
    .filter(([k, s]) => (s === 'passed' || s === 'flaky') && !report.carried?.has(report.testFiles?.[k]))
    .map(([k]) => k)
    .sort(byStep);
export const stepsLeftForNight = (report) =>
  Object.keys(report.files ?? {})
    .filter((step) => report.carried?.has(report.files[step]))
    .sort(byStep);
export const historyEntry = (number, attempt, report) => {
  const leftForNight = stepsLeftForNight(report);
  return { number, attempt, passed: passedSteps(report), tests: passedTests(report), ...(leftForNight.length ? { leftForNight } : {}) };
};
export const attemptOf = (run) => Number(run.run_attempt || 1);
export function storedRuns(file) {
  if (file?.version !== HISTORY_VERSION || !file.runs || typeof file.runs !== 'object') return null;
  for (const e of Object.values(file.runs))
    if (!Number.isInteger(e?.number) || !Number.isInteger(e?.attempt) || !Array.isArray(e?.passed)) return null;
    else if (e.tests !== undefined && !Array.isArray(e.tests)) return null;
  return file.runs;
}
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
export function toDownload(runs, stored) {
  return runs.filter((r) => stored?.runs[String(r.id)]?.attempt !== attemptOf(r));
}
export function historyThrough(runs, { stored, read }) {
  const entries = {};
  const downloaded = [];
  const passesOf = (e) => ({
    states: Object.fromEntries(e.passed.map((step) => [step, 'passed'])),
    tests: Object.fromEntries((e.tests ?? []).map((k) => [k, 'passed'])),
  });
  const got = readHistory(runs, (r) => {
    const e = stored?.runs[String(r.id)];
    if (e && e.attempt === attemptOf(r)) {
      entries[r.id] = e;
      return passesOf(e);
    }
    downloaded.push(r.run_number);
    const report = read(r);
    if (!report) return report;
    entries[r.id] = historyEntry(r.run_number, attemptOf(r), report);
    return report.carried?.size ? passesOf(entries[r.id]) : report;
  });
  return { ...got, entries, read: downloaded };
}

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const ghApi = (path) => JSON.parse(runGh(['api', '-H', 'Accept: application/vnd.github+json', path]));
/**
 * External: Every item of a GitHub list, pages of 100. `most`: the most items GitHub serves for this list. Once that many are read,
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
 * External: GitHub serves at most 1,000 runs for a workflow's runs listed with `branch`, `status` or `created` (REST docs, "List
 * workflow runs for a workflow"). Main's history listing since the named run asks all three: on 4 Dec 2026 it held 2,500
 * runs, pages 1 to 10 came back full and page 11 came back empty with a total_count of 0, in every verdict and every seal
 * step (intafaced#13394). Stopping at 1,000 reads exactly the runs the empty page 11 left it with, one call fewer.
 */
const FILTERED_RUNS_MOST = 1000;
export function missingArtifact(stderr) {
  return /no valid artifacts found to download|no artifact matches any of the names or patterns provided/i.test(String(stderr ?? ''));
}
export function refusedDownload(stderr) {
  return /HTTP 40[13]|HTTP 429|rate limit/i.test(String(stderr ?? ''));
}
export function lastLine(stderr) {
  return (
    String(stderr ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .pop() ?? ''
  );
}
export function ghDownload(args, { run = execFileSync, wait = pause, tries = 3, pauses = [5_000, 15_000], waitFor = ghResetWait } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      countCall();
      return runGh(args, { exec: run, retry: { wait, waitFor }, stdio: ['ignore', 'ignore', 'pipe'] });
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
  const crates = join(root, 'crates');
  if (existsSync(crates))
    for (const name of readdirSync(crates, { withFileTypes: true }))
      if (name.isDirectory() && /^svc-[a-z0-9-]+$/.test(name.name) && existsSync(join(crates, name.name, 'Cargo.toml')))
        manifests.set(`crates/${name.name}`, { name: name.name, rustService: true });
  return manifests;
}

export function journeyFilesAt(root) {
  try {
    return new Set(readdirSync(join(root, 'apps/customer/tests/real-app')).filter((f) => f.endsWith('.pw.mjs')));
  } catch {
    return null;
  }
}

// A launch step always counts. A later journey stops counting while its walk waits in git with its feature
// (project-state decision PR #5314).
export function countedSteps({ steps, orders, walks }) {
  if (!walks?.size) return steps;
  const walked = new Set([...walks].map(journeyOfFile));
  return steps.filter((step) => {
    const id = step.split('#')[0];
    return walked.has(id) || !Number.isInteger(orders[id]) || isLaunch({ id, order: orders[id] });
  });
}

export function moneyGuardAt(root) {
  const journeys = json(join(root, 'docs/roadmap/journeys.json'));
  const slices = json(join(root, 'docs/roadmap/slices.json'));
  return setAsideGuard({ journeys, slices, money: moneyRule({ journeys, slices, manifests: manifestsAt(root) }) });
}

export function rootInputs(root, baselineFile) {
  const journeys = json(join(root, 'docs/roadmap/journeys.json'));
  const slices = json(join(root, 'docs/roadmap/slices.json'));
  const money = moneyRule({ journeys, slices, manifests: manifestsAt(root) });
  return {
    baseline: json(baselineFile ?? join(root, BASELINE_PATH)),
    money,
    guard: setAsideGuard({ journeys, slices, money }),
    owners: Object.fromEntries(journeys.map((j) => [j.id, j.module])),
    orders: Object.fromEntries(journeys.map((j) => [j.id, j.order])),
  };
}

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
    const stored = findStored(runs, readStored);
    const left = toDownload(runs, stored).length;
    if (left > HISTORY_MAX)
      throw new Error(
        `${left} of ${runs.length} finished runs on main since run ${baseline.run.number} are not in a stored pass history, more than ${HISTORY_MAX}: rewrite the baseline from a newer run`,
      );
    const own = branchRuns(runs, { run, repo, compare });
    leftOut = own.left;
    if (own.kept) log(`pass history: every run on main is read, ${own.kept}`);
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
  let current = null;
  if (own) {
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
      const list = json(arg('--prior-set-aside'));
      carry(list.incomplete ? { unreadable: true } : { steps: list.steps ?? [], previous: true }, 'in the given file');
    } else if (fetch && !own) {
      assertFullHistory();
      current ??= ghApi(`/repos/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`);
      thisRun = { number: current.run_number, at: current.created_at };
      const recent = ghApi(`/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&status=completed&per_page=30`).workflow_runs;
      const found = priorSetAside(
        historyRuns(recent, { repo, namedCreated: '', thisCreated: current.created_at, thisId: current.id }),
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
  const onMain = runIsOnMain({ target, fetch, ref: process.env.GITHUB_REF, priorFile: Boolean(arg('--prior-set-aside')) });
  if (arg('--history-out') && onMain && entries) {
    const runs = { ...entries };
    if (newest && process.env.GITHUB_RUN_ID)
      runs[process.env.GITHUB_RUN_ID] = historyEntry(thisRun.number, Number(process.env.GITHUB_RUN_ATTEMPT || 1), newest);
    writeFileSync(arg('--history-out'), `${JSON.stringify({ version: HISTORY_VERSION, run: thisRun.number, runs })}\n`);
  }
  const setAside = newest
    ? setAsideSteps({ prior, priorIsPrevious, states: onMain ? newest.states : {}, money: guard, owners, run: thisRun })
    : {};
  const beta = newest ? notOnBeta(newest.screens, (paths) => betaHidden(paths, { rule: arg('--beta-rule') ?? BETA_RULE })) : { steps: [] };
  const betaPull =
    !onMain &&
    process.env.GITHUB_REF !== MAIN_REF &&
    process.env.GITHUB_EVENT_NAME === 'pull_request' &&
    isBetaPull({ headRef: process.env.GITHUB_HEAD_REF });
  const offBeta = betaPull ? betaLane({ beta, guard, modules: owners, orders }) : NO_LANE;
  const listed = countedSteps({ steps: Object.keys(money), orders, walks: journeyFilesAt(root) });
  const verdict = own
    ? judgeOwn({ newest, proven: provenAt(root), money, baseline, target, listed, offBeta, issues })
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
          listed,
        })
      : { failing: 0, testsFailing: 0, red: [], setAside: [], flaky: [], retired: [], offBeta: [] };
  verdict.red.unshift(...red);
  const asideRows = Object.entries(setAside)
    .sort(([a], [b]) => byStep(a, b))
    .map(([step, { before, ...a }]) => ({ step, file: newest?.files[step] ?? null, state: newest?.states[step] ?? 'missing', ...a }));
  const showBeta = Boolean(arg('--set-aside-out'));
  if (showBeta) {
    const flakyNow = [...(newest?.retried ?? [])];
    const notProven = [...new Set([...asideRows.filter((r) => r.active).map((r) => r.step), ...flakyNow])].sort(byStep);
    const out = {
      days: SET_ASIDE_DAYS,
      run: thisRun,
      ref: process.env.GITHUB_REF ?? null,
      ...(incomplete || !newest ? { incomplete: true } : {}),
      steps: asideRows,
      notProven,
      notOnBeta: beta.steps,
      ...(beta.unread ? { betaUnread: beta.unread } : {}),
      flaky: verdict.flaky.map((step) => ({
        step,
        file: newest?.files[step] ?? null,
        owner: owners[step.split('#')[0]] ? `the ${owners[step.split('#')[0]]} area` : null,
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
      ? `Off main, so judged on this run alone (project-state #4385, #4915): red for a step in \`${PROVEN_PATH}\` that fails, is skipped or is missing here, or any built step that fails and \`${BASELINE_PATH}\` does not excuse. Main's runs are not read; main's full run after the merge judges every step.${target ? ` Targeted run: ${[...target].join(', ')}.` : ''}`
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
            ? 'No proven step and no built step outside the baseline fails here, so this run is green.'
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

if (isEntry(import.meta.url)) main();
