import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  testOfKey,
  readHistory,
  HISTORY_VERSION,
  judge,
  moneyCodeDirs,
  moneyRule,
  passesSince,
  strongerPassesOnly,
  readReport,
  notOnBeta,
  betaScreensOf,
  betaHidden,
  manifestsAt,
  missingArtifact,
  setAsideGuard,
  setAsideSteps,
  branchRuns,
  testKey,
  fetchInputs,
  HISTORY_FILE,
  HISTORY_ARTIFACT,
  JOURNEYS_ARTIFACT,
  judgeOwn,
  readProven,
  provenAt,
  journeyOfFile,
  PROVEN_PATH,
  stepLessLines,
} from './journey-verdict.mjs';
import { provenFile } from './proven-steps.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const spec = (title, status, file = 'J-a-01.pw.mjs') => ({ title, file, tests: [{ status }] });
const report = (...specs) => ({ suites: [{ file: 'J-a-01.pw.mjs', specs }] });
const ok = (t, f) => spec(t, 'expected', f);
const bad = (t, f) => spec(t, 'unexpected', f);
const skip = (t, f) => spec(t, 'skipped', f);
const flaky = (t, f) => ({
  title: t,
  file: f ?? 'J-a-01.pw.mjs',
  tests: [{ status: 'flaky', results: [{ status: 'failed' }, { status: 'passed' }] }],
});
const parkedIssue = {
  issue: { number: 9, state: 'open', title: 'Journey broken on main: J-a-02' },
  comments: [
    { author_association: 'MEMBER', created_at: '2026-11-01T00:00:00Z', body: 'Regression state: parked — needs the stack. Lane B1.' },
  ],
};
const baseline = {
  run: { number: 100, id: 1 },
  steps: [
    { step: 'J-a-01#2', state: 'unbuilt', money: false },
    { step: 'J-a-02#1', state: 'regression', money: false, issue: 9 },
  ],
  notBaselined: [{ step: 'J-a-03#1' }],
};
const money = { 'J-a-01#1': false, 'J-a-01#2': false, 'J-a-02#1': false, 'J-a-03#1': false };
const named = readReport(report(ok('J-a-01 #1'), bad('J-a-01 #2'), bad('J-a-02 #1'), bad('J-a-03 #1')));
const run = (newest, extra = {}) => judge({ newest: readReport(newest), named, baseline, money, issues: { 9: parkedIssue }, ...extra });

