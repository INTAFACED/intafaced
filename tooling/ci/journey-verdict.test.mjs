import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  downloadReport,
  failedBefore,
  journeyOfFile,
  judgeMain,
  judgeOwn,
  JOURNEYS_ARTIFACT,
  journeysAt,
  passedSteps,
  readReport,
  stepsOf,
} from './journey-verdict.mjs';
import { JOURNEY_DIR, launchFiles } from '../scripts/journey-shards.mjs';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = 'INTAFACED/intafaced';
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

// The launch list of these tests: a step is `n`, `n$` when it is about money, and waits for what stands after `:`.
const listOf = (all) =>
  Object.entries(all).map(([id, steps]) => ({
    id,
    steps: steps.map((s) => ({ n: parseInt(s, 10), money: s.includes('$'), ...(s.includes(':') ? { waits: s.split(':')[1] } : {}) })),
  }));
const BANK = 'J-bank-05-custodial.pw.mjs';
const LIST = { 'J-a-01': ['1', '2'], 'J-bank-05': ['1$', '2'] };
const onMain = (rep, { planned = ['J-a-01.pw.mjs'], list = { 'J-a-01': LIST['J-a-01'] } } = {}) =>
  judgeMain({ report: rep, planned, journeys: listOf(list) });
const failedOn = (...a) => onMain(...a).failed.map((r) => [r.walk, r.money, r.why]);

// Catches: a version with a broken walk, or one whose money walk needed a second try, reaching the beta.
test("main's verdict: every walk passes, and one about money passes at its first try", () => {
  const all = [ok('J-a-01 #1'), ok('J-a-01 #2')];
  assert.deepEqual(onMain(report(...all)), { failed: [], retried: [], missing: [], untested: [] });
  assert.deepEqual(failedOn(report(ok('J-a-01 #1'), bad('J-a-01 #2'))), [['J-a-01 #2', false, 'Error: 1.00, not 2.00']]);
  const calm = onMain(report(...all, retried('J-a-01 #1 again')));
  assert.deepEqual([calm.failed, calm.retried.map((r) => r.walk)], [[], ['J-a-01 #1 again']]);
  for (const title of ['J-bank-05 #1', 'J-bank-05, part of #2: the ledger holds the sum', 'the ledger holds the sum'])
    assert.deepEqual(failedOn(report(...all, retried(title, BANK)), { list: LIST }), [[title, true, 'Error: 1.00, not 2.00']], title);
  assert.deepEqual(failedOn(report(...all, retried('J-new-01 #1', 'J-new-01.pw.mjs'))).length, 1, 'a step nobody marked counts as money');
  assert.deepEqual(failedOn(report(retried('J-a-01 #1', undefined, 'failed', 'skipped'))).length, 1, 'a retry that did not run');
});

// Catches: a payment that failed on this version counting as working because somebody ran the whole run again.
test('running a version again clears a walk that failed, unless it is about money', () => {
  const both = report(ok('J-bank-05 #1', BANK), ok('J-bank-05 #2', BANK));
  const before = [
    { walk: 'J-bank-05 #1', file: BANK, state: 'failed', money: true, why: 'paid twice' },
    { walk: 'J-bank-05 #2', file: BANK, state: 'failed', money: false, why: 'slow' },
  ];
  const got = judgeMain({ report: both, planned: [BANK], journeys: listOf({ 'J-bank-05': LIST['J-bank-05'] }), before });
  assert.deepEqual(
    got.failed.map((r) => [r.walk, r.state, r.why]),
    [['J-bank-05 #1', 'flaky', 'paid twice']],
  );
  assert.deepEqual(passedSteps(both, got.failed), ['J-bank-05#2'], 'nor does the launch checklist show it as passed');
});

