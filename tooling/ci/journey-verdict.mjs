#!/usr/bin/env node
// The verdict on one run of the launch walks.
//   On main (judgeMain): every walk that was planned ran and passed. A money walk that passed only on its retry has not
//   passed. The beta takes no version this turned red (Nino, 22 Dec 2026, project-state#5207).
//   On a pull request (judgeOwn): the run's own report against the proven list and the list of steps not built yet; the
//   merge seal judges with the same function.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { ghResetWait, pause, runGh } from './api-budget.mjs';
import { countCall } from './api-count.mjs';
import { api, artifactJson, listArtifacts } from './shard-download.mjs';
import { isEntry } from '../scripts/is-entry.mjs';
import { isLaunch } from './launch-journeys.mjs';

export const BASELINE_PATH = 'docs/runbooks/journey-baseline.json';
export const JOURNEYS_FILE = 'real-app-journeys.yml';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';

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
const byStep = (a, b) => a.localeCompare(b, 'en', { numeric: true });

const FAILED_ATTEMPT = new Set(['failed', 'timedOut']);
const passedAfterFailing = (t) => {
  const r = (t.results ?? []).map((x) => x.status);
  const firstFail = r.findIndex((x) => FAILED_ATTEMPT.has(x));
  return firstFail !== -1 && r.slice(firstFail + 1).includes('passed');
};
const testPassed = (t) => t.status === 'expected' || (t.status === 'flaky' && passedAfterFailing(t));
function specState(tests) {
  return tests.length && tests.every((t) => t.status === 'skipped')
    ? 'skipped'
    : tests.length && tests.every(testPassed)
      ? tests.some((t) => t.status === 'flaky')
        ? 'flaky'
        : 'passed'
      : 'failed';
}
const firstError = (tests) => {
  const said = tests.flatMap((t) => t.results ?? []).find((r) => r?.error?.message)?.error.message;
  return stripVTControlCharacters(String(said ?? ''))
    .split('\n')[0]
    .slice(0, 300);
};

/** Every test of a Playwright report, one row each. */
export function testsOf(report) {
  const out = [];
  const walk = (suite, file) => {
    const here = suite.file ?? file;
    for (const spec of suite.specs ?? []) {
      const tests = spec.tests ?? [];
      const title = String(spec.title ?? '');
      const at = String(spec.file ?? here ?? '')
        .split('/')
        .pop();
      out.push({ file: at, title, step: stepOf(title), state: specState(tests), why: firstError(tests) });
    }
    for (const child of suite.suites ?? []) walk(child, here);
  };
  for (const suite of report?.suites ?? []) walk(suite, suite.file);
  return out;
}

const RUN_FILE_NAME = /^[A-Za-z0-9._-]+\.pw\.mjs$/;
/** `states`: each step's. `ran`: the files that ran a step, and those without one whose tests all passed. `stepless`: the
 *  tests that carry no step number, one row each. */
export function readReport(report) {
  const states = {};
  const ran = new Set();
  const passed = new Set();
  const failed = new Set();
  const stepless = [];
  for (const row of testsOf(report)) {
    const { file, step, state } = row;
    if (step) {
      const had = states[step];
      states[step] = ['failed', 'flaky', 'passed'].find((s) => had === s || state === s) ?? 'skipped';
      if (file) ran.add(file);
    } else if (RUN_FILE_NAME.test(file)) {
      stepless.push(row);
      (['passed', 'flaky'].includes(state) ? passed : failed).add(file);
    }
  }
  for (const f of passed) if (!failed.has(f)) ran.add(f);
  return { states, ran: [...ran].sort(), stepless };
}

// Every step says itself whether it is about money; one that doesn't say counts as money.
export const moneySteps = (journeys) =>
  Object.fromEntries(journeys.flatMap((j) => (j.steps ?? []).map((st) => [`${j.id}#${st.n}`, st.money !== false])));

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

export const addedAfterStricterTest = (e) => e?.state === 'unbuilt' && (e.strengthenedIn !== undefined || e.strengthenedBy !== undefined);