const FAKE_GH = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const sc = JSON.parse(fs.readFileSync(process.env.FAKE_GH, 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\\n');
const opt = (...names) => { for (const n of names) { const i = args.indexOf(n); if (i >= 0) return args[i + 1]; } };
const fail = (stderr) => { process.stderr.write(stderr + '\\n'); process.exit(1); };
if (args[0] === 'api') {
  const at = args[args.length - 1].replace(/^\\//, '');
  const [where, query = ''] = at.split('?');
  const q = new URLSearchParams(query);
  const hit = sc.api.find((e) => new RegExp(e.path).test(at));
  if (!hit) fail('HTTP 404: Not Found (' + at + ')');
  let out = hit.json;
  if (hit.items) {
    const per = Number(q.get('per_page') || 30);
    const page = Number(q.get('page') || 1);
    // \`most\`: GitHub serves no more of this list than that, its later pages empty (a filtered list of runs: 1,000).
    const items = hit.items.slice(0, hit.most ?? Infinity).slice((page - 1) * per, page * per);
    out = hit.key ? { [hit.key]: items } : items;
  }
  process.stdout.write(JSON.stringify(out));
} else if (args[0] === 'run' && args[1] === 'download') {
  const got = sc.downloads[args[2] + '/' + opt('--name', '-n')];
  if (!got) fail('no valid artifacts found to download');
  if (got.stderr) fail(got.stderr);
  const dir = opt('--dir', '-D');
  for (const [name, body] of Object.entries(got.files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(body));
} else fail('fake gh: no such command ' + args.join(' '));
`;
const REAL_GIT = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
function fakeGh(scenario, { shallow = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'verdict-gh-'));
  const file = join(dir, 'scenario.json');
  writeFileSync(file, JSON.stringify(scenario));
  writeFileSync(join(dir, 'gh'), FAKE_GH);
  chmodSync(join(dir, 'gh'), 0o755);
  if (shallow) {
    writeFileSync(join(dir, 'git'), `#!/bin/sh\ncase "$*" in *--is-shallow-repository*) echo true;; *) exec "${REAL_GIT}" "$@";; esac\n`);
    chmodSync(join(dir, 'git'), 0o755);
  }
  const log = join(dir, 'calls.log');
  writeFileSync(log, '');
  return {
    dir,
    env: { PATH: `${dir}:${process.env.PATH}`, FAKE_GH: file, FAKE_GH_LOG: log },
    calls: () =>
      readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l)),
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}
function underGh(gh, fn) {
  const before = Object.fromEntries(Object.keys(gh.env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, gh.env);
  try {
    return fn();
  } finally {
    for (const [k, v] of Object.entries(before))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
}
const V_NAMED = { id: 1, run_number: 0, created_at: '2026-11-09T00:00:00Z' };
const vRun = (n, over = {}) => ({
  id: 5000 + n,
  run_number: n,
  run_attempt: 1,
  head_sha: n.toString(16).padStart(40, '0'),
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  created_at: new Date(Date.UTC(2026, 10, 10) + n * 60_000).toISOString(),
  head_repository: { full_name: REPO },
  ...over,
});
const vRuns = (count, over) => Array.from({ length: count }, (_, i) => vRun(i + 1, over));
const vScenario = ({ runs, compare = null, downloads = {}, extra = [] }) => ({
  api: [
    { path: `^repos/${REPO}/actions/runs/1$`, json: V_NAMED },
    { path: `^repos/${REPO}/actions/workflows/real-app-journeys\\.yml/runs\\?`, items: [...runs].reverse(), key: 'workflow_runs' },
    ...(compare ? [{ path: `^repos/${REPO}/compare/`, json: compare }] : []),
    ...extra,
  ],
  downloads: { [`1/${JOURNEYS_ARTIFACT}`]: { files: { 'report.json': report(ok('J-a-01 #1')) } }, ...downloads },
});
const storedFile = (from, runs) => ({
  version: HISTORY_VERSION,
  run: from,
  runs: Object.fromEntries(runs.map((r) => [r.id, { number: r.run_number, attempt: 1, passed: ['J-a-01#1'] }])),
});
const vBaseline = { run: { number: 0, id: 1 }, steps: [] };
const vThisMain = () => ({ ...vRun(200), id: 9999, created_at: '2026-11-20T00:00:00Z' });
function readUnder(gh, thisRun) {
  const lines = [];
  const got = underGh(gh, () => fetchInputs({ repo: REPO, baseline: vBaseline, thisRun, log: (l) => lines.push(l) }));
  return { ...got, lines, calls: gh.calls() };
}

test('a strengthenedBy entry counts only passes from runs that contain that commit (project-state#4562: a stricter TEST venue)', () => {
  const C = 'f'.repeat(40);
  const entry = (extra = {}) => ({ step: 'J-a-01#2', state: 'unbuilt', money: true, strengthenedBy: C, ...extra });
  const base = { steps: [entry()] };
  const passedSince = { 'J-a-01#2': 101, 'J-a-01#1': 101 };
  const shas = { 101: 'a'.repeat(40) };
  const lacks = () => false;
  assert.deepEqual(strongerPassesOnly(passedSince, base, shas, lacks), { 'J-a-01#1': 101 });
  assert.deepEqual(
    strongerPassesOnly(passedSince, base, shas, () => true),
    passedSince,
  );
  assert.deepEqual(
    strongerPassesOnly(passedSince, base, shas, () => undefined),
    passedSince,
  );
  assert.deepEqual(strongerPassesOnly(passedSince, { steps: [entry({ strengthenedBy: undefined })] }, shas, lacks), passedSince);
  assert.deepEqual(strongerPassesOnly(passedSince, { steps: [entry({ state: 'regression' })] }, shas, lacks), passedSince);
  assert.deepEqual(strongerPassesOnly(passedSince, base, {}, lacks), passedSince);
  assert.match(run(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { passedSince }).red[0].why, /called unbuilt, but passed on main in run 101/);
  assert.deepEqual(
    run(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { passedSince: strongerPassesOnly(passedSince, base, shas, lacks) }).red,
    [],
  );
});

const sha = (c) => c.repeat(40);
const REPO = 'INTAFACED/intafaced';
const mainRun = (n, c) => ({
  id: 43000 + n,
  run_number: n,
  head_sha: sha(c),
  head_branch: 'main',
  event: 'push',
  head_repository: { full_name: REPO },
});
const prRun = (c) => ({
  id: 1,
  run_number: 4917,
  head_sha: sha(c),
  head_branch: 'cut-1',
  event: 'pull_request',
  head_repository: { full_name: REPO },
});
const history = [mainRun(4910, 'a'), mainRun(4911, 'b'), mainRun(4914, 'c')];
const lacks = (...cs) => {
  const calls = [];
  const compare = (head, base) => {
    calls.push([head, base]);
    return { total_commits: cs.length, commits: cs.map((c) => ({ sha: sha(c) })) };
  };
  return { compare, calls };
};
const historyReports = {
  4910: readReport(report(bad('J-a-01 #2'))),
  4911: readReport(report(bad('J-a-01 #2'))),
  4914: readReport(report(ok('J-a-01 #2'))),
};
const verdictOn = (runs) =>
  run(report(ok('J-a-01 #1'), bad('J-a-01 #2')), {
    passedSince: passesSince(runs.map((r) => [r.run_number, historyReports[r.run_number]])),
  });

test("green: a branch cut before a step was built on main is not held to main's later pass (#8284 at 49bd7d4)", () => {
  const { compare, calls } = lacks('b', 'c');
  const own = branchRuns(history, { run: prRun('d'), repo: REPO, compare });
  assert.deepEqual(calls, [[sha('d'), sha('c')]], "one compare, against the newest history run's commit");
  assert.deepEqual(own.left, [4911, 4914]);
  assert.deepEqual(
    own.runs.map((r) => r.run_number),
    [4910],
  );
  assert.equal(own.kept, null);
  assert.deepEqual(verdictOn(own.runs).red, []);
  assert.match(verdictOn(history).red[0].why, /called unbuilt, but passed on main in run 4914/);
});

test("a money-flag mismatch main's rule made is passed only when the head's own rule agrees with the baseline, and only the stricter way (#9601)", () => {
  const failingNow = readReport(report(ok('J-a-01 #1'), bad('J-a-02 #1')));
  const mainSays = { ...money, 'J-a-02#1': true };
  const at = (extra) => judge({ newest: failingNow, named, baseline, money: mainSays, issues: { 9: parkedIssue }, ...extra });
  const alone = at({});
  assert.deepEqual(
    alone.red.map((r) => [r.step, r.why, r.money, r.mismatch]),
    [['J-a-02#1', 'the baseline says money false, the money rule at this commit says true', true, true]],
  );
  const fixed = at({ headMoney: { ...money, 'J-a-02#1': false } });
  assert.deepEqual(fixed.red, []);
  assert.deepEqual(fixed.moneyByHead, ['J-a-02#1']);
  for (const headMoney of [{ ...money, 'J-a-02#1': true }, {}]) {
    const v = at({ headMoney });
    assert.match(v.red[0]?.why ?? '', /money false, the money rule at this commit says true/);
    assert.deepEqual(v.moneyByHead, []);
  }
  const closed = { ...parkedIssue, issue: { ...parkedIssue.issue, state: 'closed' } };
  const still = at({ headMoney: { ...money, 'J-a-02#1': false }, issues: { 9: closed } });
  assert.deepEqual(
    still.red.map((r) => [r.step, r.money]),
    [['J-a-02#1', true]],
  );
  assert.match(still.red[0].why, /is closed/);
  const unbuilt = { ...baseline, steps: [{ step: 'J-a-02#1', state: 'unbuilt', money: true }] };
  const back = judge({ newest: failingNow, named, baseline: unbuilt, money, headMoney: { ...money, 'J-a-02#1': true } });
  assert.deepEqual(back.red, []);
  const same = judge({ newest: failingNow, named, baseline, money, headMoney: { ...money, 'J-a-02#1': true }, issues: { 9: parkedIssue } });
  assert.deepEqual(same.red, [], "a head whose rule disagrees with the baseline where main's agrees is not read by it");
});

test("a change whose own money rule makes a baselined step money is red as money, though main's rule agrees (#9539)", () => {
  const failingNow = readReport(report(ok('J-a-01 #1'), bad('J-a-02 #1')));
  const headSays = { ...money, 'J-a-02#1': true };
  const at = (extra) => judge({ newest: failingNow, named, baseline, money, issues: { 9: parkedIssue }, headMoney: headSays, ...extra });
  assert.deepEqual(
    at({ headBaseline: baseline }).red.map((r) => [r.step, r.why, r.money]),
    [['J-a-02#1', 'with this pull request, the baseline says money false, the money rule at its head says true', true]],
  );
  const movedEntry = { ...baseline, steps: [{ step: 'J-a-02#1', state: 'unbuilt', money: true }] };
  assert.deepEqual(at({ headBaseline: movedEntry }).red, []);
  const setAside = { 'J-a-02#1': { active: true, before: 'passed' } };
  const aside = at({ headBaseline: baseline, setAside, issues: {} });
  assert.deepEqual(aside.setAside, []);
  assert.match(aside.red[0]?.why ?? '', /the money rule at its head says true/);
});

test('a targeted run judges only the files it ran', () => {
  const named2 = readReport(report(ok('J-a-01 #1'), ok('J-b-01 #1', 'J-b-01.pw.mjs')));
  const newest = readReport(report(ok('J-a-01 #1')));
  assert.deepEqual(judge({ newest, named: named2, baseline, money, target: new Set(['J-a-01.pw.mjs']) }).red, []);
  assert.match(judge({ newest, named: named2, baseline, money: { ...money, 'J-b-01#1': false }, target: null }).red[0].why, /missing now/);
  const broken = readReport(report(bad('J-a-01 #1')));
  assert.equal(judge({ newest: broken, named: named2, baseline, money, target: new Set(['J-a-01.pw.mjs']) }).red.length, 1);
});

const bankSteps = (...ns) => [{ id: 'J-bank-05', module: 'bank', steps: ns.map((n) => ({ n, slices: ['BK-xfer-03'] })) }];
const bankSlices = [{ id: 'BK-xfer-03', touches: ['svc-bank'] }];
const bankManifests = new Map([
  ['services/svc-bank', { name: '@intafaced/svc-bank', dependencies: { '@intafaced/ledger-client': 'workspace:*' } }],
]);
const bankMoney = (...ns) => moneyRule({ journeys: bankSteps(...ns), slices: bankSlices, manifests: bankManifests });
const bankFile = 'J-bank-05.pw.mjs';
const bankReport = (...ns) => ({ suites: [{ file: bankFile, specs: ns.map((n) => ok(`J-bank-05 #${n}`, bankFile)) }] });
const named1719 = readReport(bankReport(1, 2, 3, 4, 5));
const head10592 = readReport(bankReport(1, 2, 3));
const baseline1719 = { run: { number: 1719, id: 42357098806 }, steps: [], notBaselined: [] };

test('replay #10592: J-bank-05 #4 and #5, retired from the journey list with their tests, are named as retired, not red', () => {
  const money3 = bankMoney(1, 2, 3);
  assert.deepEqual(Object.keys(money3), ['J-bank-05#1', 'J-bank-05#2', 'J-bank-05#3']);
  const v = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: money3 });
  assert.deepEqual(v.red, [], 'not red: the steps left the list');
  assert.deepEqual(v.retired, ['J-bank-05#4', 'J-bank-05#5'], 'named as retired, not dropped');
  assert.equal(v.failing, 0);
});

test('a step still on the journey list stays red when missing: a money step, and a non-money one', () => {
  const money5 = bankMoney(1, 2, 3, 4, 5);
  assert.equal(money5['J-bank-05#4'], true, 'J-bank-05 is money by the rule (svc-bank depends on the ledger client)');
  const v = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: money5 });
  assert.deepEqual(
    v.red.map((r) => [r.step, r.money, r.why]),
    [
      ['J-bank-05#4', true, 'passed in run 1719, missing now'],
      ['J-bank-05#5', true, 'passed in run 1719, missing now'],
    ],
  );
  assert.deepEqual(v.retired, []);
  const plain = Object.fromEntries(Object.keys(money5).map((k) => [k, false]));
  const w = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: plain });
  assert.deepEqual(
    w.red.map((r) => [r.step, r.money]),
    [
      ['J-bank-05#4', false],
      ['J-bank-05#5', false],
    ],
  );
  assert.deepEqual(w.retired, []);
  const x = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: bankMoney(1, 2, 3, 4) });
  assert.deepEqual(
    x.red.map((r) => r.step),
    ['J-bank-05#4'],
  );
  assert.deepEqual(x.retired, ['J-bank-05#5']);
});

