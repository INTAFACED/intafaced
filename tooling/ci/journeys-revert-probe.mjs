#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[0-9a-f]{40}$/;
const FILE = /^J-[a-z0-9-]+\.pw\.mjs$/;
const STEP = /^J-[a-z0-9-]+-\d+#\d+$/;
const STEP_TITLE = /^(J-[a-z0-9-]+-\d+)\s+#(\d+)\b/;

export const leavesOut = (workflowText) => /\bnode tooling\/scripts\/journey-leave-out\.mjs\b/.test(String(workflowText ?? ''));

function leaveOutFor(sha) {
  const file = process.env.JOURNEY_LEAVE_OUT_FILE;
  if (!file || !existsSync(file) || !readFileSync(file, 'utf8').trim()) return '';
  const r = spawnSync('git', ['show', `${sha}:.github/workflows/real-app-journeys.yml`], { encoding: 'utf8' });
  const on = r.status === 0 && leavesOut(r.stdout);
  const n = readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim()).length;
  console.log(
    `probe ${sha.slice(0, 10)}: ${on ? `leaves out the red run's ${n} tests, as its own push run would` : 'runs every test: its journeys run had no leave-out'}`,
  );
  return on ? file : '';
}

export function firstBad(commits, isBad) {
  let lo = -1;
  let hi = commits.length - 1;
  const probed = new Map();
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    const bad = isBad(commits[mid]);
    probed.set(commits[mid], bad);
    if (bad) hi = mid;
    else lo = mid;
  }
  return { culprit: commits[hi], probed };
}

export function stepsFail(report, steps) {
  const want = new Set(steps);
  let failed = false;
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (m && want.has(`${m[1]}#${Number(m[2])}`) && (spec.tests ?? []).some((t) => t.status === 'unexpected')) failed = true;
    }
    for (const c of suite.suites ?? []) walk(c);
  };
  for (const s of report?.suites ?? []) walk(s);
  return failed;
}

export function stepsRan(report, steps) {
  const want = new Set(steps);
  let ran = false;
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (m && want.has(`${m[1]}#${Number(m[2])}`) && (spec.tests ?? []).some((t) => t.status !== 'skipped')) ran = true;
    }
    for (const c of suite.suites ?? []) walk(c);
  };
  for (const s of report?.suites ?? []) walk(s);
  return ran;
}

export function stepsPresent(report, steps) {
  const seen = new Set();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const m = STEP_TITLE.exec(spec.title ?? '');
      if (m) seen.add(`${m[1]}#${Number(m[2])}`);
    }
    for (const c of suite.suites ?? []) walk(c);
  };
  for (const s of report?.suites ?? []) walk(s);
  return steps.filter((s) => seen.has(s));
}

export const failingStepsOf = (report, steps) => stepsPresent(report, steps).filter((s) => stepsFail(report, [s]));

export function filesLoaded(report) {
  if (report?.errors?.length) return false;
  let any = false;
  const walk = (suite) => {
    if ((suite.specs ?? []).length) any = true;
    for (const c of suite.suites ?? []) walk(c);
  };
  for (const s of report?.suites ?? []) walk(s);
  return any;
}

export function probeVerdict(report, steps) {
  if (!report) return 'error';
  const present = stepsPresent(report, steps);
  if (!present.length) return filesLoaded(report) ? 'good' : 'error';
  if (!stepsRan(report, present)) return 'error';
  return stepsFail(report, present) ? 'bad' : 'good';
}

export function mergeReports(parts) {
  if (!parts.length || parts.some((r) => !r)) return null;
  if (parts.length === 1) return parts[0];
  if (parts.some((r) => (r.errors ?? []).length || !filesLoaded(r))) return null;
  return { suites: parts.flatMap((r) => r.suites ?? []), errors: [] };
}

export const validCandidates = (commits) => commits.length > 0 && commits.every((c) => SHA.test(c));

export const MAX_LEGS = 16;
export const SEARCH = 'search';

export const planPoints = (commits) => (commits.length <= MAX_LEGS ? [...commits] : [SEARCH]);

