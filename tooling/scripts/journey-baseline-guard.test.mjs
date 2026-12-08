// Tests for tooling/ci/journey-baseline-guard.mjs: the three runbook rules it enforces, each shown passing and
// failing, on small made-up baselines. Runs in the Doctrine gates' tooling tests (tooling/scripts/tooling-tests.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  judgeBaselineChange,
  namedRunProblem,
  liveSteps,
  isProductCode,
  runRange,
  listRuns,
  needsHistory,
  runsToRead,
  TEST_VENUE,
  VENUE_STEPS,
} from '../ci/journey-baseline-guard.mjs';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const SHA_S = 'c'.repeat(40);
const run = (number, sha) => ({ number, id: 1000 + number, sha, url: `https://x/${number}` });
const meta = (number, sha, over = {}) => ({
  run_number: number,
  id: 1000 + number,
  head_sha: sha,
  head_branch: 'main',
  event: 'schedule',
  status: 'completed',
  conclusion: 'failure',
  path: '.github/workflows/real-app-journeys.yml',
  ...over,
});
const states = (o) => new Map(Object.entries(o));
const unbuilt = (step, extra = {}) => ({
  step,
  file: 'apps/customer/tests/real-app/J-x-01.pw.mjs',
  state: 'unbuilt',
  money: false,
  ...extra,
});
const live = liveSteps([{ id: 'J-x-01', steps: [{ n: 1 }, { n: 2 }, { n: 3 }, { n: 4 }] }]);

// Base names run 10; head names run 12; run 11 sits between them.
const base = { run: run(10, SHA_A), steps: [unbuilt('J-x-01#2'), unbuilt('J-x-01#3')] };
const runs = [
  { number: 10, id: 1010, head_sha: SHA_A },
  { number: 11, id: 1011, head_sha: SHA_A },
  { number: 12, id: 1012, head_sha: SHA_B },
];
const reports = new Map([
  [10, states({ 'J-x-01#1': 'passed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed', 'J-x-01#4': 'failed' })],
  [11, states({ 'J-x-01#1': 'passed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed', 'J-x-01#4': 'failed' })],
  [12, states({ 'J-x-01#1': 'passed', 'J-x-01#2': 'passed', 'J-x-01#3': 'failed', 'J-x-01#4': 'failed' })],
]);
const judge = (head, over = {}) => judgeBaselineChange({ base, head, live, headRunMeta: meta(12, SHA_B), runs, reports, ...over });

test('pass: removing a step after it passed on main (the regenerated run passed it)', () => {
  const r = judge({ run: run(12, SHA_B), steps: [unbuilt('J-x-01#3')] });
  assert.deepEqual(r.problems, []);
  assert.equal(r.ok, true);
});

test('fail: adding a step that passed on main as unbuilt (J-x-01#1 passed in runs 10 to 12)', () => {
  const r = judge({ run: run(12, SHA_B), steps: [unbuilt('J-x-01#1'), unbuilt('J-x-01#3')] });
  assert.equal(r.ok, false);
  assert.deepEqual(
    r.problems.map((p) => p.step),
    ['J-x-01#1'],
  );
  assert.match(r.problems[0].why, /passed on main in run 10, 11, 12/);
});

test('fail: the same addition without changing the run is refused on the named run alone', () => {
  const r = judgeBaselineChange({
    base,
    head: { run: base.run, steps: [...base.steps, unbuilt('J-x-01#1')] },
    live,
    runs: runs.slice(0, 1),
    reports,
  });
  assert.equal(r.ok, false);
  assert.match(r.problems[0].why, /run 10\b/);
});

test('fail: removing a step that did not pass (still red in the named run)', () => {
  const r = judge({ run: run(12, SHA_B), steps: [unbuilt('J-x-01#2')] });
  assert.equal(r.ok, false);
  assert.equal(r.problems[0].step, 'J-x-01#3');
  assert.match(r.problems[0].why, /without a pass on main after run 10: it is failed in run 12/);
});

