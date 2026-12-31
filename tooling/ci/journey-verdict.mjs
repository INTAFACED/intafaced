#!/usr/bin/env node
// The verdict on one run of the launch walks, against the launch list (docs/roadmap/journeys.json).
//   On main (judgeMain): every walk that was planned ran and passed, and every step on the list has one. A money walk that
//   passed only when it was run again has not passed. From the launch the beta takes no version this turned red (the owner, 22 Dec 2026, project-state#5207; phase.mjs).
//   On a pull request (judgeOwn): no walk it ran failed, and every step of the journeys it ran was tried; the merge seal
//   judges with the same function.
// A step that `waits` on someone outside isn't judged: the list says what it waits for.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { ghResetWait, pause, runGh } from './api-budget.mjs';
import { countCall } from './api-count.mjs';
import { api, artifactJson, listArtifacts } from './shard-download.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const JOURNEYS_PATH = 'docs/roadmap/journeys.json';
export const JOURNEYS_FILE = 'real-app-journeys.yml';
export const JOURNEYS_ARTIFACT = 'real-app-journeys';

// The steps a title begins with: `J-a-01 #3`, `J-a-01 #3 and #5`, `J-a-01 #4–6`, `J-a-01 #3 and J-b-02 #9`.
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)(?:\s*[-–]\s*#?(\d+))?(?!\d)(?:\s*(?:,|and)\s*(?=#|J-[a-z0-9-]+-\d+\s+#))?/;
export function stepsOf(title) {
  const out = [];
  let rest = String(title ?? '');
  for (let id = '', m; (m = STEP_TITLE.exec(rest.startsWith('#') ? `${id} ${rest}` : rest));) {
    const used = m[0].length - (rest.startsWith('#') ? id.length + 1 : 0);
    id = m[1];
    for (let n = Number(m[2]); n <= Number(m[3] ?? m[2]); n++) out.push(`${id}#${n}`);
    rest = rest.slice(used);
  }
  return [...new Set(out)];
}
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
      out.push({ file: at, title, steps: stepsOf(title), state: specState(tests), why: firstError(tests) });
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
    const { file, steps, state } = row;
    if (steps.length) {
      for (const step of steps) {
        const had = states[step];
        states[step] = ['failed', 'flaky', 'passed'].find((s) => had === s || state === s) ?? 'skipped';
      }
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

/** The list's steps by their key, each with whether it is about money and what it waits for. */
export const listedSteps = (journeys) =>
  new Map(journeys.flatMap((j) => j.steps.map((st) => [`${j.id}#${st.n}`, { money: st.money !== false, waits: st.waits ?? null }])));

const JOURNEY_ID = /^(J-[a-z0-9-]+?-\d+)\b/;
export const nameOf = (r) => `${r.file} › ${r.walk ?? r.title}`;
/**
 * Main's verdict on its own run. `planned`: the walk files the run set out to run. Only a step that waits on someone outside
 * may fail; a walk that isn't about money may need its retry. `before`: what failed in the earlier tries of this same version,
 * so a walk about money can't pass by being run again.
 */
export function judgeMain({ report, planned, journeys, before = [] }) {
  const steps = listedSteps(journeys);
  const money = moneySteps(journeys);
  const journeysOfMoney = new Set(
    Object.entries(money)
      .filter(([, isMoney]) => isMoney)
      .map(([step]) => step.split('#')[0]),
  );
  const known = new Set(Object.keys(money).map((step) => step.split('#')[0]));
  const isMoney = ({ steps: own, title, file }) => {
    if (own.length) return own.some((step) => money[step] ?? true);
    const journey = JOURNEY_ID.exec(title)?.[1] ?? JOURNEY_ID.exec(file)?.[1];
    return !known.has(journey) || journeysOfMoney.has(journey);
  };
  const tests = testsOf(report);
  const waits = (t) => t.steps.length > 0 && t.steps.every((step) => steps.get(step)?.waits);
  const rows = tests
    .filter((t) => t.state !== 'passed' && !waits(t))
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
  const missing = [...planned].filter((f) => !ran.has(f)).sort();
  const tried = new Set(tests.flatMap((t) => t.steps));
  const lost = new Set(missing.map(journeyOfFile));
  return {
    failed: [...broken, ...rows.filter((r) => r.state === 'skipped' && !files.has(r.file))],
    retried: rows.filter((r) => r.state === 'flaky' && !r.money),
    missing,
    // A step on the list that no walk of this run is titled with. The steps of a file that did not run are not named again.
    untested: [...steps].filter(([step, { waits }]) => !waits && !tried.has(step) && !lost.has(step.split('#')[0])).map(([step]) => step),
  };
}

const JOURNEY_FILE_ID = /^(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
export const journeyOfFile = (f) =>
  JOURNEY_FILE_ID.exec(
    String(f ?? '')
      .split('/')
      .pop(),
  )?.[1] ?? null;

/**
 * A pull request's own run. `journeys`: main's list; `headJourneys`: the list as the pull request leaves it; `target`: the
 * walk files it set out to run. Red: a step that failed, and a step of those journeys that was skipped or never ran.
 */
export function judgeOwn({ newest, journeys, headJourneys = journeys, target }) {
  const main = listedSteps(journeys);
  const head = listedSteps(headJourneys);
  const about = (step) => (main.get(step)?.money ?? true) || (head.get(step)?.money ?? true);
  const ran = new Set([...target].map(journeyOfFile));
  const expected = [...head].filter(([step, { waits }]) => !waits && ran.has(step.split('#')[0])).map(([step]) => step);
  const failed = Object.keys(newest.states).filter((step) => newest.states[step] === 'failed' && !head.get(step)?.waits);
  return [...new Set([...failed, ...expected])]
    .filter((step) => !['passed', 'flaky'].includes(newest.states[step]))
    .sort(byStep)
    .map((step) => {
      const kind = newest.states[step] ?? 'missing';
      return {
        step,
        kind,
        money: about(step),
        why: kind === 'missing' ? 'no walk of this run is titled with it' : `it ${kind === 'failed' ? 'failed' : 'was skipped'}`,
      };
    });
}

export const isMainRun = (r, repo) => r?.head_branch === 'main' && r?.head_repository?.full_name === repo && MAIN_EVENTS.has(r?.event);

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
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
export const journeysAt = (root) => json(join(root, JOURNEYS_PATH));

// The mandatory dispatch verdict exits 1 for any nonempty failed list. A green *second* attempt
// says nothing about the first. Read all its reports, as for any run whose result is uncertain.
function cleanDispatch(run, repo, sha) {
  return (
    run.event === 'workflow_dispatch' &&
    run.status === 'completed' &&
    run.conclusion === 'success' &&
    run.run_attempt === 1 &&
    run.head_sha === sha &&
    run.path === `.github/workflows/${JOURNEYS_FILE}` &&
    run.repository?.full_name === repo &&
    run.head_repository?.full_name === repo
  );
}

/** A money failure must not fall off the first page of this commit's runs (project-state decision PR #5649). */
function historyOf(repo, sha, get, current) {
  const runs = new Map();
  let expected;
  for (let page = 1; ; page++) {
    const { workflow_runs: batch, total_count: count } = get(
      `repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?head_sha=${sha}&per_page=100&page=${page}`,
    );
    // GitHub caps filtered searches at 1,000. New runs can shift an id onto the next page.
    if (!Number.isSafeInteger(count) || count < 1 || count >= 1000 || !Array.isArray(batch))
      throw new Error('cannot establish this commit’s full run history');
    expected ??= count;
    for (const run of batch) {
      if (!Number.isSafeInteger(run.id)) throw new Error('missing workflow run id');
      runs.set(run.id, run);
    }
    if (page * 100 >= count) break;
  }
  if (runs.size < expected || !runs.has(Number(current))) throw new Error('incomplete run history for this commit');
  return [...runs.values()];
}

// GitHub's list can miss runs for a moment: once it said that a commit had none, to a run of that very commit (#19603). So an answer that
// can't be whole is asked for again. One that stays so is never judged.
export function failedBefore(
  repo,
  sha,
  { get = api, read = artifactJson, current = process.env.GITHUB_RUN_ID, wait = pause, tries = 3 } = {},
) {
  let runs;
  for (let n = 1; !runs; n++) {
    try {
      runs = historyOf(repo, sha, get, current);
    } catch (e) {
      if (n >= tries || !/run history/.test(e.message)) throw e;
      wait(n * 5000);
    }
  }
  return runs
    .filter((r) => r.event !== 'pull_request')
    .filter((r) => !cleanDispatch(r, repo, sha))
    .flatMap((r) => listArtifacts(repo, r, get).filter((a) => a.name === JOURNEYS_ARTIFACT && !a.expired))
    .flatMap((a) => read(repo, a, 'failed.json')?.failed ?? []);
}

const listed = (rows) => (rows.length ? rows : ['None.']);

/** The steps that passed, and that the verdict names nowhere as failed: one about money that needed a second try is not here. */
export function passedSteps(report, failed) {
  const { states } = readReport(report);
  const broken = new Set(failed.flatMap((r) => stepsOf(r.walk)));
  return Object.keys(states)
    .filter((step) => ['passed', 'flaky'].includes(states[step]) && !broken.has(step))
    .sort(byStep);
}

// What a whole run of main leaves for the launch checklist on the owner's page.
function passedNow(report, failed) {
  const { GITHUB_RUN_ID: id, GITHUB_RUN_NUMBER: number, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  const passed = passedSteps(report, failed);
  return { version: 1, run: Number(id), runs: { [id]: { number: Number(number), attempt: Number(attempt), passed } } };
}

function mainVerdict({ report, journeys }) {
  const shards = JSON.parse(process.env.SHARDS || '[]');
  const planned = shards.flatMap((shard) => shard.split(' '));
  let before = [];
  let unread = null;
  try {
    if (process.argv.includes('--fetch')) before = failedBefore(process.env.GITHUB_REPOSITORY, process.env.GITHUB_SHA);
  } catch (e) {
    unread = e.message.split('\n')[0];
  }
  // A run by hand of a few walks answers only for their journeys.
  const mine = new Set(planned.map(journeyOfFile));
  const asked = process.env.JOURNEYS_TARGET ? journeys.filter((j) => mine.has(j.id)) : journeys;
  const { failed, retried, missing, untested } = judgeMain({ report, planned, journeys: asked, before });
  const out = arg('--failed-out');
  if (out) writeFileSync(out, `${JSON.stringify({ failed, missing, untested, shards }, null, 2)}\n`);
  const whole = planned.length > 0 && missing.length === 0 && unread === null;
  if (whole && arg('--passed-out')) writeFileSync(arg('--passed-out'), `${JSON.stringify(passedNow(report, failed))}\n`);
  const row = (r) =>
    `- ${r.file} › ${r.walk}${r.money ? ' (money)' : ''}: ${r.state === 'flaky' ? 'passed only when run again; first ' : ''}${r.why || r.state}`;
  const red = !report || planned.length === 0 || failed.length > 0 || missing.length > 0 || untested.length > 0 || unread !== null;
  return {
    red,
    lines: [
      `### ${red ? 'This version broke something' : process.env.JOURNEYS_TARGET ? 'The selected walks passed' : 'Every launch walk passed'}`,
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
      `**Steps on the launch list that no walk is titled with: ${untested.length}.**`,
      '',
      ...listed(untested.map((step) => `- ${step}`)),
      '',
      `**Walks that needed their retry, none about money: ${retried.length}.**`,
      '',
      ...listed(retried.map(row)),
    ],
  };
}

function pullVerdict({ report, journeys }) {
  const target = (process.env.JOURNEYS_TARGET ?? '').split(/[\s,]+/).filter(Boolean);
  const red = report ? judgeOwn({ newest: readReport(report), journeys, target }) : [];
  const stepless = testsOf(report).filter((t) => !t.steps.length && !['passed', 'flaky'].includes(t.state));
  return {
    red: !report || red.length > 0,
    lines: [
      '### Verdict on the journeys this pull request ran',
      '',
      `They are ${target.join(', ')}. Main runs every launch walk after the merge.`,
      '',
      ...(report ? [] : ['This run kept no report.', '']),
      `**Steps that failed, were skipped or never ran: ${red.length}.**`,
      '',
      ...listed(red.map((r) => `- ${r.step}${r.money ? ' (money)' : ''}: ${r.why}`)),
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
  const { red, lines } = (process.env.GITHUB_EVENT_NAME === 'pull_request' ? pullVerdict : mainVerdict)({
    report,
    journeys: journeysAt(process.cwd()),
  });
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  process.exit(red ? 1 : 0);
}

if (isEntry(import.meta.url)) main();