export function decideCulprit(commits, results) {
  const at = (i) => results.get(commits[i]);
  const last = commits.length - 1;
  if (!at(last) || at(last).error) return { culprit: null, why: `\`${commits[last].slice(0, 10)}\` was not probed` };
  if (!at(last).bad) return { culprit: null, why: `\`${commits[last].slice(0, 10)}\` passes: nothing reproduces` };
  let i = last;
  while (i > 0 && at(i - 1) && !at(i - 1).error && at(i - 1).bad) i--;
  if (i > 0 && (!at(i - 1) || at(i - 1).error))
    return { culprit: null, why: `\`${commits[i - 1].slice(0, 10)}\` was not probed, so the first failing commit is not known` };
  return { culprit: commits[i], why: null };
}

const writeOutput = (line) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
const writeSummary = (text) => {
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
};
const candidatesOf = (env) =>
  String(env.CANDIDATES ?? '')
    .split(/\s+/)
    .filter(Boolean);

function plan() {
  const commits = candidatesOf(process.env);
  if (!validCandidates(commits)) throw new Error('CANDIDATES: one or more full shas');
  const points = planPoints(commits);
  console.log(`${commits.length} candidate(s): ${points[0] === SEARCH ? 'one binary search' : `${points.length} probes at once`}`);
  writeOutput(`points=${JSON.stringify(points)}`);
}

function decide() {
  const commits = candidatesOf(process.env);
  if (!validCandidates(commits)) throw new Error('CANDIDATES: one or more full shas');
  const dir = process.env.RESULTS_DIR;
  if (!dir) throw new Error('RESULTS_DIR is required');
  const found = existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((f) => String(f).endsWith('.json')) : [];
  const rows = found.map((f) => JSON.parse(readFileSync(join(dir, String(f)), 'utf8')));
  const search = rows.find((r) => r.point === SEARCH);
  let culprit = null;
  let lines;
  if (search) {
    culprit = search.culprit || null;
    if (culprit && !commits.includes(culprit)) throw new Error('The search named a commit outside the candidates');
    lines = [search.error ? `The search stopped: ${search.error}` : `The binary search ran on one runner (${commits.length} candidates).`];
  } else {
    const results = new Map(rows.map((r) => [r.point, r.error ? { error: r.error } : { bad: r.bad === true }]));
    const d = decideCulprit(commits, results);
    culprit = d.culprit;
    lines = commits.map((c) => {
      const r = results.get(c);
      return `- \`${c.slice(0, 10)}\`: ${!r ? 'no result' : r.error ? `could not run (${r.error})` : r.bad ? 'fails' : 'passes'}`;
    });
    if (d.why) lines.push(`No culprit: ${d.why}.`);
  }
  writeSummary(['### Journeys revert: probe', '', ...lines, culprit ? `Culprit: \`${culprit.slice(0, 10)}\`` : '', ''].join('\n'));
  writeOutput(`culprit=${culprit ?? ''}`);
}

function merge(out, files) {
  if (!out) throw new Error('merge: an output file and the parts');
  const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
  const report = mergeReports(files.map(read));
  rmSync(out, { force: true });
  if (report) writeFileSync(out, JSON.stringify(report));
  else console.log(`probe: no verdict: a custody group wrote no report or broke (${files.join(', ')})`);
}