test('a retired step whose test still runs and is skipped or fails stays red: only absence is the retirement', () => {
  const money3 = bankMoney(1, 2, 3);
  const skipped = readReport({
    suites: [{ file: bankFile, specs: [...bankReport(1, 2, 3).suites[0].specs, skip('J-bank-05 #4', bankFile)] }],
  });
  const v = judge({ newest: skipped, named: named1719, baseline: baseline1719, money: money3 });
  assert.deepEqual(
    v.red.map((r) => [r.step, r.money, r.why]),
    [['J-bank-05#4', true, 'passed in run 1719, skipped now']],
  );
  assert.deepEqual(v.retired, ['J-bank-05#5']);
  const failed = readReport({
    suites: [{ file: bankFile, specs: [...bankReport(1, 2, 3).suites[0].specs, bad('J-bank-05 #5', bankFile)] }],
  });
  const w = judge({ newest: failed, named: named1719, baseline: baseline1719, money: money3 });
  assert.deepEqual(
    w.red.map((r) => [r.step, r.money, r.why]),
    [['J-bank-05#5', true, 'failing, not in the baseline']],
  );
});

test('a renamed or deleted journey file: judged by step, so a step still listed is red; a journey retired whole leaves with every step', () => {
  const gone = readReport(report(ok('J-a-01 #1')));
  const named2 = readReport({ suites: [{ file: bankFile, specs: bankReport(1, 2).suites[0].specs }, ...report(ok('J-a-01 #1')).suites] });
  const listed = { ...money, ...bankMoney(1, 2) };
  assert.deepEqual(
    judge({ newest: gone, named: named2, baseline: baseline1719, money: listed }).red.map((r) => r.step),
    ['J-bank-05#1', 'J-bank-05#2'],
  );
  const renamed = readReport({
    suites: [
      { file: 'J-bank-05-abroad.pw.mjs', specs: bankReport(1, 2).suites[0].specs.map((s) => ({ ...s, file: 'J-bank-05-abroad.pw.mjs' })) },
      ...report(ok('J-a-01 #1')).suites,
    ],
  });
  assert.deepEqual(judge({ newest: renamed, named: named2, baseline: baseline1719, money: listed }).red, []);
  const v = judge({ newest: gone, named: named2, baseline: baseline1719, money });
  assert.deepEqual(v.red, []);
  assert.deepEqual(v.retired, ['J-bank-05#1', 'J-bank-05#2']);
});

test("the head's own list decides when the head's rule is given (the merge seal on the retiring pull request); main's alone otherwise", () => {
  const onMain = bankMoney(1, 2, 3, 4, 5);
  const v = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: onMain, headMoney: bankMoney(1, 2, 3) });
  assert.deepEqual(v.red, []);
  assert.deepEqual(v.retired, ['J-bank-05#4', 'J-bank-05#5']);
  const w = judge({ newest: head10592, named: named1719, baseline: baseline1719, money: bankMoney(1, 2, 3), headMoney: onMain });
  assert.deepEqual(
    w.red.map((r) => r.step),
    ['J-bank-05#4', 'J-bank-05#5'],
  );
});

