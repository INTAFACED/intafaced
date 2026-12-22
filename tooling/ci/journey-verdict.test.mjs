import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SET_ASIDE_DAYS,
  issueProblem,
  judge,
  passesSince,
  priorSetAside,
  excusedSetAside,
  runIsOnMain,
  readReport,
  regressionState,
  setAsideSteps,
  testKey,
  downloadReport,
  JOURNEYS_ARTIFACT,
  judgeOwn,
  countedSteps,
  readProven,
  provenAt,
  journeyOfFile,
  PROVEN_PATH,
} from './journey-verdict.mjs';
import { provenFile } from './proven-steps.mjs';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('red: a step outside the list fails (the planted break)', () => {
  const v = run(report(bad('J-a-01 #1'), bad('J-a-01 #2'), bad('J-a-02 #1'), ok('J-a-03 #1')));
  assert.deepEqual(
    v.red.map((r) => [r.step, r.why]),
    [['J-a-01#1', 'failing, not in the baseline']],
  );
});

test('red: a step that passed in the named run is skipped or missing now', () => {
  assert.match(run(report(skip('J-a-01 #1'), bad('J-a-01 #2'))).red[0].why, /passed in run 100, skipped now/);
  assert.match(run(report(bad('J-a-01 #2'))).red[0].why, /passed in run 100, missing now/);
});

test('red: an unbuilt step that passed on main after the named run fails now', () => {
  const passedSince = passesSince([
    [101, readReport(report(ok('J-a-01 #2')))],
    [102, readReport(report(bad('J-a-01 #2')))],
  ]);
  assert.deepEqual(passedSince, { 'J-a-01#2': 101 });
  const v = run(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { passedSince });
  assert.match(v.red[0].why, /called unbuilt, but passed on main in run 101/);
});

const REPO = 'INTAFACED/intafaced';

const bankMoney = (...ns) => Object.fromEntries(ns.map((n) => [`J-bank-05#${n}`, true]));
const bankFile = 'J-bank-05.pw.mjs';
const bankReport = (...ns) => ({ suites: [{ file: bankFile, specs: ns.map((n) => ok(`J-bank-05 #${n}`, bankFile)) }] });
const named1719 = readReport(bankReport(1, 2, 3, 4, 5));
const head10592 = readReport(bankReport(1, 2, 3));
const baseline1719 = { run: { number: 1719, id: 42357098806 }, steps: [], notBaselined: [] };