// Why a failing step is red: the list of steps not built yet doesn't excuse it, by step.
function notExcused({ failing, baseline, money, issues = {}, headMoney = null, headBaseline = null }) {
  const entries = new Map();
  const dupes = new Set();
  for (const e of baseline?.steps ?? []) entries.has(e.step) ? dupes.add(e.step) : entries.set(e.step, e);
  const headEntries = new Map();
  if (headMoney) for (const e of headBaseline?.steps ?? []) if (!headEntries.has(e?.step)) headEntries.set(e?.step, e);
  const red = new Map();
  for (const step of failing) {
    const ruled = money[step] ?? true;
    const e = entries.get(step);
    const byHead = Boolean(e && headMoney && e.money !== ruled && (headMoney[step] ?? true) === e.money);
    const isMoney = byHead ? ruled || e.money : ruled;
    const entryMoney = byHead ? e.money : ruled;
    const he = headEntries.get(step);
    const headRuled = headMoney?.[step] ?? true;
    const headOff = Boolean(he && he.money !== headRuled);
    const no = (why, mark = {}) => red.set(step, { step, why, money: isMoney, ...mark });
    if (!e && addedAfterStricterTest(he)) {
      if (headOff)
        no(`this pull request adds it as unbuilt with money ${he.money}, but the money rule at its head says ${headRuled}`, {
          money: true,
        });
    } else if (!e) no('failing, not in the baseline');
    else if (dupes.has(step)) no('listed more than once in the baseline');
    else if (e.money !== entryMoney)
      no(`the baseline says money ${e.money}, the money rule at this commit says ${ruled}`, { mismatch: true });
    else if (headOff)
      no(`with this pull request, the baseline says money ${he.money}, the money rule at its head says ${headRuled}`, { money: true });
    else if (e.state === 'regression') {
      const why = entryMoney ? 'a money step may be in the baseline only as unbuilt' : issueProblem(e.issue, issues[e.issue]);
      if (why) no(entryMoney ? why : `regression: ${why}`);
    } else if (e.state !== 'unbuilt') no(`state "${e.state}" is not one the baseline allows`);
  }
  return red;
}

const JOURNEY_ID = /^(J-[a-z0-9-]+?-\d+)\b/;
export const nameOf = (r) => `${r.file} › ${r.walk ?? r.title}`;
/**
 * Main's verdict on its own run. `planned`: the walk files the run set out to run. Only a step the baseline lists as not
 * built yet may fail; a walk that isn't about money may need its retry. `before`: what failed in the earlier tries of this
 * same version, so a walk about money can't pass by being run again.
 */