test("replay #10592 through the verdict's own run: green and naming the retired steps; red with them still on the list", () => {
  const verdict = fileURLToPath(new URL('./journey-verdict.mjs', import.meta.url));
  const at = (ns) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-retired-'));
    try {
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      mkdirSync(join(dir, 'services/svc-bank'), { recursive: true });
      mkdirSync(join(dir, 'history'));
      writeFileSync(join(dir, 'docs/roadmap/journeys.json'), JSON.stringify(bankSteps(...ns)));
      writeFileSync(join(dir, 'docs/roadmap/slices.json'), JSON.stringify(bankSlices));
      writeFileSync(join(dir, 'services/svc-bank/package.json'), JSON.stringify(bankManifests.get('services/svc-bank')));
      const f = (name, body) => (writeFileSync(join(dir, name), JSON.stringify(body)), join(dir, name));
      const env = { ...process.env, GITHUB_STEP_SUMMARY: '' };
      delete env.JOURNEYS_TARGET;
      const args = [
        verdict,
        '--report',
        f('report.json', bankReport(1, 2, 3)),
        '--named-report',
        f('named.json', bankReport(1, 2, 3, 4, 5)),
      ];
      args.push('--history-dir', join(dir, 'history'), '--baseline', f('baseline.json', baseline1719));
      return spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const retired = at([1, 2, 3]);
  assert.equal(retired.status, 0, retired.stdout + retired.stderr);
  assert.match(retired.stdout, /outside the list or against its rules: \*\*0\*\*/);
  assert.match(retired.stdout, /### Retired: passed in run 1719, no longer on the journey list, missing now: 2/);
  assert.match(retired.stdout, /^- J-bank-05#4: retired, missing now$/m);
  assert.match(retired.stdout, /^- J-bank-05#5: retired, missing now$/m);
  const listed = at([1, 2, 3, 4, 5]);
  assert.equal(listed.status, 1, listed.stdout + listed.stderr);
  assert.match(listed.stdout, /^- J-bank-05#4 \(money\): passed in run 1719, missing now$/m);
  assert.match(listed.stdout, /^- J-bank-05#5 \(money\): passed in run 1719, missing now$/m);
  assert.match(listed.stdout, /missing now: 0/);
});

test('a file whose tests each prove part of a step is listed as ran only when every one of them passed', () => {
  const part = (t, status) => spec(t, status, 'J-p-15.pw.mjs');
  const clean = readReport(report(part('J-p-15, part of #1: one half', 'expected'), part('J-p-15, part of #1: the other', 'expected')));
  assert.deepEqual(clean.ran, ['J-p-15.pw.mjs']);
  assert.deepEqual(clean.states, {}, 'a part of a step is no step state');
  const oneFailed = readReport(
    report(part('J-p-15, part of #1: one half', 'expected'), part('J-p-15, part of #1: the other', 'unexpected')),
  );
  assert.deepEqual(oneFailed.ran, [], 'a failing part keeps the file off the list, so the seal fails closed');
  const allSkipped = readReport(report(part('J-p-15 step 12 (part 1)', 'skipped')));
  assert.deepEqual(allSkipped.ran, [], 'a skipped part did not run');
  const mixed = readReport(report(spec('J-p-15 #2 whole', 'unexpected', 'J-p-15.pw.mjs'), part('J-p-15, part of #1', 'unexpected')));
  assert.deepEqual(mixed.ran, ['J-p-15.pw.mjs']);
  assert.equal(mixed.states['J-p-15#2'], 'failed');
  assert.deepEqual(readReport(report(spec('every room at each width', 'expected', 'look-sweep.mjs'))).ran, []);
  const sweep = (t, status) => spec(t, status, 'rooms-fit.pw.mjs');
  const swept = readReport(report(sweep('rooms fit: /home fits', 'expected'), sweep('rooms fit: /pay fits', 'expected')));
  assert.deepEqual(swept.ran, ['rooms-fit.pw.mjs']);
  assert.deepEqual([swept.states, swept.tests], [{}, {}]);
  assert.deepEqual(readReport(report(sweep('rooms fit: /home fits', 'expected'), sweep('rooms fit: /pay fits', 'unexpected'))).ran, []);
  assert.deepEqual(readReport(report(sweep('rooms fit: /home fits', 'skipped'))).ran, []);
});

test('the money rule: a Rust service crate is money, so a service stays money when its TypeScript is deleted', () => {
  const slices = [
    { id: 'S1', touches: ['svc-academy', 'customer: more'] },
    { id: 'S2', touches: ['svc-docs'] },
  ];
  const journeys = [
    {
      id: 'J-a-01',
      steps: [
        { n: 1, slices: ['S1'] },
        { n: 2, slices: ['S2'] },
      ],
    },
  ];
  const ts = new Map([['services/svc-academy', { dependencies: { '@intafaced/ledger-client': '*' } }]]);
  assert.deepEqual(moneyRule({ journeys, slices, manifests: ts }), { 'J-a-01#1': true, 'J-a-01#2': false });
  const rust = new Map([['crates/svc-academy', { name: 'svc-academy', rustService: true }]]);
  assert.deepEqual(moneyRule({ journeys, slices, manifests: rust }), { 'J-a-01#1': true, 'J-a-01#2': false });
  assert.deepEqual(moneyRule({ journeys, slices, manifests: new Map() }), { 'J-a-01#1': false, 'J-a-01#2': false });
  const read = manifestsAt(fileURLToPath(new URL('../..', import.meta.url)));
  for (const svc of ['svc-academy', 'svc-tax']) assert.equal(read.get(`crates/${svc}`)?.rustService, true, svc);
  assert.equal(
    [...moneyCodeDirs(read)].some((d) => d.startsWith('crates/')),
    false,
  );
});

test('the pass history skips a finished main run that kept no report, and still fails on one it cannot read', () => {
  const hr = (n) => ({ id: 43127556000 + n, run_number: n });
  const report = (states) => ({ states });
  const reports = { 4083: report({ 'J-a-01#1': 'passed' }), 4085: report({ 'J-a-02#1': 'flaky' }) };
  const got = readHistory([hr(4083), hr(4084), hr(4085)], (r) => reports[r.run_number] ?? null);
  assert.deepEqual(got.skipped, [4084]);
  assert.deepEqual(passesSince(got.reports), { 'J-a-01#1': 4083, 'J-a-02#1': 4085 });
  const only = readHistory([hr(4084)], () => null);
  assert.deepEqual(passesSince(only.reports), {});
  assert.throws(
    () =>
      readHistory([hr(4083), hr(4084)], (r) => {
        if (r.run_number === 4084)
          throw new Error('Command failed: gh run download: error fetching artifacts: HTTP 403: API rate limit exceeded for installation.');
        return reports[r.run_number];
      }),
    /run 4084's report couldn't be read \(Command failed: gh run download: error fetching artifacts: HTTP 403: API rate limit exceeded/,
  );
});

function verdictMain({ ref = 'refs/heads/main', history = {}, shallow = false } = {}) {
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const runs = vRuns(3, { head_sha: head });
  const current = { ...vThisMain(), head_sha: head };
  const kept = { 'report.json': report(ok('J-a-01 #1')), 'set-aside.json': { ref: 'refs/heads/main', steps: [] } };
  const gh = fakeGh(
    vScenario({
      runs,
      downloads: Object.fromEntries(runs.map((r) => [`${r.id}/${JOURNEYS_ARTIFACT}`, history[r.run_number] ?? { files: kept }])),
      extra: [{ path: `^repos/${REPO}/actions/runs/${current.id}$`, json: current }],
    }),
    { shallow },
  );
  try {
    const f = (name, body) => (writeFileSync(join(gh.dir, name), JSON.stringify(body)), join(gh.dir, name));
    const out = join(gh.dir, 'pass-history-out.json');
    const env = {
      ...process.env,
      ...gh.env,
      GITHUB_REPOSITORY: REPO,
      GITHUB_RUN_ID: String(current.id),
      GITHUB_RUN_ATTEMPT: '1',
      GITHUB_STEP_SUMMARY: '',
    };
    delete env.JOURNEYS_TARGET;
    env.GITHUB_REF = ref;
    const args = ['tooling/ci/journey-verdict.mjs', '--fetch', '--report', f('report.json', report(ok('J-a-01 #1')))];
    args.push('--baseline', f('baseline.json', vBaseline), '--history-out', out);
    const r = spawnSync(process.execPath, args, { cwd: ROOT, env, encoding: 'utf8' });
    return { ...r, runs, current, calls: gh.calls(), written: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : null };
  } finally {
    gh.done();
  }
}

test("#13394: fetchInputs reads main history to GitHub's 1,000 runs and no page past them, the same runs as before", () => {
  const runs = vRuns(1200);
  const served = runs.slice(-1000);
  const newest = runs.at(-1);
  const scenario = vScenario({
    runs,
    downloads: { [`${newest.id}/${HISTORY_ARTIFACT}`]: { files: { [HISTORY_FILE]: storedFile(newest.run_number, served) } } },
  });
  scenario.api[1].most = 1000;
  const gh = fakeGh(scenario);
  try {
    const got = readUnder(gh, vThisMain());
    assert.deepEqual(got.problems, []);
    const listed = got.calls.filter((a) => a[0] === 'api' && /\/actions\/workflows\//.test(a.at(-1))).map((a) => a.at(-1));
    assert.equal(listed.length, 10, listed.join('\n'));
    assert.match(listed.at(-1), /per_page=100&page=10$/);
    assert.deepEqual(
      Object.keys(got.shas)
        .map(Number)
        .sort((a, b) => a - b),
      [0, ...served.map((r) => r.run_number)],
    );
    assert.deepEqual(Object.keys(got.entries).sort(), served.map((r) => String(r.id)).sort());
    assert.equal(got.passedSince['J-a-01#1'], newest.run_number);
    assert.match(got.lines.join('\n'), /1000 finished run\(s\) on main after run 0, from run 1200's stored history; downloaded 0/);
  } finally {
    gh.done();
  }
  const few = vRuns(950);
  const gh2 = fakeGh(
    vScenario({
      runs: few,
      downloads: { [`${few.at(-1).id}/${HISTORY_ARTIFACT}`]: { files: { [HISTORY_FILE]: storedFile(950, few) } } },
    }),
  );
  try {
    const got = readUnder(gh2, vThisMain());
    assert.deepEqual(got.problems, []);
    assert.equal(got.calls.filter((a) => a[0] === 'api' && /\/actions\/workflows\//.test(a.at(-1))).length, 10);
    assert.equal(Object.keys(got.entries).length, 950);
  } finally {
    gh2.done();
  }
});

test('#13349: the verdict on main reads its own run once, for the pass history and the set-aside list both', () => {
  const v = verdictMain();
  assert.equal(v.status, 0, v.stdout + v.stderr);
  const own = v.calls.filter((a) => a[0] === 'api' && a.some((x) => String(x).endsWith(`/actions/runs/${v.current.id}`)));
  assert.equal(own.length, 1);
  assert.equal(v.written.run, v.current.run_number);
});

const at = (day) => `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`;
const moneyToo = { ...money, 'J-a-05#1': true };
const owners = { 'J-a-01': 'alpha' };
const aside = (states, day, prior = []) =>
  setAsideSteps({ prior, states, money: moneyToo, owners, run: { number: 100 + day, at: at(day) } });

test('the set-aside guard: money by the rule, a wallet, bank or pay journey, J-ops-console-27, no slices, or a slice that touches nothing', () => {
  const journeys = [
    { id: 'J-wallet-01', steps: [{ n: 1, slices: ['UI'] }] },
    { id: 'J-pay-01', steps: [{ n: 1, slices: ['UI'] }] },
    { id: 'J-bank-02', steps: [{ n: 1, slices: ['UI'] }] },
    { id: 'J-ops-console-27', steps: [{ n: 1, slices: ['UI'] }] },
    {
      id: 'J-a-07',
      steps: [
        { n: 1, slices: [] },
        { n: 2, slices: ['EMPTY'] },
        { n: 3, slices: ['UI'] },
        { n: 4, slices: ['UI', 'EMPTY'] },
        { n: 5, slices: ['UI'] },
      ],
    },
  ];
  const slices = [
    { id: 'UI', touches: ['customer: charts'] },
    { id: 'EMPTY', touches: [] },
  ];
  const rule = Object.fromEntries(journeys.flatMap((j) => j.steps.map((st) => [`${j.id}#${st.n}`, false])));
  rule['J-a-07#5'] = true;
  assert.deepEqual(setAsideGuard({ journeys, slices, money: rule }), {
    'J-wallet-01#1': true,
    'J-pay-01#1': true,
    'J-bank-02#1': true,
    'J-ops-console-27#1': true,
    'J-a-07#1': true,
    'J-a-07#2': true,
    'J-a-07#3': false,
    'J-a-07#4': true,
    'J-a-07#5': true,
  });
});

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const repoJson = (f) => JSON.parse(readFileSync(`${ROOT}${f}`, 'utf8'));
const realJourneys = repoJson('docs/roadmap/journeys.json');
const realSlices = repoJson('docs/roadmap/slices.json');
const realMoney = moneyRule({ journeys: realJourneys, slices: realSlices, manifests: manifestsAt(ROOT) });
const realGuard = setAsideGuard({ journeys: realJourneys, slices: realSlices, money: realMoney });

test("the reviewer's case: J-wallet-01 #1 and J-pay-01 #1, non-money by the slice rule, are never set aside; a pass on the retry is a pass, an outright failure red", () => {
  for (const step of ['J-wallet-01#1', 'J-pay-01#1']) {
    assert.equal(realMoney[step], false, `${step}: the slice rule alone calls it non-money (the hole)`);
    assert.equal(realGuard[step], true, `${step}: the set-aside guard calls it money`);
  }
  const states = { 'J-wallet-01#1': 'flaky', 'J-pay-01#1': 'flaky' };
  assert.deepEqual(setAsideSteps({ states, money: realGuard, run: { number: 103, at: at(3) } }), {});
  const judged = (newest) =>
    judge({
      newest,
      named: readReport(report()),
      baseline: { run: { number: 100 }, steps: [] },
      money: realMoney,
      guard: realGuard,
      setAside: {},
      onMain: true,
    });
  const v = judged(readReport(report(flaky('J-wallet-01 #1'), flaky('J-pay-01 #1'))));
  assert.deepEqual([v.red, v.flaky], [[], ['J-pay-01#1', 'J-wallet-01#1']]);
  const broke = judged(readReport(report(bad('J-wallet-01 #1'), bad('J-pay-01 #1'))));
  assert.deepEqual(broke.red.map((r) => r.step).sort(), ['J-pay-01#1', 'J-wallet-01#1']);
});
test("money by the proof count's definition: every wallet, bank and pay step and J-ops-console-27 is guarded, whatever its slices", () => {
  const named = Object.keys(realGuard).filter((k) => /^J-(wallet|bank|pay)-\d+#/.test(k) || k.startsWith('J-ops-console-27#'));
  assert.ok(named.length > 100, `found ${named.length}`);
  assert.deepEqual(
    named.filter((k) => !realGuard[k]),
    [],
  );
  const one = (id) =>
    setAsideGuard({
      journeys: [{ id, steps: [{ n: 1, slices: ['UI'] }] }],
      slices: [{ id: 'UI', touches: ['customer: charts'] }],
      money: { [`${id}#1`]: false },
    })[`${id}#1`];
  assert.deepEqual(['J-wallet-09', 'J-bank-03', 'J-pay-04', 'J-ops-console-27', 'J-charts-01'].map(one), [true, true, true, true, false]);
});

test('a set-aside list that cannot be downloaded is unreadable (red), not "no list" (CI review on #7363, c9fcdb2)', () => {
  assert.equal(missingArtifact(Buffer.from('no valid artifacts found to download\n')), true);
  assert.equal(missingArtifact('no artifact matches any of the names or patterns provided'), true);
  assert.equal(missingArtifact(Buffer.from('HTTP 403: API rate limit exceeded for user ID 1\n')), false);
  assert.equal(missingArtifact('HTTP 502: Bad Gateway'), false);
  assert.equal(missingArtifact(''), false);
  assert.equal(missingArtifact(undefined), false);
});

test('the pass history counts a pass only on the retry: an unbuilt step that passed that way is red when it fails (CI review on #7363, 1fbf031)', () => {
  const passedSince = passesSince([[101, readReport(report(flaky('J-a-01 #2')))]]);
  assert.equal(passedSince['J-a-01#2'], 101, 'a pass on the retry means the step was built');
  const v = run(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { passedSince });
  assert.match(v.red.map((r) => r.why).join('\n'), /called unbuilt, but passed on main in run 101/);
  assert.deepEqual(run(report(ok('J-a-01 #1'), bad('J-a-01 #2'))).red, [], 'without that pass, the unbuilt entry holds (the control)');
});

const KEEP = 'J-a-01, part of #1: our own ledger holds the margin';
const UNBUILT = 'J-a-01 starts: from a notice nobody built';
const k = (t) => testKey('J-a-01.pw.mjs', t);

test('red: a test with no step title keeps its pass on main when its file is renamed within its journey (#11102)', () => {
  const moved = 'J-a-01-custodial.pw.mjs';
  const kMoved = testKey(moved, KEEP);
  assert.equal(testOfKey(kMoved), testOfKey(k(KEEP)), 'the same journey and title, whatever the file');
  assert.notEqual(testOfKey(k(KEEP)), testOfKey(k(UNBUILT)));
  const now = (status) => readReport(report(ok('J-a-01 #1'), spec(KEEP, status, moved)));
  const named2 = readReport(report(ok('J-a-01 #1'), ok(KEEP)));
  for (const status of ['unexpected', 'skipped']) {
    const v = judge({ newest: now(status), named: named2, baseline, money });
    assert.deepEqual(
      v.red.map((r) => [r.step, r.why]),
      [[kMoved, `a test with no step title: passed on main in run 100, ${status === 'skipped' ? 'skipped' : 'failed'} now`]],
    );
  }
  const passedSince = passesSince([[101, readReport(report(ok(KEEP)))]]);
  assert.deepEqual(
    run(report(ok('J-a-01 #1'), spec(KEEP, 'unexpected', moved)), { passedSince }).red.map((r) => r.why),
    ['a test with no step title: passed on main in run 101, failed now'],
  );
  assert.deepEqual(judge({ newest: now('expected'), named: named2, baseline, money }).red, []);
  const other = readReport({ suites: [{ file: 'J-b-02.pw.mjs', specs: [spec('setup: the venue', 'expected', 'J-b-02.pw.mjs')] }] });
  const mine = readReport(report(ok('J-a-01 #1'), spec('setup: the venue', 'unexpected', moved)));
  assert.deepEqual(judge({ newest: mine, named: other, baseline, money }).red, []);
});

const shown = (title, paths, f = bankFile, where = 'test') => {
  const a = paths ? [{ type: 'beta screens', description: JSON.stringify(paths) }] : [];
  return {
    title,
    file: f,
    tests: [where === 'test' ? { status: 'expected', annotations: a } : { status: 'expected', results: [{ annotations: a }] }],
  };
};

test("#10704: each step reads its screens from its tests' annotations, on the test or on a result; none without", () => {
  const r = readReport({
    suites: [
      {
        file: bankFile,
        specs: [
          shown('J-bank-05 #1', ['/money', '/trade/spot/BTC-USDT']),
          shown('J-bank-05 #2', ['/pay'], bankFile, 'result'),
          shown('J-bank-05 #3', null),
        ],
      },
    ],
  });
  assert.deepEqual([...r.screens['J-bank-05#1']], ['/money', '/trade/spot/BTC-USDT']);
  assert.deepEqual([...r.screens['J-bank-05#2']], ['/pay']);
  assert.equal(r.screens['J-bank-05#3'], undefined);
  assert.deepEqual([...betaScreensOf([{ annotations: [{ type: 'beta screens', description: 'not json' }] }])], []);
});

test('#10704: a step that visited a hidden path is not on the beta; one on shown rooms only, or with no page, is', () => {
  const screens = { 'J-a-01#2': new Set(['/home', '/dex/pools']), 'J-a-01#1': new Set(['/home']), 'J-a-01#10': new Set(['/dex/pools']) };
  const asked = [];
  const got = notOnBeta(screens, (paths) => (asked.push(paths), paths.filter((p) => p === '/dex/pools')));
  assert.deepEqual(asked, [['/dex/pools', '/home']], 'one call with every path');
  assert.deepEqual(got, {
    steps: [
      { step: 'J-a-01#2', paths: ['/dex/pools'] },
      { step: 'J-a-01#10', paths: ['/dex/pools'] },
    ],
  });
  assert.deepEqual(
    notOnBeta({}, () => assert.fail('no paths, no call')),
    { steps: [] },
  );
});

test('#10704: a beta rule that throws or gives no list is unread', () => {
  const screens = { 'J-a-01#1': new Set(['/home']) };
  assert.deepEqual(
    notOnBeta(screens, () => {
      throw new Error('Cannot find module dist/t.js\nstack');
    }),
    { steps: [], unread: 'Cannot find module dist/t.js' },
  );
  assert.equal(notOnBeta(screens, () => undefined).unread, 'the rule gave no list');
  assert.match(
    (() => {
      try {
        betaHidden(['/home'], { rule: '/nonexistent/beta-rule.mjs' });
      } catch (e) {
        return e.message;
      }
    })(),
    /Cannot find module/,
  );
});

test("#10704: the verdict's own run lists hidden-screen steps in notOnBeta, apart from notProven; an unread rule says so", () => {
  const verdict = fileURLToPath(new URL('./journey-verdict.mjs', import.meta.url));
  const run = (rule) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-beta-'));
    try {
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      mkdirSync(join(dir, 'services/svc-bank'), { recursive: true });
      mkdirSync(join(dir, 'history'));
      writeFileSync(join(dir, 'docs/roadmap/journeys.json'), JSON.stringify(bankSteps(1, 2, 3)));
      writeFileSync(join(dir, 'docs/roadmap/slices.json'), JSON.stringify(bankSlices));
      writeFileSync(join(dir, 'services/svc-bank/package.json'), JSON.stringify(bankManifests.get('services/svc-bank')));
      writeFileSync(join(dir, 'rule.mjs'), rule);
      const f = (name, body) => (writeFileSync(join(dir, name), JSON.stringify(body)), join(dir, name));
      const env = { ...process.env, GITHUB_STEP_SUMMARY: '' };
      delete env.JOURNEYS_TARGET;
      const report = {
        suites: [
          {
            file: bankFile,
            specs: [shown('J-bank-05 #1', ['/home']), shown('J-bank-05 #2', ['/home', '/hidden/room']), shown('J-bank-05 #3', null)],
          },
        ],
      };
      const args = [verdict, '--report', f('report.json', report), '--named-report', f('named.json', bankReport(1, 2, 3))];
      args.push('--history-dir', join(dir, 'history'), '--baseline', f('baseline.json', baseline1719));
      args.push('--set-aside-out', join(dir, 'set-aside.json'), '--beta-rule', join(dir, 'rule.mjs'));
      const r = spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' });
      return { ...r, out: JSON.parse(readFileSync(join(dir, 'set-aside.json'), 'utf8')) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const hides = run(
    "import { readFileSync } from 'node:fs'; const p = JSON.parse(readFileSync(0, 'utf8')); process.stdout.write(JSON.stringify({ hidden: p.filter((x) => x.startsWith('/hidden')) }));",
  );
  assert.equal(hides.status, 0, hides.stdout + hides.stderr);
  assert.deepEqual(hides.out.notOnBeta, [{ step: 'J-bank-05#2', paths: ['/hidden/room'] }]);
  assert.deepEqual(hides.out.notProven, [], 'apart from notProven, which a reader sends to the flaky issue');
  assert.equal(hides.out.betaUnread, undefined);
  assert.equal(hides.out.incomplete, undefined, 'the set-aside list itself stays complete');
  assert.match(hides.stdout, /### On a screen the hosted beta hides: 1\n\n[^\n]*\n\n- J-bank-05#2: \/hidden\/room$/m);
  const broken = run("throw new Error('no dist');");
  assert.equal(broken.status, 0, 'an unread rule never turns the verdict red');
  assert.deepEqual(broken.out.notProven, []);
  assert.deepEqual(broken.out.notOnBeta, []);
  assert.match(broken.out.betaUnread, /no dist|Command failed/);
  assert.match(broken.stdout, /On a screen the hosted beta hides: unknown/);
  assert.match(broken.stdout, /no step of this run is known to be on the beta/);
});

test("#11213: the proof count counts the beta's charts workbench once a beta check showed it working (project-state decision PR #4122)", () => {
  const held = JSON.parse(readFileSync(new URL('./beta-proof-held.json', import.meta.url), 'utf8'));
  const shown = JSON.parse(readFileSync(new URL('../../apps/customer/src/app/beta-screens.json', import.meta.url), 'utf8'));
  assert.ok(shown.rooms.includes('/charts/:symbol'));
  assert.ok(!held.rooms.includes('/charts'), '/charts is still held off the proof count');
  assert.ok(!held.rooms.includes('/charts/:symbol'), '/charts/:symbol is still held off the proof count');
  assert.equal(held.rooms.length, 41);
  assert.match(held.why, /project-state#4121/);
});

const ownSpec = (title, status, file) => ({ title, file, tests: [{ status }] });
const ownReport = (...specs) => readReport({ suites: [{ specs }] });
const provenOf = (...steps) => ({ steps: new Set(steps), problem: null });

test('judgeOwn: a proven step that fails, is skipped or is missing in the run is red; a step off the list is not', () => {
  const money = { 'J-a-01#1': false, 'J-a-01#2': false, 'J-a-01#3': false, 'J-b-01#1': false };
  const proven = provenOf('J-a-01#1', 'J-a-01#2', 'J-b-01#1');
  const all = (over = {}) =>
    ownReport(
      ownSpec('J-a-01 #1', over['J-a-01#1'] ?? 'expected', 'J-a-01.pw.mjs'),
      ownSpec('J-a-01 #2', over['J-a-01#2'] ?? 'expected', 'J-a-01-part.pw.mjs'),
      ownSpec('J-a-01 #3', over['J-a-01#3'] ?? 'unexpected', 'J-a-01.pw.mjs'),
      ownSpec('J-b-01 #1', over['J-b-01#1'] ?? 'expected', 'J-b-01.pw.mjs'),
    );
  const good = judgeOwn({ newest: all(), proven, money, listed: Object.keys(money) });
  assert.deepEqual(good.red, [], 'a failing step off the proven list holds nothing');
  assert.deepEqual(
    judgeOwn({ newest: all({ 'J-a-01#1': 'unexpected' }), proven, money }).red.map((r) => [r.step, r.why, r.own]),
    [['J-a-01#1', 'proven on main, failing in this run', true]],
  );
  assert.deepEqual(
    judgeOwn({ newest: all({ 'J-b-01#1': 'skipped' }), proven, money }).red.map((r) => [r.step, r.why]),
    [['J-b-01#1', 'proven on main, skipped in this run']],
  );
  const noB = ownReport(ownSpec('J-a-01 #1', 'expected', 'J-a-01.pw.mjs'), ownSpec('J-a-01 #2', 'expected', 'J-a-01-part.pw.mjs'));
  assert.deepEqual(
    judgeOwn({ newest: noB, proven, money, listed: Object.keys(money) }).red.map((r) => [r.step, r.why]),
    [['J-b-01#1', 'proven on main, missing in this run']],
    'a full run must hold every proven step',
  );
  assert.deepEqual(judgeOwn({ newest: noB, proven, money, target: new Set(['J-a-01.pw.mjs', 'J-a-01-part.pw.mjs']) }).red, []);
  const onlyA = ownReport(ownSpec('J-a-01 #1', 'expected', 'J-a-01.pw.mjs'));
  assert.deepEqual(
    judgeOwn({ newest: onlyA, proven, money, target: new Set(['J-a-01.pw.mjs', 'J-a-01-part.pw.mjs']) }).red.map((r) => r.step),
    ['J-a-01#2'],
    "a proven step of a journey the run ran, in a file of it that didn't run, is missing",
  );
  const listed = ['J-a-01#1', 'J-a-01#2', 'J-a-01#3'];
  const retired = judgeOwn({ newest: noB, proven, money, listed });
  assert.deepEqual([retired.red, retired.retired], [[], ['J-b-01#1']]);
  assert.deepEqual(
    judgeOwn({ newest: all({ 'J-b-01#1': 'unexpected' }), proven, money, listed }).red.map((r) => r.step),
    ['J-b-01#1'],
  );
});

test("judgeOwn: main's pass history is not read, so a step main once passed and the list doesn't hold is not this run's red", () => {
  const money = { 'J-a-01#1': false, 'J-a-01#2': false };
  const baseline = { run: { number: 100, id: 1 }, steps: [{ step: 'J-a-01#2', state: 'unbuilt', money: false }] };
  const newest = ownReport(ownSpec('J-a-01 #1', 'expected', 'J-a-01.pw.mjs'), ownSpec('J-a-01 #2', 'unexpected', 'J-a-01.pw.mjs'));
  const named = ownReport(ownSpec('J-a-01 #1', 'expected', 'J-a-01.pw.mjs'), ownSpec('J-a-01 #2', 'unexpected', 'J-a-01.pw.mjs'));
  const old = judge({ newest, named, baseline, money, passedSince: { 'J-a-01#2': 105 } });
  assert.deepEqual(
    old.red.map((r) => r.step),
    ['J-a-01#2'],
    "main's runs keep the old rule",
  );
  assert.deepEqual(judgeOwn({ newest, proven: provenOf('J-a-01#1'), money, baseline }).red, [], 'a pull request is judged on the list');
  assert.deepEqual(
    judgeOwn({ newest, proven: provenOf('J-a-01#1', 'J-a-01#2'), money, baseline }).red.map((r) => r.step),
    ['J-a-01#2'],
    'once proven, its failure is red',
  );
});

test('judgeOwn: money steps keep their rules off the list; an unreadable list, and a test proving part of a proven step, are red', () => {
  const money = { 'J-bank-05#1': true, 'J-bank-05#2': true, 'J-a-01#1': false };
  const fail = (title, file = 'J-bank-05.pw.mjs') => ownSpec(title, 'unexpected', file);
  const none = provenOf('J-a-01#1');
  const t = (...files) => new Set(files.length ? files : ['J-bank-05.pw.mjs']);
  assert.deepEqual(
    judgeOwn({ newest: ownReport(fail('J-bank-05 #1')), proven: none, money, baseline: { steps: [] }, target: t() }).red.map((r) => [
      r.step,
      r.money,
      r.why,
    ]),
    [['J-bank-05#1', true, 'failing, not in the baseline']],
  );
  const unbuilt = { steps: [{ step: 'J-bank-05#1', state: 'unbuilt', money: true }] };
  assert.deepEqual(judgeOwn({ newest: ownReport(fail('J-bank-05 #1')), proven: none, money, baseline: unbuilt, target: t() }).red, []);
  const off = { steps: [{ step: 'J-bank-05#1', state: 'unbuilt', money: false }] };
  const mis = judgeOwn({ newest: ownReport(fail('J-bank-05 #1')), proven: none, money, baseline: off, target: t() }).red;
  assert.deepEqual([mis.map((r) => r.step), mis[0].mismatch, mis[0].money], [['J-bank-05#1'], true, true]);
  const lane = { on: true, has: () => true };
  const v = judgeOwn({ newest: ownReport(fail('J-bank-05 #1')), proven: none, money, baseline: { steps: [] }, offBeta: lane, target: t() });
  assert.deepEqual([v.red.length, v.offBeta.length], [1, 0]);
  const nm = judgeOwn({ newest: ownReport(fail('J-a-01 #1', 'J-a-01.pw.mjs')), proven: none, money, offBeta: lane });
  assert.deepEqual([nm.red.length, nm.offBeta.map((r) => r.step)], [0, ['J-a-01#1']]);
  const blind = judgeOwn({ newest: ownReport(), proven: { steps: new Set(), problem: 'gone' }, money });
  assert.deepEqual(
    blind.red.map((r) => r.step),
    ['(input)'],
  );
  assert.equal(judgeOwn({ newest: ownReport(), proven: null, money }).red.length, 1);
  const a1 = ownReport(fail('J-a-01 #1', 'J-a-01.pw.mjs'));
  const aT = t('J-a-01.pw.mjs');
  assert.deepEqual(judgeOwn({ newest: a1, proven: provenOf('J-z-01#1'), money, baseline: { steps: [] }, target: aT }).red, []);
  assert.deepEqual(
    judgeOwn({
      newest: a1,
      proven: provenOf('J-z-01#1'),
      money,
      baseline: { steps: [] },
      target: aT,
      headMoney: { 'J-a-01#1': true },
    }).red.map((r) => [r.step, r.money]),
    [['J-a-01#1', true]],
  );
  const heldApart = judgeOwn({ newest: a1, proven: none, money, target: aT, offBeta: lane, headMoney: { 'J-a-01#1': true } });
  assert.deepEqual([heldApart.red.map((r) => r.step), heldApart.offBeta], [['J-a-01#1'], []]);
  const flagged = judgeOwn({
    newest: a1,
    proven: provenOf('J-z-01#1'),
    money,
    baseline: { steps: [{ step: 'J-a-01#1', state: 'unbuilt', money: true }] },
    target: aT,
  }).red;
  assert.deepEqual(
    flagged.map((r) => [r.step, r.mismatch]),
    [['J-a-01#1', true]],
  );
  assert.deepEqual(
    judgeOwn({ newest: a1, proven: none, money, target: aT }).red.map((r) => r.kind),
    ['failed'],
  );
  assert.equal(journeyOfFile('J-wallet-04-security-lock.pw.mjs'), 'J-wallet-04');
});

test('readProven and provenFile: the list is whole and well formed, or a problem; the writer writes nothing from a bad count', () => {
  assert.equal(readProven('{"steps":["J-a-01#1","J-b-01#2"],"count":2}').problem, null);
  for (const [text, why] of [
    ['nope', /not JSON/],
    ['{}', /no list/],
    ['{"steps":[]}', /no list/],
    ['{"steps":["J-a-01 #1"]}', /not a step id/],
    ['{"steps":["J-a-01#1","J-a-01#1"]}', /more than once/],
    ['{"steps":["J-a-01#1"],"count":2}', /count 2/],
  ])
    assert.match(readProven(text).problem, why, text);
  const got = provenFile({ proven: 3, provenSteps: ['J-b-01 #2', 'J-a-01#10', 'J-a-01#2'], run: 18645, run_sha: 'a'.repeat(40) });
  assert.equal(got.problem, undefined);
  assert.deepEqual(got.steps, ['J-a-01#2', 'J-a-01#10', 'J-b-01#2']);
  assert.deepEqual(readProven(got.text).steps, new Set(got.steps));
  for (const bad of [
    null,
    { problem: 'no run' },
    { provenSteps: null },
    { proven: 1, provenSteps: [] },
    { proven: 3, provenSteps: ['J-a-01#1'] },
    { proven: 1, provenSteps: ['J-a-01#1'], belowBrowser: 'J-b-01' },
    { proven: 1, provenSteps: ['J-a-01#1'], belowBrowser: ['J-b-01#2'] },
  ])
    assert.ok(provenFile(bad).problem, JSON.stringify(bad));
  const below = provenFile({ proven: 1, provenSteps: ['J-a-01#1'], belowBrowser: ['J-c-10', 'J-c-2', 'J-c-2'] });
  assert.deepEqual(JSON.parse(below.text).belowBrowser, ['J-c-2', 'J-c-10']);
  assert.equal(readProven(below.text).problem, null);
  assert.equal(JSON.parse(got.text).belowBrowser, undefined);
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const here = provenAt(root);
  assert.equal(here.problem, null, `${PROVEN_PATH}: ${here.problem}`);
  assert.ok(here.steps.size > 0);
});

test('planted through the verdict itself: a pull request run red only on a proven step, with no named run and no pass history', () => {
  const verdict = fileURLToPath(new URL('./journey-verdict.mjs', import.meta.url));
  const journeys = [
    {
      id: 'J-a-01',
      module: 'agents',
      order: 2,
      steps: [
        { n: 1, slices: ['AG-01'] },
        { n: 2, slices: ['AG-01'] },
      ],
    },
  ];
  const go = ({ fail = null, list = { steps: ['J-a-01#1'] }, fetch = false } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-own-'));
    try {
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      mkdirSync(join(dir, 'tooling/ci'), { recursive: true });
      writeFileSync(join(dir, 'docs/roadmap/journeys.json'), JSON.stringify(journeys));
      writeFileSync(join(dir, 'docs/roadmap/slices.json'), JSON.stringify([{ id: 'AG-01', touches: ['customer: agents'] }]));
      if (list) writeFileSync(join(dir, PROVEN_PATH), JSON.stringify(list));
      const rep = {
        suites: [
          {
            file: 'J-a-01.pw.mjs',
            specs: ['J-a-01 #1', 'J-a-01 #2'].map((t) =>
              ownSpec(t, t === fail || t === 'J-a-01 #2' ? 'unexpected' : 'expected', 'J-a-01.pw.mjs'),
            ),
          },
        ],
      };
      writeFileSync(join(dir, 'report.json'), JSON.stringify(rep));
      writeFileSync(join(dir, 'baseline.json'), JSON.stringify(baseline1719));
      const env = {
        ...process.env,
        GITHUB_STEP_SUMMARY: '',
        GITHUB_REF: 'refs/pull/1/merge',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_REPOSITORY: 'nobody/nothing',
        GITHUB_RUN_ID: '1',
        GH_TOKEN: 'not-a-token',
      };
      delete env.JOURNEYS_TARGET;
      const how = fetch ? ['--fetch', '--set-aside-out', join(dir, 'set-aside.json')] : ['--own'];
      return spawnSync(
        process.execPath,
        [verdict, ...how, '--report', join(dir, 'report.json'), '--baseline', join(dir, 'baseline.json')],
        {
          cwd: dir,
          env,
          encoding: 'utf8',
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const good = go();
  assert.equal(
    good.status,
    0,
    `known good: only a step off the list fails, and no named run or history is asked for: ${good.stdout}${good.stderr}`,
  );
  assert.match(good.stdout, /Verdict on this run's own report, against the proven list/);
  const broke = go({ fail: 'J-a-01 #1' });
  assert.equal(broke.status, 1, 'planted: the proven step fails');
  assert.match(broke.stdout, /J-a-01#1: proven on main, failing in this run/);
  const ci = go({ fetch: true });
  assert.equal(ci.status, 0, `CI's own form, off main, reads nothing of main's: ${ci.stdout}${ci.stderr}`);
  assert.equal(go({ fetch: true, fail: 'J-a-01 #1' }).status, 1, "CI's own form: the planted break is red");
  const blind = go({ list: null });
  assert.equal(blind.status, 1, 'no list: red');
  assert.match(blind.stdout, /the proven list couldn't be read/);
});

test('a journey file test with no step title that fails is named failed in the verdict, with its error (#14160)', () => {
  const W = 'J-wallet-01-custodial.pw.mjs';
  const t = 'custodial Deposit and Withdraw pickers match the asset registry';
  const r = readReport({
    suites: [
      {
        file: W,
        specs: [
          {
            title: t,
            file: W,
            tests: [
              {
                status: 'unexpected',
                results: [{ status: 'failed', error: { message: '\u001b[2mError: a halted network counted as open\nmore' } }],
              },
            ],
          },
        ],
      },
      { file: 'rooms-fit.pw.mjs', specs: [{ title: 'rooms fit: /home', file: 'rooms-fit.pw.mjs', tests: [{ status: 'expected' }] }] },
    ],
  });
  assert.deepEqual(r.runTests[W][t], { status: 'unexpected', first: 'Error: a halted network counted as open', diff: [] });
  assert.equal(r.runTests['rooms-fit.pw.mjs']['rooms fit: /home'], 'passed');
  assert.deepEqual(r.ran, ['rooms-fit.pw.mjs']);
  const lines = stepLessLines(r.runTests);
  assert.equal(lines[0], '### Tests with no step title that failed or were skipped in this run: 1');
  assert.ok(lines.includes(`- ${W} › ${t}: unexpected: Error: a halted network counted as open`), lines.join('\n'));
  assert.ok(stepLessLines({}).includes('None.'));
});

test('planted, the #14444 replay: a stricter test and its unbuilt entries land in one pull request, judged on its own run', () => {
  const venue = ['J-derivatives-07#6', 'J-derivatives-07#7', 'J-derivatives-27#9', 'J-derivatives-27#10'];
  const money = {
    'J-derivatives-07#6': true,
    'J-derivatives-07#7': true,
    'J-derivatives-27#9': true,
    'J-derivatives-27#10': false,
    'J-a-01#1': true,
  };
  const proven = provenOf(...venue, 'J-a-01#1');
  const entry = (step) => ({
    step,
    file: 'x.pw.mjs',
    state: 'unbuilt',
    money: money[step],
    strengthenedIn: 14444,
    realVenueLacks: [14514],
  });
  const main = { run: { number: 1 }, steps: [] };
  const head = { run: { number: 1 }, steps: venue.map(entry) };
  const run = (over = {}) =>
    ownReport(
      ...venue.map((k) => ownSpec(k.replace('#', ' #'), over[k] ?? 'unexpected', `${k.split('#')[0]}.pw.mjs`)),
      ownSpec('J-a-01 #1', over['J-a-01#1'] ?? 'expected', 'J-a-01.pw.mjs'),
    );
  const own = (newest, headBaseline = head, over = {}) =>
    judgeOwn({ newest, proven, money, baseline: main, headMoney: money, headBaseline, listed: Object.keys(money), ...over }).red.map(
      (r) => [r.step, r.why],
    );
  assert.deepEqual(own(run()), []);
  assert.deepEqual(
    own(run(), null, { headMoney: null }).map(([k]) => k),
    venue,
  );
  const bare = { ...head, steps: head.steps.map((e) => ({ ...e, strengthenedIn: undefined })) };
  assert.deepEqual(
    own(run(), bare).map(([k]) => k),
    venue,
  );
  assert.deepEqual(own(run({ 'J-derivatives-27#9': 'expected' })), [
    [
      'J-derivatives-27#9',
      'this pull request adds it as unbuilt after a stricter test, but it passes on this head: only a step the stricter test fails may be listed',
    ],
  ]);
  assert.deepEqual(
    own(run({ 'J-derivatives-27#9': 'skipped' })).map(([k, why]) => [k, /is skipped on this head/.test(why)]),
    [
      ['J-derivatives-27#9', true],
      ['J-derivatives-27#9', false],
    ],
  );
  const without27 = ownReport(
    ...venue.filter((k) => k !== 'J-derivatives-27#9').map((k) => ownSpec(k.replace('#', ' #'), 'unexpected', `${k.split('#')[0]}.pw.mjs`)),
    ownSpec('J-a-01 #1', 'expected', 'J-a-01.pw.mjs'),
  );
  assert.ok(
    own(without27).some(([k, why]) => k === 'J-derivatives-27#9' && /is missing on this head/.test(why)),
    JSON.stringify(own(without27)),
  );
  assert.deepEqual(
    own(run({ 'J-a-01#1': 'unexpected' })).map(([k]) => k),
    ['J-a-01#1'],
  );
  const wrongFlag = { ...head, steps: head.steps.map((e) => (e.step === 'J-derivatives-07#6' ? { ...e, money: false } : e)) };
  assert.equal(own(run(), wrongFlag)[0][0], 'J-derivatives-07#6');
  const mainRed = judge({
    newest: { states: Object.fromEntries(venue.map((k) => [k, 'failed'])), files: {}, tests: {} },
    named: { states: {}, files: {}, tests: {} },
    baseline: main,
    money,
  }).red.map((r) => r.step);
  assert.deepEqual(mainRed, venue);
});
