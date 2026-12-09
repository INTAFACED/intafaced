// Tests of the journeys verdict (tooling/ci/journey-verdict.mjs): each rule shown both ways, on small reports.
//   node --test tooling/ci/journey-verdict.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_VERSION,
  judge,
  moneyRule,
  readReport,
  notOnBeta,
  betaScreensOf,
  betaHidden,
  manifestsAt,
  setAsideGuard,
  setAsideSteps,
  testKey,
  fetchInputs,
  HISTORY_FILE,
  HISTORY_ARTIFACT,
  JOURNEYS_ARTIFACT,
  stepLessLines,
} from './journey-verdict.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const spec = (title, status, file = 'J-a-01.pw.mjs') => ({ title, file, tests: [{ status }] });
const report = (...specs) => ({ suites: [{ file: 'J-a-01.pw.mjs', specs }] });
const ok = (t, f) => spec(t, 'expected', f);
const bad = (t, f) => spec(t, 'unexpected', f);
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

// ---- A stand-in `gh` on PATH: fetchInputs and main() run as written, and every gh call they make is answered from a
// scenario and logged, so a test reads which API path and which artifact each read asked for, and what it made of it. ----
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
/** A folder with the stand-in gh (and, `shallow`, a git that calls this checkout shallow and is real git otherwise). */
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
/** `fn()` with the stand-in's env set in this process (execFileSync reads PATH from it), restored after. */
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
/** Main's run number `n` of the journeys workflow: id 5000 + n, a minute apart from 10 Nov. */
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
/** The scenario fetchInputs reads: the named run, main's runs since it, a compare, and the downloads given. */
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
/** fetchInputs under the stand-in, with its log lines kept. */
function readUnder(gh, thisRun) {
  const lines = [];
  const got = underGh(gh, () => fetchInputs({ repo: REPO, baseline: vBaseline, thisRun, log: (l) => lines.push(l) }));
  return { ...got, lines, calls: gh.calls() };
}

// A run off main is held only to main's runs on commits its head contains (branchRuns). Built from intafaced #8284 at
// 49bd7d4 (job 132308157438, 14 Nov 2026): its only reds were J-agents-09 #1 to #6, "called unbuilt, but passed on main
// in run 4914", and run 4914 was on 0748fc0 (#8282's merge), after the branch was cut. GitHub's compare of
// 49bd7d4...0748fc0 listed 75a6698 (run 4911) and 0748fc0 (run 4914) as the commits the head lacks.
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
const history = [mainRun(4910, 'a'), mainRun(4911, 'b'), mainRun(4914, 'c')];

// ---- A retired step (#10592: the owner retired J-bank-05 #4 and #5, OWNER 291; its verdict, run 45304484379, read them as
// "passed in run 1719, missing now"). The journey list at the judged commit decides: a step it no longer lists may be
// missing, named as retired; a step it still lists stays red when missing, money or not. ----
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

/** main() with --fetch under the stand-in gh, on main's runs at this checkout's HEAD (so isAncestor holds). */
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

// #13394 (4 Dec 2026): main's history listing since the named run held 2,500 runs; GitHub served pages 1 to 10 full and
// page 11 empty, so every verdict and every seal step paid one call for nothing. The stand-in serves the list as GitHub
// does, the newest 1,000 and no more: the read stops at page 10 and holds exactly the runs it held reading page 11.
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
    // The history is every run GitHub serves, as an 11-page read held: the named run and the newest 1,000, all from the
    // stored history, none downloaded.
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
  // Under 1,000, a short page still ends the read, as before: 950 runs are 10 pages, the last one short.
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
  // The set-aside list still reads this run's number and start from it (the stored history's own entry is this run).
  assert.equal(v.written.run, v.current.run_number);
});

// The set-aside (OWNER 225, 227): a step that failed, then passed on its retry, on main, is set aside by the machine for
// SET_ASIDE_DAYS, never a money step.
const at = (day) => `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`;

// The OG's round 2 (the fresh Opus review's blocker): money fails closed, on the repo's own journeys.json and slices.json.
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

// ── CI review on #7363, 7a3b0af: the set-aside only on main, and a fresh list only when main never had one ──

const k = (t) => testKey('J-a-01.pw.mjs', t);

// #10704: a step whose test showed a screen the hosted beta hides is not proven from the run.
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
  // The beta serves the workbench at /charts/:symbol, which J-charts-desk-01 and J-charts-desk-07 open.
  assert.ok(shown.rooms.includes('/charts/:symbol'));
  // The owner's decision lets out /charts and /charts/:symbol, and only those: every other frozen room stays held.
  assert.ok(!held.rooms.includes('/charts'), '/charts is still held off the proof count');
  assert.ok(!held.rooms.includes('/charts/:symbol'), '/charts/:symbol is still held off the proof count');
  assert.equal(held.rooms.length, 41);
  assert.match(held.why, /project-state#4121/);
});

test('a journey file test with no step title that fails is named failed in the verdict, with its error (#14160)', () => {
  // Run 47640052394 (e01cee8) failed J-wallet-01-custodial.pw.mjs's one test and its verdict named nothing.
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