// Catches: losing an earlier money failure behind newer runs, or behind a successful second attempt.
test('the verdict still sees a money failure beyond a hundred successful runs on one commit', () => {
  const clean = {
    event: 'workflow_dispatch',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    head_sha: 'same',
    path: '.github/workflows/real-app-journeys.yml',
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
  };
  const first = Array.from({ length: 100 }, (_, i) => ({ ...clean, id: i + 2 }));
  const history = (over, secondPage, late = 0) => {
    const listed = [];
    let asked = 0;
    const get = (path) => {
      if (path.includes('/artifacts?')) {
        listed.push(Number(path.split('/runs/')[1].split('/')[0]));
        return { artifacts: [{ name: JOURNEYS_ARTIFACT }] };
      }
      assert.match(path, /head_sha=same&per_page=100&page=[12]$/);
      // GitHub's list doesn't have this commit yet.
      if (asked++ < late) return { total_count: 0, workflow_runs: [] };
      if (path.endsWith('1')) return { total_count: 101, workflow_runs: first };
      // Another dispatch arrived, so the last item on page one appears again.
      return secondPage ?? { total_count: 102, workflow_runs: [first.at(-1), { ...clean, id: 1, ...over }] };
    };
    const read = () => ({ failed: [{ walk: 'J-bank-05 #1', file: BANK, money: true, why: 'paid twice' }] });
    const before = failedBefore(REPO, 'same', { get, read, current: '2', wait: () => {} });
    return { listed, before };
  };
  const { listed, before } = history({ run_attempt: 2 });
  assert.deepEqual(listed, [1]);
  const now = report(ok('J-bank-05 #1', BANK), ok('J-bank-05 #2', BANK));
  const judged = judgeMain({ report: now, journeys: listOf({ 'J-bank-05': LIST['J-bank-05'] }), planned: [BANK], before });
  assert.deepEqual(
    judged.failed.map((r) => r.why),
    ['paid twice'],
  );
  assert.deepEqual(history({}).listed, []);
  for (const key of Object.keys(clean)) assert.deepEqual(history({ [key]: undefined }).listed, [1], key);
  for (const changed of [{ status: 'in_progress' }, { conclusion: 'failure' }, { head_sha: 'other' }, { event: 'push' }])
    assert.deepEqual(history(changed).listed, [1]);
  for (const page of [{}, { total_count: 101, workflow_runs: [] }, { total_count: 1000, workflow_runs: first }])
    assert.throws(() => history({}, page), /run history/);
  // An answer that can't be true is asked for again, and what failed before still counts. One that stays so is never judged.
  assert.deepEqual(history({ run_attempt: 2 }, undefined, 2).before, before);
  assert.throws(() => history({}, undefined, 3), /run history/);
});

// Catches: a walk that never ran counting as one that passed.
test("main's verdict: a walk that was skipped, never ran or doesn't exist is no pass; one that waits on someone outside may fail", () => {
  assert.deepEqual(failedOn(report(ok('J-a-01 #1'), skip('J-a-01 #2'))), [['J-a-01 #2', false, '']]);
  assert.deepEqual(
    failedOn(report(bad('J-a-01 #1'), skip('J-a-01 #2'))).map(([walk]) => walk),
    ['J-a-01 #1'],
    'the rest of a file that failed says nothing of its own',
  );
  assert.deepEqual(onMain(report(ok('J-a-01 #1')), { planned: ['J-a-01.pw.mjs', BANK] }).missing, [BANK]);
  assert.deepEqual(onMain(null).missing, ['J-a-01.pw.mjs'], 'no report at all');
  const list = { 'J-a-01': ['1', '2$:the venue publishes no notice'] };
  assert.deepEqual(onMain(report(ok('J-a-01 #1'), bad('J-a-01 #2')), { list }), { failed: [], retried: [], missing: [], untested: [] });
  assert.deepEqual(onMain(report(ok('J-a-01 #1')), { list }).untested, []);
  assert.deepEqual(onMain(report(ok('J-a-01 #1'))).untested, ['J-a-01#2'], 'a step on the list with no walk of its own');
  assert.deepEqual(onMain(null).untested, [], 'the steps of a file that never ran are not named again');
});

