import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  issueProblem,
  judgeMain,
  readReport,
  regressionState,
  downloadReport,
  JOURNEYS_ARTIFACT,
  judgeOwn,
  withoutWalk,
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

const REPO = 'INTAFACED/intafaced';
const baseline1719 = { run: { number: 1719, id: 42357098806 }, steps: [], notBaselined: [] };
const spec = (title, status, file = 'J-a-01.pw.mjs', ...results) => ({
  title,
  file,
  tests: [
    {
      status,
      results: results.map((r) => ({ status: r, ...(r === 'passed' ? {} : { error: { message: 'Error: 1.00, not 2.00\nmore' } }) })),
    },
  ],
});
const report = (...specs) => ({ suites: [{ file: 'J-a-01.pw.mjs', specs }] });
const ok = (t, f) => spec(t, 'expected', f, 'passed');
const bad = (t, f) => spec(t, 'unexpected', f, 'failed', 'failed');
const skip = (t, f) => spec(t, 'skipped', f);
const retried = (t, f, ...results) => spec(t, 'flaky', f, ...(results.length ? results : ['failed', 'passed']));

const MONEY = { 'J-a-01#1': false, 'J-a-01#2': false, 'J-bank-05#1': true, 'J-bank-05#2': false };
const BANK = 'J-bank-05-custodial.pw.mjs';
const onMain = (rep, { planned = ['J-a-01.pw.mjs'], steps = [] } = {}) =>
  judgeMain({ report: rep, planned, money: MONEY, baseline: { steps } });
const failedOn = (...a) => onMain(...a).failed.map((r) => [r.walk, r.money, r.why]);

// Catches: a version with a broken walk, or one whose money walk needed a second try, reaching the beta.
test("main's verdict: every walk passes, and one about money passes at its first try", () => {
  const all = [ok('J-a-01 #1'), ok('J-a-01 #2')];
  assert.deepEqual(onMain(report(...all)), { failed: [], retried: [], missing: [] });
  assert.deepEqual(failedOn(report(ok('J-a-01 #1'), bad('J-a-01 #2'))), [['J-a-01 #2', false, 'Error: 1.00, not 2.00']]);
  const calm = onMain(report(...all, retried('J-a-01 #1 again')));
  assert.deepEqual([calm.failed, calm.retried.map((r) => r.walk)], [[], ['J-a-01 #1 again']]);
  for (const title of ['J-bank-05 #1', 'J-bank-05, part of #2: the ledger holds the sum', 'the ledger holds the sum'])
    assert.deepEqual(failedOn(report(...all, retried(title, BANK))), [[title, true, 'Error: 1.00, not 2.00']], title);
  assert.deepEqual(failedOn(report(...all, retried('J-new-01 #1', 'J-new-01.pw.mjs'))).length, 1, 'a step nobody marked counts as money');
  assert.deepEqual(failedOn(report(retried('J-a-01 #1', undefined, 'failed', 'skipped'))).length, 1, 'a retry that did not run');
});

// Catches: a payment that failed on this version counting as proven because somebody ran the whole run again.
test('running a version again clears a walk that failed, unless it is about money', () => {
  const both = report(ok('J-a-01 #1'), ok('J-a-01 #2'));
  const before = [
    { walk: 'J-a-01 #1', file: 'J-a-01.pw.mjs', state: 'failed', money: true, why: 'paid twice' },
    { walk: 'J-a-01 #2', file: 'J-a-01.pw.mjs', state: 'failed', money: false, why: 'slow' },
  ];
  const got = judgeMain({ report: both, planned: [], money: MONEY, baseline: { steps: [] }, before });
  assert.deepEqual(
    got.failed.map((r) => [r.walk, r.state, r.why]),
    [['J-a-01 #1', 'flaky', 'paid twice']],
  );
});