test('a step still on the journey list stays red when missing: a money step, and a non-money one', () => {
  const money5 = bankMoney(1, 2, 3, 4, 5);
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

test('a failing duplicate title never hides behind a passing one', () => {
  assert.equal(readReport(report(ok('J-a-01 #1 first'), bad('J-a-01 #1 second'))).states['J-a-01#1'], 'failed');
});

test('regression state: the newest member line wins, and code blocks are skipped', () => {
  const c = (body, at, who = 'MEMBER') => ({ body, created_at: at, author_association: who });
  assert.equal(
    regressionState([
      c('Regression state: parked — x', '2026-11-01T00:00:00Z'),
      c('Regression state: fixed #1, run 5', '2026-11-02T00:00:00Z'),
    ]).kind,
    'fixed',
  );
  assert.equal(regressionState([c('```\nRegression state: parked — x\n```', '2026-11-01T00:00:00Z')]), null);
  assert.equal(issueProblem(undefined, null), 'names no issue');
});

const at = (day) => `2026-11-${String(day).padStart(2, '0')}T00:00:00.000Z`;
const moneyToo = { ...money, 'J-a-05#1': true };
const owners = { 'J-a-01': 'alpha' };
const aside = (states, day, prior = []) =>
  setAsideSteps({ prior, states, money: moneyToo, owners, run: { number: 100 + day, at: at(day) } });
const rows = (list, states = {}) =>
  Object.entries(list).map(([step, { before, ...e }]) => ({ step, state: states[step] ?? 'passed', ...e }));

test('the set-aside list: a non-money flaky step gets one, never a money step or a step missing from journeys.json', () => {
  const list = aside({ 'J-a-01#1': 'flaky', 'J-a-05#1': 'flaky', 'J-a-06#1': 'flaky', 'J-a-01#2': 'failed' }, 2);
  assert.deepEqual(Object.keys(list), ['J-a-01#1']);
  assert.deepEqual(list['J-a-01#1'], {
    since: 102,
    sinceAt: at(2),
    until: new Date(Date.parse(at(2)) + SET_ASIDE_DAYS * 864e5).toISOString(),
    active: true,
    owner: 'the alpha area',
  });
});

// Catches: a flaky step excused on a pull request, a targeted run or a list that couldn't be read whole.
test('a set-aside excuses only on a whole run of main, from a complete list', () => {
  const whole = { target: null, fetch: true, ref: 'refs/heads/main' };
  assert.equal(runIsOnMain(whole), true);
  for (const other of [{ ref: 'refs/pull/7363/merge' }, { ref: undefined }, { target: new Set(['J-a-01.pw.mjs']) }, { fetch: false }])
    assert.equal(runIsOnMain({ ...whole, ...other }), false, JSON.stringify(other));
  const setAside = { 'J-a-01#1': {} };
  assert.deepEqual(excusedSetAside({ setAside, onMain: true, incomplete: false }), setAside);
  assert.deepEqual(excusedSetAside({ setAside, onMain: false, incomplete: false }), {});
  assert.deepEqual(excusedSetAside({ setAside, onMain: true, incomplete: true }), {});
});

// Catches: a flaky step excused for ever, or for as long as the list it carries says of itself.
test('a set-aside ends on time, whatever end date the list carries, and starts again only after a second window', () => {
  const first = rows(aside({ 'J-a-01#1': 'flaky' }, 2), { 'J-a-01#1': 'flaky' });
  const later = aside({ 'J-a-01#1': 'flaky' }, 5, first)['J-a-01#1'];
  assert.deepEqual([later.since, later.active], [102, true]);
  const forged = first.map((e) => ({ ...e, until: at(28), active: true }));
  for (const prior of [first, forged]) {
    const ended = aside({ 'J-a-01#1': 'flaky' }, 2 + SET_ASIDE_DAYS, prior);
    assert.deepEqual([ended['J-a-01#1'].since, ended['J-a-01#1'].active], [102, false]);
    assert.equal(ended['J-a-01#1'].until, at(2 + SET_ASIDE_DAYS), 'counted from its start');
    assert.match(run(report(bad('J-a-01 #1')), { setAside: ended }).red[0].why, /failing, not in the baseline/);
  }
  const fresh = aside({ 'J-a-01#1': 'flaky' }, 2 + 2 * SET_ASIDE_DAYS, first)['J-a-01#1'];
  assert.deepEqual([fresh.since, fresh.active], [102 + 2 * SET_ASIDE_DAYS, true]);
  for (const sinceAt of [at(20), undefined])
    assert.deepEqual(
      aside({}, 3, [{ step: 'J-a-01#1', since: 1, sinceAt, until: at(27), state: 'passed' }]),
      {},
      'no start, or one to come',
    );
  assert.deepEqual(aside({}, 3, [{ step: 'J-a-05#1', since: 1, sinceAt: at(1), until: at(8) }]), {}, 'a money step');
});

test('the last complete list on main carries on; an incomplete one is passed over', () => {
  const runs = [1, 2, 3].map((n) => ({ id: n, run_number: n }));
  const lists = {
    3: { ref: 'refs/heads/main', incomplete: true, steps: [] },
    2: { ref: 'refs/heads/main', steps: [{ step: 'J-a-01#1' }] },
    1: { ref: 'refs/heads/main', steps: [] },
  };
  assert.deepEqual(
    priorSetAside(runs, (id) => lists[id] ?? null),
    { steps: [{ step: 'J-a-01#1' }], from: 2, previous: false },
  );
  assert.deepEqual(
    priorSetAside(runs, () => null),
    { steps: [], from: null, previous: false, unreadable: true },
  );
  assert.equal(
    priorSetAside(runs, (id) => (id === 3 ? { ref: 'refs/heads/main', steps: [] } : null)).previous,
    true,
    'the run just before is complete',
  );
});

test('broken, not flaky: a set-aside step that fails outright in two runs in a row is red', () => {
  const setAside = aside({}, 4, rows(aside({ 'J-a-01#1': 'flaky' }, 2), { 'J-a-01#1': 'failed' }));
  assert.match(run(report(bad('J-a-01 #1'), bad('J-a-01 #2')), { setAside }).red[0].why, /failing, not in the baseline/);
});

test('never set aside: a money step is never set aside, so its outright failure is red whatever a list says', () => {
  const v = run(report(ok('J-a-01 #1'), bad('J-a-05 #1')), { money: moneyToo, setAside: aside({ 'J-a-05#1': 'flaky' }, 3) });
  assert.deepEqual(
    v.red.map((r) => [r.step, r.money]),
    [['J-a-05#1', true]],
  );
  assert.match(v.red[0].why, /failing, not in the baseline/);
  const forged = { 'J-a-05#1': { active: true, before: 'passed', until: at(30) } };
  assert.equal(run(report(ok('J-a-01 #1'), bad('J-a-05 #1')), { money: moneyToo, setAside: forged }).red.length, 1);
});

test('never excused: a set-aside step that is skipped or missing', () => {
  const setAside = aside({ 'J-a-01#1': 'flaky' }, 3);
  assert.match(run(report(skip('J-a-01 #1')), { setAside }).red[0].why, /skipped now/);
  assert.match(run(report(bad('J-a-01 #2')), { setAside }).red[0].why, /missing now/);
});

const retried = (title, ...results) => ({
  title,
  file: 'J-a-01.pw.mjs',
  tests: [{ status: 'flaky', results: results.map((status) => ({ status })) }],
});

test('a failed test whose retry was skipped is a failure, not flaky: it gets no set-aside and is red', () => {
  const newest = readReport(report(retried('J-a-01 #1', 'failed', 'skipped')));
  assert.equal(newest.states['J-a-01#1'], 'failed');
  assert.deepEqual(aside(newest.states, 3), {});
  assert.match(run(report(retried('J-a-01 #1', 'failed', 'skipped'))).red[0].why, /failing, not in the baseline/);
  assert.equal(readReport(report(retried('J-a-01 #1', 'failed', 'passed'))).states['J-a-01#1'], 'flaky');
  assert.equal(readReport(report(retried('J-a-01 #1', 'timedOut', 'passed'))).states['J-a-01#1'], 'flaky');
  assert.equal(readReport(report(retried('J-a-01 #1', 'passed', 'failed'))).states['J-a-01#1'], 'failed');
});

test('fail closed: a set-aside step excuses a failure only when the run just before showed it passing', () => {
  const prior = rows(aside({ 'J-a-01#1': 'flaky' }, 2), { 'J-a-01#1': 'missing' });
  const setAside = setAsideSteps({ prior, money: moneyToo, owners, run: { number: 103, at: at(3) } });
  assert.match(run(report(bad('J-a-01 #1'), bad('J-a-01 #2')), { setAside }).red[0].why, /failing, not in the baseline/);
});

test('the list is taken only from a run on refs/heads/main: a tag named main, or a list with no ref, feeds nothing', () => {
  const runs = [{ id: 1, run_number: 1 }];
  const list = (ref) => () => ({ ref, steps: [{ step: 'J-a-01#1' }] });
  assert.equal(priorSetAside(runs, list('refs/heads/main')).from, 1);
  assert.deepEqual(priorSetAside(runs, list('refs/tags/main')), { steps: [], from: null, previous: false, unreadable: true });
  assert.deepEqual(priorSetAside(runs, list(undefined)), { steps: [], from: null, previous: false, unreadable: true });
});

test('downloadReport gives null only for a missing artifact, so a refused download of the list stays red', () => {
  const asked = [];
  const gh =
    ({ files, stderr }) =>
    (cmd, args) => {
      asked.push([cmd, ...args]);
      if (stderr) throw Object.assign(new Error(`Command failed: ${cmd} ${args.join(' ')}`), { stderr: Buffer.from(stderr) });
      const dir = args[args.indexOf('--dir') + 1];
      for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body));
    };
  const opts = (answer) => ({ run: gh(answer), wait: () => {}, tries: 2, waitFor: () => null });
  const list = { ref: 'refs/heads/main', steps: [] };
  assert.deepEqual(downloadReport(REPO, 7, 'set-aside.json', true, opts({ files: { 'set-aside.json': list } })), list);
  assert.deepEqual(asked[0], ['gh', 'run', 'download', '7', '--repo', REPO, '--name', JOURNEYS_ARTIFACT, '--dir', asked[0][9]]);
  assert.equal(downloadReport(REPO, 7, 'set-aside.json', true, opts({ stderr: 'no valid artifacts found to download\n' })), null);
  assert.equal(downloadReport(REPO, 7, 'set-aside.json', true, opts({ files: { 'report.json': {} } })), null);
  for (const stderr of ['HTTP 403: Forbidden', 'HTTP 403: API rate limit exceeded for user ID 1', 'HTTP 502: Bad Gateway'])
    assert.throws(() => downloadReport(REPO, 7, 'set-aside.json', true, opts({ stderr })), new RegExp(stderr.slice(0, 12)));
  assert.throws(
    () => downloadReport(REPO, 7, 'report.json', undefined, opts({ stderr: 'no valid artifacts found to download' })),
    /no valid artifacts/,
  );
  assert.throws(
    () => downloadReport(REPO, 7, 'report.json', undefined, opts({ files: {} })),
    /run 7's real-app-journeys artifact has no report\.json/,
  );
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

test('red: a test with no step title that passed in the named run fails or is skipped now', () => {
  const named2 = readReport(report(ok('J-a-01 #1'), ok(KEEP), bad(UNBUILT)));
  for (const now of [bad(KEEP), skip(KEEP)]) {
    const v = judge({ newest: readReport(report(ok('J-a-01 #1'), now, bad(UNBUILT))), named: named2, baseline, money });
    assert.deepEqual(
      v.red.map((r) => [r.step, r.why]),
      [[k(KEEP), `a test with no step title: passed on main in run 100, ${now.tests[0].status === 'skipped' ? 'skipped' : 'failed'} now`]],
    );
    assert.equal(v.testsFailing, 1);
  }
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

// Catches: a launch journey's deleted walk no longer turning main red, or a hidden feature's walk that left keeping
// main red for good, which stops the beta. No other test deletes a walk from the folder.
test('a later journey whose walk left the code stops counting, and a launch journey never does', () => {
  const money = { 'J-a-01#1': false, 'J-b-01#1': true, 'J-wallet-26#1': true, 'J-c-01#1': false };
  const orders = { 'J-a-01': 1, 'J-b-01': 4, 'J-wallet-26': 4 };
  const steps = Object.keys(money);
  const walks = new Set(['J-a-01.pw.mjs', 'J-b-01-part.pw.mjs', 'J-wallet-26.pw.mjs', 'J-c-01.pw.mjs']);
  const without = (...ids) => new Set([...walks].filter((f) => !ids.some((id) => f.startsWith(id))));
  assert.deepEqual(countedSteps({ steps, orders, walks }), steps);
  assert.deepEqual(
    countedSteps({ steps, orders, walks: without('J-a-01', 'J-b-01', 'J-wallet-26', 'J-c-01') }),
    steps,
    'no walk could be read: every step counts',
  );
  assert.deepEqual(countedSteps({ steps, orders, walks: null }), steps);
  assert.deepEqual(countedSteps({ steps, orders, walks: without('J-b-01') }), ['J-a-01#1', 'J-wallet-26#1', 'J-c-01#1']);
  assert.deepEqual(
    countedSteps({ steps, orders, walks: without('J-a-01', 'J-wallet-26', 'J-c-01') }),
    steps,
    'launch, named and unknown stay',
  );

  const all = ownReport(...steps.map((s) => ownSpec(s.replace('#', ' #'), 'expected', `${s.split('#')[0]}.pw.mjs`)));
  const now = ownReport(ownSpec('J-c-01 #1', 'expected', 'J-c-01.pw.mjs'));
  const listed = countedSteps({ steps, orders, walks: new Set(['J-c-01.pw.mjs']) });
  const main = judge({ newest: now, named: all, baseline: { run: { number: 1 }, steps: [] }, money, listed });
  assert.deepEqual([main.red.map((r) => r.step), main.retired], [['J-a-01#1', 'J-wallet-26#1'], ['J-b-01#1']]);
  const own = judgeOwn({ newest: now, proven: provenOf(...steps), money, listed });
  assert.deepEqual([own.red.map((r) => r.step), own.retired], [['J-a-01#1', 'J-wallet-26#1'], ['J-b-01#1']]);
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
  const blind = judgeOwn({ newest: ownReport(), proven: { steps: new Set(), problem: 'gone' }, money });
  assert.deepEqual(
    blind.red.map((r) => r.step),
    ['(input)'],
  );
  assert.equal(judgeOwn({ newest: ownReport(), proven: null, money }).red.length, 1);
  const a1 = ownReport(fail('J-a-01 #1', 'J-a-01.pw.mjs'));
  const aT = t('J-a-01.pw.mjs');
  assert.deepEqual(
    judgeOwn({ newest: a1, proven: provenOf('J-z-01#1'), money, baseline: { steps: [] }, target: aT }).red.map((r) => [
      r.step,
      r.money,
      r.why,
    ]),
    [['J-a-01#1', false, 'failing, not in the baseline']],
    'a failing built non-money step not excused by the baseline is red even off proven-steps.json',
  );
  assert.deepEqual(
    judgeOwn({
      newest: a1,
      proven: provenOf('J-z-01#1'),
      money,
      baseline: { steps: [{ step: 'J-a-01#1', state: 'unbuilt', money: false }] },
      target: aT,
    }).red,
    [],
    'a failing unbuilt non-money step in the baseline stays green off proven-steps.json',
  );
  const pastReverts = [
    ['J-identity-13 #2', 'J-identity-13.pw.mjs', 'J-identity-13#2'],
    ['J-derivatives-30 #1', 'J-derivatives-30.pw.mjs', 'J-derivatives-30#1'],
    ['J-agents-18 #4', 'J-agents-18.pw.mjs', 'J-agents-18#4'],
    ['J-developer-18 #1', 'J-developer-18.pw.mjs', 'J-developer-18#1'],
  ];
  for (const [title, file, step] of pastReverts) {
    const r = judgeOwn({
      newest: ownReport(fail(title, file)),
      proven: provenOf('J-z-01#1'),
      money: { [step]: false },
      baseline: { steps: [] },
      target: t(file),
    });
    assert.deepEqual(
      r.red.map((x) => [x.step, x.money]),
      [[step, false]],
      `replay ${step} (#15487/#14342/#14220/#14169, project-state#4915) must fail judgeOwn when built and absent from journey-baseline.json`,
    );
  }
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
  const heldApart = judgeOwn({ newest: a1, proven: none, money, target: aT, headMoney: { 'J-a-01#1': true } });
  assert.deepEqual(
    heldApart.red.map((r) => r.step),
    ['J-a-01#1'],
  );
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
        { n: 1, money: false },
        { n: 2, money: false },
      ],
    },
  ];
  const unbuilt2 = { ...baseline1719, steps: [{ step: 'J-a-01#2', state: 'unbuilt', money: false }] };
  const go = ({ fail = null, list = { steps: ['J-a-01#1'] }, fetch = false, base = unbuilt2 } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-own-'));
    try {
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      mkdirSync(join(dir, 'tooling/ci'), { recursive: true });
      writeFileSync(join(dir, 'docs/roadmap/journeys.json'), JSON.stringify(journeys));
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
      writeFileSync(join(dir, 'baseline.json'), JSON.stringify(base));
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
    `known good: only an unbuilt step fails, and no named run or history is asked for: ${good.stdout}${good.stderr}`,
  );
  assert.match(good.stdout, /Verdict on this run's own report, against the proven list/);
  const builtOffList = go({ base: baseline1719 });
  assert.equal(builtOffList.status, 1, 'planted: a failing built step not in the baseline is red even off proven-steps.json');
  assert.match(builtOffList.stdout, /J-a-01#2: failing, not in the baseline/);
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

// Catches: a step proven only on a screen the beta hides counted as working for its users (#10704).
test("the verdict's own run lists the steps on hidden screens apart, and says so when the beta's rule can't be read", () => {
  const verdict = fileURLToPath(new URL('./journey-verdict.mjs', import.meta.url));
  const judged = (rule) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-beta-'));
    try {
      const put = (name, body) => (writeFileSync(join(dir, name), JSON.stringify(body)), join(dir, name));
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      mkdirSync(join(dir, 'history'));
      put('docs/roadmap/journeys.json', [{ id: 'J-a-01', module: 'bank', steps: [1, 2, 3].map((n) => ({ n, money: false })) }]);
      writeFileSync(join(dir, 'rule.mjs'), rule);
      const shown = (n, paths, on = 'test') => {
        const annotations = paths ? [{ type: 'beta screens', description: JSON.stringify(paths) }] : [];
        const at = on === 'test' ? { annotations } : { results: [{ annotations }] };
        return { title: `J-a-01 #${n}`, file: 'J-a-01.pw.mjs', tests: [{ status: 'expected', ...at }] };
      };
      const now = report(shown(1, ['/home']), shown(2, ['/home', '/hidden/room'], 'result'), shown(3, null));
      const args = [verdict, '--report', put('report.json', now), '--named-report', put('named.json', now)];
      args.push('--history-dir', join(dir, 'history'), '--baseline', put('baseline.json', { run: { number: 1, id: 1 }, steps: [] }));
      args.push('--set-aside-out', join(dir, 'set-aside.json'), '--beta-rule', join(dir, 'rule.mjs'));
      const env = { ...process.env, GITHUB_STEP_SUMMARY: '' };
      delete env.JOURNEYS_TARGET;
      const r = spawnSync(process.execPath, args, { cwd: dir, env, encoding: 'utf8' });
      return { ...r, out: JSON.parse(readFileSync(join(dir, 'set-aside.json'), 'utf8')) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const hides = judged(
    "import { readFileSync } from 'node:fs'; const p = JSON.parse(readFileSync(0, 'utf8')); console.log(JSON.stringify({ hidden: p.filter((x) => x.startsWith('/hidden')) }));",
  );
  assert.equal(hides.status, 0, hides.stdout + hides.stderr);
  assert.deepEqual(hides.out.notOnBeta, [{ step: 'J-a-01#2', paths: ['/hidden/room'] }]);
  assert.equal(hides.out.betaUnread, undefined);
  for (const rule of ["throw new Error('no dist');", 'console.log(JSON.stringify({}));']) {
    const broken = judged(rule);
    assert.deepEqual(broken.out.notOnBeta, []);
    assert.ok(broken.out.betaUnread, 'an unread rule is never read as "hides nothing"');
    assert.match(broken.stdout, /no step of this run is known to be on the beta/);
  }
});