test('a failing duplicate title never hides behind a passing one', () => {
  assert.equal(readReport(report(ok('J-a-01 #1 first'), bad('J-a-01 #1 second'))).states['J-a-01#1'], 'failed');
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

// Catches: a pull request that breaks, skips or loses a step of a journey it touches merging.
test('a pull request: every step of the journeys it ran was tried and passed, but one that waits on someone outside', () => {
  const journeys = listOf({ 'J-a-01': ['1', '2'], 'J-bank-05': ['1$', '2'] });
  const target = ['J-a-01.pw.mjs', 'J-a-01-part.pw.mjs'];
  const ran = (two = 'expected', ...more) =>
    ownReport(ownSpec('J-a-01 #1', 'expected', target[0]), ...(two ? [ownSpec('J-a-01 #2', two, target[1])] : []), ...more);
  const red = (newest, over = {}) => judgeOwn({ newest, journeys, target, ...over }).map((r) => [r.step, r.kind, r.money]);
  assert.deepEqual(red(ran()), []);
  assert.deepEqual(red(ran(null, retried('J-a-01 #2', target[1]))), [], 'it passed on its retry');
  assert.deepEqual(red(ran('unexpected')), [['J-a-01#2', 'failed', false]]);
  assert.deepEqual(red(ran('skipped')), [['J-a-01#2', 'skipped', false]]);
  assert.deepEqual(red(ran(null)), [['J-a-01#2', 'missing', false]], 'its test is gone, though the list has the step');
  assert.deepEqual(red(ran(), { target: [...target, BANK] }), [
    ['J-bank-05#1', 'missing', true],
    ['J-bank-05#2', 'missing', false],
  ]);
  assert.deepEqual(red(ran('expected', ownSpec('J-new-01 #1', 'unexpected', 'J-new-01.pw.mjs'))), [['J-new-01#1', 'failed', true]]);
  const waits = listOf({ 'J-a-01': ['1', '2:the venue publishes no notice'] });
  for (const two of ['unexpected', 'skipped', null]) assert.deepEqual(red(ran(two), { journeys: waits }), []);
  assert.deepEqual(red(ran(null), { headJourneys: listOf({ 'J-a-01': ['1'] }) }), [], 'the step left the list with its test');
  assert.deepEqual(red(ran('unexpected'), { headJourneys: listOf({ 'J-a-01': ['1', '2$'] }) }), [['J-a-01#2', 'failed', true]]);
  assert.equal(journeyOfFile('J-cex-spot-04-hl-venue.pw.mjs'), 'J-cex-spot-04');
});

test('planted through the verdict itself: a failed step, a lost file, a step with no walk and a missing report are red', () => {
  const verdict = fileURLToPath(new URL('./journey-verdict.mjs', import.meta.url));
  const go = ({ status = 'expected', main = false, planned = 'J-a-01.pw.mjs', rep = true, first = '1', event } = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'verdict-own-'));
    try {
      mkdirSync(join(dir, 'docs/roadmap'), { recursive: true });
      writeFileSync(join(dir, 'docs/roadmap/journeys.json'), JSON.stringify(listOf({ 'J-a-01': [first, '2:the venue'], 'J-b-01': ['1'] })));
      const one = status === 'flaky' ? retried('J-a-01 #1') : ownSpec('J-a-01 #1', status, 'J-a-01.pw.mjs');
      const specs = [one, ownSpec('J-a-01 #2', 'unexpected', 'J-a-01.pw.mjs')];
      if (!planned.includes('J-b-01')) specs.push(ownSpec('J-b-01 #1', 'expected', 'J-b-01.pw.mjs'));
      if (rep) writeFileSync(join(dir, 'report.json'), JSON.stringify({ suites: [{ specs }] }));
      const env = {
        ...process.env,
        GITHUB_STEP_SUMMARY: '',
        GITHUB_EVENT_NAME: event ?? (main ? 'push' : 'pull_request'),
        SHARDS: JSON.stringify([planned]),
        JOURNEYS_TARGET: 'J-a-01.pw.mjs',
        GITHUB_RUN_ID: '7',
        GITHUB_RUN_NUMBER: '3',
        GITHUB_RUN_ATTEMPT: '1',
      };
      const [failedOut, passedOut] = [join(dir, 'failed.json'), join(dir, 'passed.json')];
      const args = ['--report', join(dir, 'report.json'), '--failed-out', failedOut, '--passed-out', passedOut];
      const r = spawnSync(process.execPath, [verdict, ...args], { cwd: dir, env, encoding: 'utf8' });
      const read = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null);
      return { ...r, failed: read(failedOut), passed: read(passedOut) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  for (const main of [false, true]) {
    const good = go({ main });
    assert.equal(good.status, 0, `known good, only a step that waits fails: ${good.stdout}${good.stderr}`);
    assert.equal(go({ main, status: 'unexpected' }).status, 1);
    assert.equal(go({ main, rep: false }).status, 1, 'no report');
  }
  assert.match(go({ status: 'unexpected' }).stdout, /J-a-01#1: it failed/);
  const dispatch = go({ event: 'workflow_dispatch', status: 'unexpected', first: '1$' });
  assert.equal(dispatch.failed.failed[0].money, true);
  assert.equal(dispatch.status, 1, 'a dispatch with a nonempty failure list cannot be green');
  const lost = go({ main: true, status: 'unexpected', planned: 'J-a-01.pw.mjs J-b-01.pw.mjs' });
  assert.deepEqual([lost.failed.failed.map((r) => r.walk), lost.failed.missing], [['J-a-01 #1'], ['J-b-01.pw.mjs']]);
  assert.equal(lost.passed, null, 'a run that lost a file is not the newest whole one');
  assert.deepEqual(go({ main: true }).passed.runs['7'].passed, ['J-a-01#1', 'J-b-01#1'], 'what the launch checklist reads');
  const again = (first) => go({ main: true, status: 'flaky', first });
  assert.deepEqual([again('1').status, again('1').passed.runs['7'].passed], [0, ['J-a-01#1', 'J-b-01#1']], 'it passed on its retry');
  assert.deepEqual([again('1$').status, again('1$').passed.runs['7'].passed], [1, ['J-b-01#1']], 'one about money did not pass');
});

// Catches: a walk whose title names two steps proving only the first, so main says the other has no walk.
test('a title proves every step it begins with, and none it only mentions', () => {
  for (const [title, ...steps] of [
    ['J-a-01 #3 and #5 only the price', 'J-a-01#3', 'J-a-01#5'],
    ['J-a-01 #4–6 a refusal', 'J-a-01#4', 'J-a-01#5', 'J-a-01#6'],
    ['J-a-01 #3 and J-b-02 #9 a trade', 'J-a-01#3', 'J-b-02#9'],
    ['J-a-01 #1 and 2 more', 'J-a-01#1'],
    ['J-a-01 #12 as J-b-02 #4 says', 'J-a-01#12'],
    ['J-a-01, part of #2: the sum'],
  ])
    assert.deepEqual(stepsOf(title), steps, title);
  const two = 'J-a-01 #1 and #2 both';
  assert.deepEqual(onMain(report(ok(two))).untested, []);
  assert.deepEqual(readReport(report(bad(two))).states, { 'J-a-01#1': 'failed', 'J-a-01#2': 'failed' });
  assert.equal(onMain(report(retried('J-bank-05 #2 and #1 paid', BANK)), { list: LIST }).failed.length, 1, 'one of the two is about money');
});

// Catches: a launch step, its money mark or the reason one waits leaving the list unseen, and a step no walk is titled with, which main would only say after the merge.
test('every step on the list has a walk, once, and says whether it is about money', () => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const journeys = journeysAt(root);
  const steps = journeys.flatMap((j) => j.steps.map((s) => ({ key: `${j.id}#${s.n}`, ...s })));
  assert.deepEqual(
    [journeys.length, steps.length, new Set(steps.map((s) => s.key)).size, steps.filter((s) => s.money === true).length],
    [43, 104, 104, 43],
  );
  assert.ok(steps.every((s) => typeof s.money === 'boolean'));
  assert.deepEqual([steps.filter((s) => s.waits).map((s) => s.key), journeys.filter((j) => j.after).map((j) => j.id)], [[], []]);
  const dir = join(root, JOURNEY_DIR);
  const walked = new Set(
    launchFiles(readdirSync(dir).filter((f) => f.endsWith('.pw.mjs'))).flatMap((f) => {
      const text = readFileSync(join(dir, f), 'utf8');
      const id = /^const J = '([^']+)'/m.exec(text)?.[1];
      return [...text.matchAll(/^\s*test\(\s*(['"`])((?:\\.|(?!\1).)*)\1/gm)].flatMap((m) => stepsOf(m[2].replaceAll('${J}', id)));
    }),
  );
  assert.deepEqual(
    steps.map((s) => s.key).filter((key) => !walked.has(key)),
    [],
  );
});