function main(mode = null) {
  const { CANDIDATES, FILES, STEPS, PROBE_SH, JOURNEY_REPORT } = process.env;
  const commits = candidatesOf({ CANDIDATES });
  const files = String(FILES ?? '')
    .split(/\s+/)
    .filter(Boolean);
  const steps = String(STEPS ?? '')
    .split(/[\s,]+/)
    .filter(Boolean);
  if (!validCandidates(commits)) throw new Error('CANDIDATES: one or more full shas');
  if (!files.length || !files.every((f) => FILE.test(f))) throw new Error('FILES: journey file names');
  if (!steps.length || !steps.every((s) => STEP.test(s))) throw new Error('STEPS: journey steps');
  if (!PROBE_SH || !JOURNEY_REPORT) throw new Error('PROBE_SH and JOURNEY_REPORT are required');
  let lastReport = null;
  const isBad = (sha) => {
    lastReport = null;
    rmSync(JOURNEY_REPORT, { force: true });
    const there = files.filter(
      (f) => spawnSync('git', ['cat-file', '-e', `${sha}:apps/customer/tests/real-app/${f}`], { stdio: 'ignore' }).status === 0,
    );
    if (!there.length) {
      console.log(`probe ${sha.slice(0, 10)}: passes (${files.join(', ')} not there yet, so the steps don't exist)`);
      return false;
    }
    console.log(`::group::probe ${sha.slice(0, 10)}`);
    const env = { ...process.env, JOURNEY_FILES: there.join(' '), JOURNEY_LEAVE_OUT_FILE: leaveOutFor(sha) };
    const r = spawnSync('bash', [PROBE_SH, sha], { stdio: 'inherit', env });
    console.log('::endgroup::');
    if (r.status !== 0) throw new Error(`the stack did not start on ${sha.slice(0, 10)} (exit ${r.status}), so the search stops`);
    const report = existsSync(JOURNEY_REPORT) ? JSON.parse(readFileSync(JOURNEY_REPORT, 'utf8')) : null;
    lastReport = report;
    const verdict = probeVerdict(report, steps);
    if (verdict === 'error') throw new Error(`the failing steps did not run on ${sha.slice(0, 10)}, so the search stops`);
    const bad = verdict === 'bad';
    const absent = steps.filter((x) => !stepsPresent(report, steps).includes(x));
    console.log(`probe ${sha.slice(0, 10)}: ${bad ? 'fails' : 'passes'}${absent.length ? ` (${absent.join(', ')} not there yet)` : ''}`);
    return bad;
  };
  if (process.env.CONFIRM === 'true') {
    if (commits.length !== 1) throw new Error("CONFIRM: exactly one commit, main's head");
    const back = !isBad(commits[0]);
    const failing = back ? [] : failingStepsOf(lastReport, steps);
    const passing = steps.filter((s) => !failing.includes(s));
    const text = `### Journeys revert: confirm\n\n${
      back ? `${steps.join(', ')} pass` : `${failing.join(', ')} still fail${passing.length ? `; ${passing.join(', ')} pass` : ''}`
    } on \`${commits[0].slice(0, 10)}\`, run alone.\n`;
    process.stdout.write(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `back=${back}\nfailing=${failing.join(',')}\n`);
    return;
  }
  if (mode === 'leg') {
    const point = process.env.POINT;
    const out = process.env.RESULT_FILE;
    if (!out) throw new Error('RESULT_FILE is required');
    mkdirSync(dirname(out), { recursive: true });
    const save = (row) => writeFileSync(out, JSON.stringify({ point, ...row }));
    if (point !== SEARCH && !commits.includes(point)) throw new Error('POINT: one of the candidates, or search');
    try {
      if (point === SEARCH) {
        const { culprit, probed } = firstBad(commits, isBad);
        const confirmed = probed.has(culprit) ? probed.get(culprit) : isBad(culprit);
        save({ culprit: confirmed ? culprit : '' });
      } else save({ bad: isBad(point) });
    } catch (e) {
      save({ error: e.message });
      throw e;
    }
    return;
  }
  const { culprit, probed } = firstBad(commits, isBad);
  const confirmed = probed.has(culprit) ? probed.get(culprit) : isBad(culprit);
  const lines = [...probed].map(([s, b]) => `- \`${s.slice(0, 10)}\`: ${b ? 'fails' : 'passes'}`);
  const text = [
    '### Journeys revert: probe',
    '',
    ...lines,
    confirmed
      ? `Culprit: \`${culprit.slice(0, 10)}\``
      : `\`${culprit.slice(0, 10)}\` passes too: nothing reproduces, so nothing is reverted.`,
    '',
  ].join('\n');
  process.stdout.write(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `culprit=${confirmed ? culprit : ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const mode = process.argv[2];
    if (mode === 'plan') plan();
    else if (mode === 'decide') decide();
    else if (mode === 'merge') merge(process.argv[3], process.argv.slice(4));
    else main(mode === 'leg' ? 'leg' : null);
  } catch (e) {
    console.error(`✖ journeys-revert-probe: ${e.message}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'culprit=\n');
    process.exit(1);
  }
}