// Catches: a walk that never ran counting as one that passed.
test("main's verdict: a walk that was skipped, or whose file never ran, is no pass; one not built yet may fail", () => {
  assert.deepEqual(failedOn(report(ok('J-a-01 #1'), skip('J-a-01 #2'))), [['J-a-01 #2', false, '']]);
  assert.deepEqual(
    failedOn(report(bad('J-a-01 #1'), skip('J-a-01 #2'))).map(([walk]) => walk),
    ['J-a-01 #1'],
    'the rest of a file that failed says nothing of its own',
  );
  assert.deepEqual(onMain(report(ok('J-a-01 #1')), { planned: ['J-a-01.pw.mjs', BANK] }).missing, [BANK]);
  assert.deepEqual(onMain(null).missing, ['J-a-01.pw.mjs'], 'no report at all');
  const steps = [{ step: 'J-a-01#2', state: 'unbuilt', money: false }];
  assert.deepEqual(failedOn(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { steps }), []);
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

test('downloadReport gives null only for a missing artifact, so a refused download is never read as one', () => {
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
  const list = { failed: [], missing: [] };
  assert.deepEqual(downloadReport(REPO, 7, 'failed.json', true, opts({ files: { 'failed.json': list } })), list);
  assert.deepEqual(asked[0], ['gh', 'run', 'download', '7', '--repo', REPO, '--name', JOURNEYS_ARTIFACT, '--dir', asked[0][9]]);
  assert.equal(downloadReport(REPO, 7, 'failed.json', true, opts({ stderr: 'no valid artifacts found to download\n' })), null);
  assert.equal(downloadReport(REPO, 7, 'failed.json', true, opts({ files: { 'report.json': {} } })), null);
  for (const stderr of ['HTTP 403: Forbidden', 'HTTP 403: API rate limit exceeded for user ID 1', 'HTTP 502: Bad Gateway'])
    assert.throws(() => downloadReport(REPO, 7, 'failed.json', true, opts({ stderr })), new RegExp(stderr.slice(0, 12)));
  assert.throws(
    () => downloadReport(REPO, 7, 'report.json', undefined, opts({ stderr: 'no valid artifacts found to download' })),
    /no valid artifacts/,
  );
  assert.throws(
    () => downloadReport(REPO, 7, 'report.json', undefined, opts({ files: {} })),
    /run 7's real-app-journeys artifact has no report\.json/,
  );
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

// Catches: a launch journey's deleted walk no longer turning main red. No other test deletes a walk from the folder.
test('a launch journey whose walks left the code is named', () => {
  const walks = ['J-a-01.pw.mjs', 'J-a-01-part.pw.mjs', 'paper-options.pw.mjs'];
  assert.deepEqual(withoutWalk(['J-a-01', 'J-b-01'], walks), ['J-b-01']);
  assert.deepEqual(withoutWalk(['J-a-01'], walks.slice(1)), []);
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

test('planted through the verdict itself: a pull request is judged against the proven list, main on every walk', () => {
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
  const go = ({ fail = null, list = { steps: ['J-a-01#1'] }, base = unbuilt2, main = false } = {}) => {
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
        GITHUB_EVENT_NAME: main ? 'push' : 'pull_request',
        SHARDS: JSON.stringify(['J-a-01.pw.mjs J-b-01.pw.mjs']),
        GITHUB_REPOSITORY: 'nobody/nothing',
        GITHUB_RUN_ID: '1',
        GH_TOKEN: 'not-a-token',
      };
      delete env.JOURNEYS_TARGET;
      const failedOut = join(dir, 'failed.json');
      const args = [
        ...(main ? [] : ['--fetch']),
        '--report',
        join(dir, 'report.json'),
        '--baseline',
        join(dir, 'baseline.json'),
        '--failed-out',
        failedOut,
      ];
      const r = spawnSync(process.execPath, [verdict, ...args], { cwd: dir, env, encoding: 'utf8' });
      return { ...r, failed: main ? JSON.parse(readFileSync(failedOut, 'utf8')) : null };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const good = go();
  assert.equal(good.status, 0, `known good: only an unbuilt step fails, and nothing of main's is asked for: ${good.stdout}${good.stderr}`);
  assert.match(good.stdout, /Verdict on this run's own report, against the proven list/);
  const builtOffList = go({ base: baseline1719 });
  assert.equal(builtOffList.status, 1, 'planted: a failing built step not in the baseline is red even off proven-steps.json');
  assert.match(builtOffList.stdout, /J-a-01#2: failing, not in the baseline/);
  const broke = go({ fail: 'J-a-01 #1' });
  assert.equal(broke.status, 1, 'planted: the proven step fails');
  assert.match(broke.stdout, /J-a-01#1: proven on main, failing in this run/);
  const blind = go({ list: null });
  assert.equal(blind.status, 1, 'no list: red');
  assert.match(blind.stdout, /the proven list couldn't be read/);
  const onMainRun = go({ main: true, list: null, fail: 'J-a-01 #1' });
  assert.equal(onMainRun.status, 1, onMainRun.stderr);
  assert.deepEqual(
    [onMainRun.failed.failed.map((r) => r.walk), onMainRun.failed.missing],
    [['J-a-01 #1'], ['J-b-01.pw.mjs']],
    'what main-trust.mjs tells the author',
  );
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
});