test('pass: removing a retired step (gone from journeys.json) is a note, not a refusal', () => {
  const r = judge(
    { run: run(12, SHA_B), steps: [unbuilt('J-x-01#2')] },
    { live: liveSteps([{ id: 'J-x-01', steps: [{ n: 1 }, { n: 2 }] }]) },
  );
  assert.equal(r.ok, true);
  assert.match(r.notes.join('\n'), /J-x-01#3 leaves the baseline as retired/);
});

test('pass: adding a never-passed step as unbuilt, and a note when it was absent in the base run', () => {
  const r = judge({ run: run(12, SHA_B), steps: [unbuilt('J-x-01#3'), unbuilt('J-x-01#4')] });
  assert.equal(r.ok, true);
  const r2 = judgeBaselineChange({
    base,
    head: { run: run(12, SHA_B), steps: [...base.steps.slice(1), unbuilt('J-x-01#9')] },
    live,
    headRunMeta: meta(12, SHA_B),
    runs,
    reports,
  });
  assert.match(r2.notes.join('\n'), /not seen before run 10 .*J-x-01#9/);
});

test('fail: a report gone in the range fails closed for an added unbuilt step', () => {
  const r = judge(
    { run: run(12, SHA_B), steps: [...base.steps.slice(1), unbuilt('J-x-01#4')] },
    { reports: new Map([...reports, [11, null]]) },
  );
  assert.equal(r.ok, false);
  assert.match(r.problems[0].why, /run 11 has no report/);
});

test('fail: what the base itself records of a pass before the runs read (notBaselined, a regression, lastPassedRun)', () => {
  // J-x-01#4 fails in every run read, so only the files show it passed before run 10.
  const withNb = { ...base, notBaselined: [{ step: 'J-x-01#4', money: true, lastPassedRun: 9 }] };
  const head = { run: base.run, steps: [...base.steps, unbuilt('J-x-01#4')] };
  const r = judgeBaselineChange({ base: withNb, head, live, runs: runs.slice(0, 1), reports });
  assert.match(r.problems[0].why, /notBaselined: it passed on main in run 9/);
  const asRegression = { ...base, steps: [...base.steps, { ...unbuilt('J-x-01#4'), state: 'regression', issue: 7 }] };
  const r2 = judgeBaselineChange({ base: asRegression, head, live, runs: runs.slice(0, 1), reports });
  assert.match(r2.problems[0].why, /turned from regression into unbuilt, but a regression entry passed on main before \(issue #7\)/);
  const r3 = judgeBaselineChange({
    base,
    head: { run: base.run, steps: [...base.steps, unbuilt('J-x-01#4', { lastPassedRun: 8 })] },
    live,
    runs: runs.slice(0, 1),
    reports,
  });
  assert.match(r3.problems[0].why, /its own entry says it passed on main in run 8/);
});

test('rule 1: the named run must be a finished, uncancelled run on main that GitHub matches', () => {
  const head = { run: run(12, SHA_B), steps: base.steps };
  assert.equal(judge(head).ok, true);
  for (const [over, why] of [
    [{ head_branch: 'feat/x' }, /not main/],
    [{ conclusion: 'cancelled' }, /was cancelled/],
    [{ status: 'in_progress' }, /has not finished/],
    [{ event: 'pull_request' }, /pull request run/],
    [{ head_sha: SHA_A }, /ran a{40}, not b{40}/],
    [{ path: '.github/workflows/ci.yml' }, /not a Real-app journeys run/],
  ]) {
    const r = judge(head, { headRunMeta: meta(12, SHA_B, over) });
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.match(r.problems[0].why, why);
  }
  assert.match(
    judge({ run: run(9, SHA_B), steps: base.steps }, { headRunMeta: meta(9, SHA_B) }).problems[0].why,
    /moves back from run 10 to run 9/,
  );
  assert.equal(namedRunProblem(run(12, SHA_B), undefined), "run 12 (id 1012) couldn't be read");
});

test('test ahead of code: a stricter test may list a step that passed before, never one whose stricter test passed', () => {
  const strict = unbuilt('J-x-01#1', { strengthenedBy: SHA_S, blocker: 'b', lane: 'L', lastPassedRun: 11, issue: 1 });
  const files = () => ['apps/customer/tests/real-app/J-x-01.pw.mjs'];
  // Runs 10 and 11 came before the stricter test; run 12 has it, and J-x-01#1 passed in all three.
  const before12 = (sha, n) => n === 12;
  const r = judge(
    { run: run(12, SHA_B), steps: [strict, unbuilt('J-x-01#2'), unbuilt('J-x-01#3')] },
    { contains: before12, commitFiles: files, onMain: () => true },
  );
  assert.equal(r.ok, false);
  assert.match(r.problems.at(-1).why, /passed on main in run 12/);
  // With run 12 red for it, the stricter test never passed: allowed.
  const reports2 = new Map([...reports, [12, states({ 'J-x-01#1': 'failed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed' })]]);
  const ok = judge(
    { run: run(12, SHA_B), steps: [strict, unbuilt('J-x-01#2'), unbuilt('J-x-01#3')] },
    { contains: before12, commitFiles: files, reports: reports2, onMain: () => true },
  );
  assert.deepEqual(ok.problems, []);
  // Missing fields, a short sha, a commit that doesn't touch the file, product code with no proof, an unread compare.
  const bad = (e, over = {}) =>
    judge(
      { run: run(12, SHA_B), steps: [e, unbuilt('J-x-01#2'), unbuilt('J-x-01#3')] },
      { contains: before12, commitFiles: files, reports: reports2, onMain: () => true, ...over },
    )
      .problems.map((p) => p.why)
      .join('\n');
  assert.match(bad({ ...strict, lane: undefined }), /without lane/);
  assert.match(bad({ ...strict, strengthenedBy: 'abc1234' }), /not a full sha/);
  assert.match(bad(strict, { commitFiles: () => ['apps/customer/tests/real-app/J-y-01.pw.mjs'] }), /doesn't change the step's file/);
  assert.match(
    bad(strict, { commitFiles: () => [...files(), 'services/svc-bank/src/a.ts'] }),
    /changes product code .*without a full priorTestProof/,
  );
  assert.match(bad(strict, { contains: () => undefined }), /couldn't be read/);
  assert.match(bad(strict, { commitFiles: () => undefined }), /files couldn't be read/);
  // The runbook: the commit must be on main. One only on a branch is in no run, so every pass would read as earlier.
  assert.match(bad(strict, { onMain: () => false, contains: () => false }), /which is not on main/);
  assert.match(bad(strict, { onMain: () => undefined }), /whether it is on main couldn't be read/);
});

test('a stricter TEST venue (project-state#4562): a step whose only passes came before the venue refused it may be listed', () => {
  // 7 Dec 2026: #14444 made the TEST venue refuse what the real Hyperliquid adapter refuses. It changed no journey file,
  // and product code beside the venue, so before #4562 the guard refused J-derivatives-07 #6 on both counts.
  const venueCommit = [`${TEST_VENUE}src/simulator.ts`, 'packages/venue-hyperliquid/src/refuses.ts'];
  const D7 = 'J-derivatives-07#6';
  const strict = unbuilt(D7, { strengthenedBy: SHA_S, blocker: 'b', lane: 'L', lastPassedRun: 11, money: true });
  const reports2 = new Map([...reports, [12, states({ [D7]: 'failed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed' })]]);
  const why = (e, over = {}) =>
    judge(
      { run: run(12, SHA_B), steps: [e, unbuilt('J-x-01#2'), unbuilt('J-x-01#3')] },
      { contains: (sha, n) => n === 12, commitFiles: () => venueCommit, reports: reports2, onMain: () => true, ...over },
    )
      .problems.map((p) => p.why)
      .join('\n');
  // Planted: without realVenueLacks, the old rule stands and refuses it.
  assert.match(why(strict), /doesn't change the step's file/);
  const venue = { ...strict, realVenueLacks: [14514] };
  assert.equal(why(venue), '');
  // Still refused: the venue's own pass after the commit, no issue named, a commit that leaves the venue alone, off main.
  const passed12 = new Map([...reports, [12, states({ [D7]: 'passed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed' })]]);
  assert.match(why(venue, { reports: passed12 }), /passed on main in run 12/);
  assert.match(why({ ...strict, realVenueLacks: [] }), /realVenueLacks names no issue number/);
  assert.match(why({ ...strict, realVenueLacks: ['#14514'] }), /realVenueLacks names no issue number/);
  assert.match(why(venue, { commitFiles: () => ['packages/venue-hyperliquid/src/refuses.ts'] }), /doesn't change the TEST venue/);
  assert.match(why(venue, { onMain: () => false, contains: () => false }), /which is not on main/);
  assert.match(why({ ...venue, lane: undefined }), /without lane/);
  // The decision names four steps and no other: any other step after a stricter venue is refused.
  assert.deepEqual(VENUE_STEPS, ['J-derivatives-07#6', 'J-derivatives-07#7', 'J-derivatives-27#9', 'J-derivatives-27#10']);
  const reports3 = new Map([...reports, [12, states({ 'J-x-01#1': 'failed', 'J-x-01#2': 'failed', 'J-x-01#3': 'failed' })]]);
  assert.match(why({ ...venue, step: 'J-x-01#1' }, { reports: reports3 }), /names only J-derivatives-07#6/);
});

test('runs read for an entry added after a stricter test start at that commit; any other change reads every run', () => {
  const at = (n, created_at) => ({ number: n, id: n, head_sha: SHA_A, created_at });
  const list = [at(10, '2026-12-06T10:00:00Z'), at(11, '2026-12-07T08:00:00Z'), at(12, '2026-12-07T09:00:00Z'), at(13, undefined)];
  const strict = unbuilt('J-x-01#1', { strengthenedBy: SHA_S });
  const head = { run: base.run, steps: [...base.steps, strict] };
  const date = () => '2026-12-07T08:21:48Z';
  // Run 13's date is unknown, so it is read.
  assert.deepEqual(
    runsToRead(list, base, head, date).map((r) => r.number),
    [12, 13],
  );
  // Planted: an added entry with no strengthenedBy, or a date that can't be read, reads every run.
  assert.deepEqual(runsToRead(list, base, { ...head, steps: [...head.steps, unbuilt('J-x-01#4')] }, date).length, 4);
  assert.deepEqual(runsToRead(list, base, head, () => undefined).length, 4);
  // Nothing added as unbuilt: every run, as before.
  assert.deepEqual(runsToRead(list, base, base, date).length, 4);
});

test('an unbuilt entry added with the run unchanged is judged against every run to the newest, not the named run alone', () => {
  const head = { run: base.run, steps: [...base.steps, unbuilt('J-x-01#2b')] };
  const range = runRange(base, head);
  assert.equal(range.from, 10);
  assert.equal(range.to, Infinity);
  // A step that failed in the named run but passed in a later run on main is refused.
  const later = new Map([...reports, [11, states({ ...Object.fromEntries(reports.get(11)), 'J-x-01#4': 'passed' })]]);
  const added = { run: base.run, steps: [...base.steps, unbuilt('J-x-01#4')] };
  const inRange = (h) => runs.filter((x) => x.number >= runRange(base, h).from && x.number <= runRange(base, h).to);
  assert.deepEqual(
    inRange(added).map((x) => x.number),
    [10, 11, 12],
  );
  const r = judgeBaselineChange({ base, head: added, live, runs: inRange(added), reports: later });
  assert.equal(r.ok, false);
  assert.match(r.problems[0].why, /passed on main in run 11/);
  // A change that adds nothing as unbuilt reads only from the base's run to the head's.
  assert.deepEqual(runRange(base, { run: run(12, SHA_B), steps: [unbuilt('J-x-01#3')] }), { from: 10, to: 12, addsUnbuilt: false });
});

test("the runs list reads back past GitHub's 1,000-run cap, one day at a time, and fails closed where it cannot", () => {
  // GitHub as it answers: newest first, a filtered list stops after 1,000 runs (10 pages of 100), created=<day> filters.
  const github = (runs) => (args) => {
    const url = new URL(`https://x/${args[1]}`);
    const day = url.searchParams.get('created');
    const page = Number(url.searchParams.get('page'));
    const got = runs.filter((r) => !day || r.created_at.startsWith(day)).sort((a, b) => b.run_number - a.run_number);
    const capped = got.slice(0, 1000);
    return { status: 0, stdout: JSON.stringify({ workflow_runs: capped.slice((page - 1) * 100, page * 100) }) };
  };
  const now = new Date('2026-11-22T03:00:00Z');
  const run = (n, day, extra = {}) => ({
    run_number: n,
    id: n,
    head_sha: SHA_A,
    head_branch: 'main',
    event: 'push',
    conclusion: 'success',
    created_at: `${day}T12:00:00Z`,
    ...extra,
  });
  const dayOf = (back) => new Date(Date.UTC(2026, 10, 22 - back)).toISOString().slice(0, 10);
  // 1,500 runs over ten days, 150 a day: run 1 is ten days back, as run 1719 was on 22 Nov 2026 (project-state#3692).
  const many = Array.from({ length: 1500 }, (_, i) => run(i + 1, dayOf(9 - Math.floor(i / 150))));
  many[4] = run(5, many[4].created_at.slice(0, 10), { conclusion: 'cancelled' });
  many[5] = run(6, many[5].created_at.slice(0, 10), { event: 'pull_request' });
  const got = listRuns(github(many), 'o/r', 3, Infinity, { now }).map((r) => r.number);
  assert.equal(got.length, 1500 - 2 - 2);
  assert.deepEqual(got.slice(0, 3), [3, 4, 7]);
  assert.equal(got.at(-1), 1500);
  assert.deepEqual(
    listRuns(github(many), 'o/r', 1400, 1450, { now }).map((r) => r.number),
    Array.from({ length: 51 }, (_, i) => 1400 + i),
  );
  // A day at the cap can't be read whole.
  const crowded = Array.from({ length: 1000 }, (_, i) => run(i + 1, dayOf(0)));
  assert.throws(() => listRuns(github(crowded), 'o/r', 1, Infinity, { now }), /can't be read whole/);
  // A base run older than the days read fails closed.
  assert.throws(() => listRuns(github(many), 'o/r', 1, Infinity, { now, maxDays: 5 }), /more than 5 days of runs back/);
  // A base run that is not on the list at all fails closed, never reads as the whole range.
  assert.throws(() => listRuns(github([]), 'o/r', 1, Infinity, { now, maxDays: 3 }), /more than 3 days/);
});

test('product code matches the runbook definition', () => {
  assert.equal(isProductCode('services/svc-bank/src/a.ts'), true);
  assert.equal(isProductCode('apps/customer/tests/real-app/J-x-01.pw.mjs'), false);
  assert.equal(isProductCode('packages/x/src/a.test.ts'), false);
  assert.equal(isProductCode('tooling/scripts/a.mjs'), false);
});

test('liveSteps leaves deferred journeys and steps out', () => {
  const s = liveSteps([
    { id: 'J-a-01', steps: [{ n: 1 }, { n: 2, deferred: true }] },
    { id: 'J-b-01', deferred: true, steps: [{ n: 1 }] },
  ]);
  assert.deepEqual([...s], ['J-a-01#1']);
});

test('needs no history: only money or why changed (the guard passes without listing runs)', () => {
  const base = { run: run(1719, SHA_A), steps: [unbuilt('J-x-01#1', { money: false, why: 'a' })] };
  assert.equal(needsHistory(base, { ...base, steps: [unbuilt('J-x-01#1', { money: true, why: 'b' })] }), false);
});

test('needs history (planted): a state, a step, the run or any other field changes with the money flag', () => {
  const base = { run: run(1719, SHA_A), steps: [unbuilt('J-x-01#1', { money: false })] };
  const flip = unbuilt('J-x-01#1', { money: true });
  assert.equal(needsHistory(base, { ...base, steps: [{ ...flip, state: 'regression' }] }), true);
  assert.equal(needsHistory(base, { ...base, steps: [flip, unbuilt('J-x-01#2')] }), true);
  assert.equal(needsHistory(base, { ...base, steps: [] }), true);
  assert.equal(needsHistory(base, { run: run(1720, SHA_B), steps: [flip] }), true);
  assert.equal(needsHistory(base, { ...base, steps: [{ ...flip, strengthenedBy: SHA_S }] }), true);
  assert.equal(needsHistory(base, { ...base, note: 'x', steps: [flip] }), true);
});

test('planted, the #14444 replay: a stricter TEST venue lands in the same pull request as its four unbuilt entries (strengthenedIn)', () => {
  // 7 Dec 2026: #14444 made the TEST venue refuse what Hyperliquid refuses, and the four steps project-state decision PR
  // #4573 names went red with it. Landed alone it turned main red; its entries first would read "passed on main". Here
  // the venue change and the entries are one pull request, #14444 itself, and every pass on main came before it.
  const pr = 14444;
  // #14444 as it would land under this rule: the adapter's list (product code) first, alone and green; then the TEST
  // venue's strict mode, the stack's switch for it and the four entries, in one pull request.
  const files = [`${TEST_VENUE}src/simulator.ts`, 'tooling/scripts/local-test-venue.mjs', 'docs/runbooks/journey-baseline.json'];
  const entry = (step) =>
    unbuilt(step, {
      strengthenedIn: pr,
      realVenueLacks: [14514, 14474],
      blocker: 'intafaced#14514',
      lane: 'L',
      lastPassedRun: 12,
      money: true,
    });
  const passedAll = new Map([...reports, [12, states(Object.fromEntries([...VENUE_STEPS, 'J-x-01#1'].map((k) => [k, 'passed'])))]]);
  const go = (steps, over = {}) =>
    judge(
      { run: run(12, SHA_B), steps: [...base.steps, ...steps] },
      { reports: passedAll, pull: { number: pr, files }, onMain: () => false, contains: () => false, ...over },
    );
  const ok = go(VENUE_STEPS.map(entry));
  assert.deepEqual(ok.problems, []);
  assert.equal(ok.ok, true);
  // No run read for them: every pass on main is from before a change that isn't merged.
  const why = (steps, over) =>
    go(steps, over)
      .problems.map((p) => `${p.step}: ${p.why}`)
      .join('\n');
  // Planted: another pull request's number, an unreadable pull request, both fields, or none.
  assert.match(
    why([entry('J-derivatives-07#6')], { pull: { number: 14655, files } }),
    /strengthenedIn #14444, but this is pull request #14655/,
  );
  assert.match(why([entry('J-derivatives-07#6')], { pull: null }), /which pull request this is couldn't be read/);
  assert.match(why([{ ...entry('J-derivatives-07#6'), strengthenedBy: SHA_S }]), /names both strengthenedBy and strengthenedIn/);
  const { strengthenedIn, ...bare } = entry('J-derivatives-07#6');
  assert.equal(strengthenedIn, pr);
  assert.match(why([bare]), /passed on main in run 12/);
  // Planted: every rule of a stricter test still holds on the pull request's own files.
  assert.match(
    why([entry('J-derivatives-07#6')], { pull: { number: pr, files: ['packages/venue-hyperliquid/src/refuses.ts'] } }),
    /doesn't change the TEST venue/,
  );
  assert.match(why([entry('J-derivatives-07#6')], { pull: { number: pr, files: undefined } }), /files couldn't be read/);
  assert.match(why([{ ...entry('J-derivatives-07#6'), blocker: undefined }]), /without blocker/);
  assert.match(why([{ ...entry('J-x-01#1') }]), /names only J-derivatives-07#6/);
  // Planted (CI review on 8c4391f53d): product code beside the stricter test is refused, venue or not, whatever proof the
  // entry names, so a red the pull request lists can't be a break it carries.
  assert.match(
    why([entry('J-derivatives-07#6')], { pull: { number: pr, files: [...files, 'packages/venue-hyperliquid/src/refuses.ts'] } }),
    /changes product code beside the TEST venue \(packages\/venue-hyperliquid\/src\/refuses\.ts\).*land the product change first/,
  );
  const own = unbuilt('J-x-01#1', { strengthenedIn: pr, blocker: 'b', lane: 'L', lastPassedRun: 12 });
  assert.match(why([own], { pull: { number: pr, files: ['services/svc-bank/src/a.ts'] } }), /doesn't change the step's file/);
  const proof = { mainSha: SHA_A, command: 'x', log: 'y' };
  assert.match(
    why([{ ...own, priorTestProof: proof }], {
      pull: { number: pr, files: ['apps/customer/tests/real-app/J-x-01.pw.mjs', 'services/svc-bank/src/a.ts'] },
    }),
    /changes product code \(services\/svc-bank\/src\/a\.ts\).*land the product change first/,
  );
  assert.equal(why([own], { pull: { number: pr, files: ['apps/customer/tests/real-app/J-x-01.pw.mjs'] } }), '');
});

test("runsToRead: entries that all name strengthenedIn read only the baseline's named run", () => {
  const at = (n) => ({ number: n, id: n, head_sha: SHA_A, created_at: '2026-12-07T08:00:00Z' });
  const list = [at(10), at(11), at(12)];
  const head = { run: run(12, SHA_B), steps: [...base.steps, unbuilt('J-x-01#1', { strengthenedIn: 1 })] };
  assert.deepEqual(
    runsToRead(list, base, head, () => undefined).map((r) => r.number),
    [12],
  );
  // One entry without it still reads every run.
  assert.equal(runsToRead(list, base, { ...head, steps: [...head.steps, unbuilt('J-x-01#4')] }, () => undefined).length, 3);
});