export function judgeMain({ report, planned, money, baseline, before = [] }) {
  const journeysOfMoney = new Set(
    Object.entries(money)
      .filter(([, isMoney]) => isMoney)
      .map(([step]) => step.split('#')[0]),
  );
  const known = new Set(Object.keys(money).map((step) => step.split('#')[0]));
  const isMoney = ({ step, title, file }) => {
    if (step) return money[step] ?? true;
    const journey = JOURNEY_ID.exec(title)?.[1] ?? JOURNEY_ID.exec(file)?.[1];
    return !known.has(journey) || journeysOfMoney.has(journey);
  };
  const unbuilt = new Set((baseline?.steps ?? []).filter((e) => e.state === 'unbuilt').map((e) => e.step));
  const tests = testsOf(report);
  const rows = tests
    .filter((t) => t.state !== 'passed' && !unbuilt.has(t.step))
    .map((t) => ({ walk: t.title, file: t.file, state: t.state, money: isMoney(t), why: t.why }));
  const had = new Map(before.filter((r) => r.money).map((r) => [nameOf(r), r]));
  const again = tests.filter((t) => t.state === 'passed' && had.has(nameOf(t)));
  const broken = [
    ...rows.filter((r) => r.state === 'failed' || (r.state === 'flaky' && r.money)),
    ...again.map((t) => ({ ...had.get(nameOf(t)), state: 'flaky' })),
  ];
  // The rest of a file whose walk failed is skipped with it, and says nothing of its own.
  const files = new Set(broken.map((r) => r.file));
  const ran = new Set(tests.map((t) => t.file));
  return {
    failed: [...broken, ...rows.filter((r) => r.state === 'skipped' && !files.has(r.file))],
    retried: rows.filter((r) => r.state === 'flaky' && !r.money),
    missing: [...planned].filter((f) => !ran.has(f)).sort(),
  };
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
  headMoney = null,
  headBaseline = null,
  issues = {},
}) {
  const red = [];
  const states = newest?.states ?? {};
  const moneyAt = (step) => (money[step] ?? true) || (headMoney ? (headMoney[step] ?? true) : false);
  const no = (step, why, isMoney, mark = {}) =>
    red.push({ step, why, money: isMoney, own: true, kind: states[step] === undefined ? 'missing' : states[step], ...mark });
  if (!proven || proven.problem) {
    red.push({ step: '(input)', why: `the proven list couldn't be read: ${proven?.problem ?? 'none given'}`, money: true, own: true });
    return { failing: 0, red, retired: [] };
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
  const byBaseline = new Map();
  for (const [step, r] of notExcused({
    failing,
    baseline,
    money,
    issues,
    headMoney,
    headBaseline: headMoney ? (headBaseline ?? baseline) : null,
  }))
    if (baseline != null || r.money || r.mismatch || moneyAt(step)) byBaseline.set(step, r);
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
  return { failing: failing.size + missing, red, retired };
}

export const isMainRun = (r, repo) => r?.head_branch === 'main' && r?.head_repository?.full_name === repo && MAIN_EVENTS.has(r?.event);

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const ghApi = (path) => JSON.parse(runGh(['api', '-H', 'Accept: application/vnd.github+json', path]));
/** External: every item of a GitHub list, pages of 100. */
const ghPages = (path) => {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const items = ghApi(`${path}?per_page=100&page=${page}`);
    out.push(...items);
    if (items.length < 100) return out;
  }
  throw new Error(`${path}: more than 20 pages`);
};
export function missingArtifact(stderr) {
  return /no valid artifacts found to download|no artifact matches any of the names or patterns provided/i.test(String(stderr ?? ''));
}
function refusedDownload(stderr) {
  return /HTTP 40[13]|HTTP 429|rate limit/i.test(String(stderr ?? ''));
}
function lastLine(stderr) {
  return (
    String(stderr ?? '')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .pop() ?? ''
  );
}
function ghDownload(args, { run = execFileSync, wait = pause, tries = 3, pauses = [5_000, 15_000], waitFor = ghResetWait } = {}) {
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
export const moneyGuardAt = (root) => moneySteps(json(join(root, 'docs/roadmap/journeys.json')));

export function rootInputs(root, baselineFile) {
  const journeys = json(join(root, 'docs/roadmap/journeys.json'));
  return {
    baseline: json(baselineFile ?? join(root, BASELINE_PATH)),
    money: moneySteps(journeys),
    launch: journeys.filter(isLaunch).map((j) => j.id),
  };
}

/** The launch journeys none of these walk files is for: their walks left the code, and a launch journey always counts. */
export const withoutWalk = (launch, files) => {
  const walked = new Set(files.map(journeyOfFile));
  return launch.filter((id) => !walked.has(id));
};

/** The issues the baseline's broken steps name, each with its comments or the reason it couldn't be read. */
export function regressionIssues(repo, baseline) {
  const issues = {};
  for (const n of new Set((baseline.steps ?? []).filter((e) => e.state === 'regression').map((e) => e.issue))) {
    try {
      issues[n] = { issue: ghApi(`/repos/${repo}/issues/${n}`), comments: ghPages(`/repos/${repo}/issues/${n}/comments`) };
    } catch (e) {
      issues[n] = { problem: e.message.split('\n')[0] };
    }
  }
  return issues;
}

/** What failed in every finished try of this version so far: the earlier attempts of this run, and other runs on its commit. */
function failedBefore(repo, sha) {
  const { workflow_runs: runs } = api(`repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?head_sha=${sha}&per_page=20`);
  return runs
    .filter((r) => r.event !== 'pull_request')
    .flatMap((r) => listArtifacts(repo, r).filter((a) => a.name === JOURNEYS_ARTIFACT && !a.expired))
    .flatMap((a) => artifactJson(repo, a, 'failed.json')?.failed ?? []);
}

const listed = (rows) => (rows.length ? rows : ['None.']);

function mainVerdict({ report, inputs }) {
  const planned = JSON.parse(process.env.SHARDS || '[]').flatMap((shard) => shard.split(' '));
  if (!process.env.JOURNEYS_TARGET) planned.push(...withoutWalk(inputs.launch, planned).map((id) => `${id}: it has no walk left`));
  let before = [];
  let unread = null;
  try {
    if (process.argv.includes('--fetch')) before = failedBefore(process.env.GITHUB_REPOSITORY, process.env.GITHUB_SHA);
  } catch (e) {
    unread = e.message.split('\n')[0];
  }
  const { failed, retried, missing } = judgeMain({ report, planned, before, ...inputs });
  const out = arg('--failed-out');
  if (out) writeFileSync(out, `${JSON.stringify({ failed, missing }, null, 2)}\n`);
  const row = (r) =>
    `- ${r.file} › ${r.walk}${r.money ? ' (money)' : ''}: ${r.state === 'flaky' ? 'passed only when run again; first ' : ''}${r.why || r.state}`;
  const red = !report || planned.length === 0 || failed.length > 0 || missing.length > 0 || unread !== null;
  return {
    red,
    lines: [
      `### ${red ? 'This version broke something, so the beta does not take it' : 'Every launch walk passed'}`,
      '',
      ...(report ? [] : ['This run kept no report.', '']),
      ...(unread
        ? [`What failed in the earlier tries of this version could not be read (${unread}), so this one can't be judged.`, '']
        : []),
      `**Walks that failed: ${failed.length}.** A walk about money that passed only when it was run again counts as failed.`,
      '',
      ...listed(failed.map(row)),
      '',
      `**Walk files that did not run: ${missing.length}.**`,
      '',
      ...listed(missing.map((f) => `- ${f}`)),
      '',
      `**Walks that needed their retry, none about money: ${retried.length}.**`,
      '',
      ...listed(retried.map(row)),
    ],
  };
}

function pullVerdict({ report, inputs }) {
  const { baseline, money } = inputs;
  const named = (process.env.JOURNEYS_TARGET ?? '').split(/[\s,]+/).filter(Boolean);
  const target = named.length ? new Set(named.map((f) => f.split('/').pop())) : null;
  const newest = report && readReport(report);
  const issues = process.argv.includes('--fetch') ? regressionIssues(process.env.GITHUB_REPOSITORY, baseline) : {};
  const verdict = judgeOwn({ newest, proven: provenAt(process.cwd()), money, baseline, target, listed: Object.keys(money), issues });
  if (!report) verdict.red.unshift({ step: '(input)', why: 'this run kept no merged journey report', money: true });
  const stepless = testsOf(report).filter((t) => !t.step && !['passed', 'flaky'].includes(t.state));
  return {
    red: verdict.red.length > 0,
    lines: [
      "### Verdict on this run's own report, against the proven list",
      '',
      `Red for a step in \`${PROVEN_PATH}\` that fails, is skipped or is missing here, or any built step that fails and \`${BASELINE_PATH}\` does not excuse. Main runs every launch walk after the merge.${target ? ` Targeted run: ${[...target].join(', ')}.` : ''}`,
      '',
      `Failing steps, and proven steps missing: ${verdict.failing}; red: **${verdict.red.length}**.`,
      '',
      ...listed(verdict.red.map((r) => `- ${r.step}${r.money ? ' (money)' : ''}: ${r.why}`)),
      '',
      `### Retired: proven, no longer on the journey list, missing now: ${verdict.retired.length}`,
      '',
      ...listed(verdict.retired.map((step) => `- ${step}`)),
      '',
      `### Tests with no step title that failed or were skipped: ${stepless.length}`,
      '',
      "They don't turn this verdict red. On main they do, and the beta then waits for the fix.",
      '',
      ...listed(stepless.map((t) => `- ${t.file} › ${t.title}: ${t.state}: ${t.why}`)),
    ],
  };
}

function main() {
  const file = arg('--report');
  const report = file && existsSync(file) ? json(file) : null;
  const inputs = rootInputs(process.cwd(), arg('--baseline'));
  const { red, lines } = (process.env.GITHUB_EVENT_NAME === 'pull_request' ? pullVerdict : mainVerdict)({ report, inputs });
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exit(red ? 1 : 0);
}

if (isEntry(import.meta.url)) main();
