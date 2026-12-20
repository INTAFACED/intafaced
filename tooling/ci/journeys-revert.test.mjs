import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { moneyGuardAt } from './journey-verdict.mjs';
import {
  client,
  REAL_APP,
  RECORD_MARK,
  REFRESH_MAX,
  REVOKE_PROBES,
  afterRevoke,
  backNotes,
  confirmNotes,
  splitByResult,
  bisectTitle,
  breakIssueNotes,
  earlyJob,
  commitReaches,
  isAutoRevert,
  coveredSteps,
  culpritOf,
  endedShards,
  failingSteps,
  failingText,
  breakTitle,
  confirmRepair,
  newestMainRun,
  repairSteps,
  joinReports,
  journeyFilesChanged,
  journeyFilesOf,
  journeysOf,
  leftOutSteps,
  narrow,
  outrightFailures,
  parseRecord,
  parseSettle,
  parseSteps,
  recoveryComment,
  recoveryRecord,
  redRunOf,
  refreshWhy,
  refuseRevert,
  refusedAfterRevoke,
  revertBody,
  revertBranch,
  revertForRun,
  revertMergePull,
  revertSteps,
  revertTitle,
  settleNotes,
  settledFor,
  shardOf,
  spentWhy,
  isCiRevert,
  ciBack,
  checkRevertKind,
  subjectPr,
} from './journeys-revert.mjs';
import * as revert from './journeys-revert.mjs';

test('journeys-revert: steps, culprits, reverts, issues and records', () => {
  const eq = (got, want, m) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${m}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  };
  const spec = (title, ...statuses) => ({ title, file: 'J-a-01.pw.mjs', tests: statuses.map((status) => ({ status })) });
  const report = (...specs) => ({ suites: [{ title: 'J-a-01.pw.mjs', file: 'J-a-01.pw.mjs', specs }] });
  const pass = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'expected'));
  const red = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'unexpected'));
  const flaky = report(spec('J-a-01 #1 x', 'expected'), spec('J-a-01 #2 y', 'flaky'));
  eq([...outrightFailures(red)], [['J-a-01#2', 'J-a-01.pw.mjs']], 'an unexpected test fails its step outright, with its file');
  eq([...outrightFailures(flaky)], [], 'a pass on the retry is not an outright failure');
  eq(revertSteps(pass, red), ['J-a-01#2'], 'passed, then failed outright: revert at once');
  eq(revertSteps(pass, flaky), [], 'planted fault: a pass on the retry reverts nothing (the verdict sets it aside)');
  eq(revertSteps(pass, pass), [], 'known-good: green runs revert nothing');
  eq(revertSteps(red, red), [], 'a step already red started its revert a run ago, so it never starts another');
  {
    const at = (j, specs) => ({ suites: [{ title: `${j}.pw.mjs`, file: `${j}.pw.mjs`, specs }] });
    const s = (title, status) => ({ title, file: title.split(' ')[0] + '.pw.mjs', tests: [{ status }] });
    const before = at('J-algo-dev-03', [s('J-algo-dev-03 #1 x', 'expected')]);
    const after = joinReports([
      before,
      at('J-algo-dev-04', [s('J-algo-dev-04 #1 a', 'expected'), s('J-algo-dev-04 #3 c', 'unexpected'), s('J-algo-dev-04 #4 d', 'flaky')]),
    ]);
    const added = journeyFilesChanged([
      { filename: 'apps/customer/tests/real-app/J-algo-dev-04.pw.mjs', status: 'added' },
      { filename: 'apps/customer/src/x.ts', status: 'modified' },
      { filename: 'apps/customer/tests/real-app/J-old.pw.mjs', status: 'removed' },
    ]);
    eq([...added], ['J-algo-dev-04.pw.mjs'], 'the journey files a compare added or changed, not one it removed');
    eq(revertSteps(before, after, added), ['J-algo-dev-04#3'], 'a step new to main that fails outright on its first run is reverted');
    eq(
      revertSteps(before, after, new Set(['J-other.pw.mjs'])),
      [],
      'a step that never passed, in a file no commit between touched, is not',
    );
    eq(revertSteps(before, after, null), [], 'no compare read: only a step that passed before counts');
    const list = leftOutSteps(
      'J-agents-18.pw.mjs › J-agents-18 #5 opens the Launch, Risk and Compliance, and Growth agent pages: run history\n' +
        'J-x-01.pw.mjs › a describe › J-x-01 #12 y\n\nnot a step line\n',
    );
    eq([...list], ['J-agents-18#5', 'J-x-01#12'], 'the leave-out list names its steps by key, describe titles and all');
    const ag18 = (specs) => ({ suites: [{ title: 'J-agents-18.pw.mjs', file: 'J-agents-18.pw.mjs', specs }] });
    const prev18 = ag18([s('J-agents-18 #3 c', 'unexpected'), s('J-agents-18 #4 d', 'expected')]);
    const now18 = ag18([s('J-agents-18 #3 c', 'unexpected'), s('J-agents-18 #4 d', 'expected'), s('J-agents-18 #5 e', 'unexpected')]);
    const touched = new Set(['J-agents-18.pw.mjs']);
    eq(revertSteps(prev18, now18, touched, list), [], 'a step the run before left out counts as red there: no revert');
    eq(revertSteps(prev18, now18, touched), ['J-agents-18#5'], 'planted fault: without the list it reads as new and starts');
    eq(
      revertSteps(ag18([s('J-agents-18 #3 c', 'unexpected'), s('J-agents-18 #5 e', 'expected')]), now18, touched, list),
      ['J-agents-18#5'],
      'a step that passed in the run before still starts, whatever the list says',
    );
    const wasRed = joinReports([before, at('J-algo-dev-04', [s('J-algo-dev-04 #3 c', 'unexpected')])]);
    eq(revertSteps(wasRed, after, added), [], 'a step already red in the run before started its revert then');
    eq(
      commitReaches(['apps/customer/tests/real-app/J-algo-dev-04.pw.mjs'], ['J-algo-dev-04.pw.mjs'], null, () => true).reaches,
      true,
      'the merge that added the journey file reaches it, so the probe runs on it',
    );
  }
  eq(parseSteps('J-a-01#2, J-a-01#10 J-a-01#2'), ['J-a-01#2', 'J-a-01#10'], 'steps parse, dedupe, numeric order');
  let threw = false;
  try {
    parseSteps('J-a-01#2;rm -rf /');
  } catch {
    threw = true;
  }
  eq(threw, true, 'a malformed step input is refused');
  const A = 'a'.repeat(40);
  const B = 'b'.repeat(40);
  const C = 'c'.repeat(40);
  eq(narrow([], () => ({})).none.startsWith('no commit'), true, 'no commit: nothing blamed');
  eq(narrow([A], () => ({ reaches: true, why: 'x' })).probe, [A], 'one commit that can reach the journey is probed, never blamed unproven');
  eq(
    narrow([A], () => ({ reaches: false, why: 'x' })).none?.startsWith('no commit in the range'),
    true,
    'one commit that cannot is blamed for nothing',
  );
  const reach = { [A]: { reaches: false, why: 'none' }, [B]: { reaches: true, why: 'x' }, [C]: { reaches: false, why: 'none' } };
  eq(narrow([A, B, C], (s) => reach[s]).probe, [B], 'the one commit of several that can reach the journey is probed');
  eq(narrow([A, B, C], () => ({ reaches: false, why: '' })).none?.startsWith('no commit in the range'), true, 'none can reach');
  eq(narrow([A, B, C], () => ({ reaches: true, why: '' })).probe, [A, B, C], 'several can reach: probe');
  const atHead = () => true;
  eq(commitReaches(['tooling/ci/gates.mjs'], ['J-a-01.pw.mjs'], null, atHead).reaches, false, 'a CI-only commit cannot reach a journey');
  eq(commitReaches(['services/svc-x/src/a.ts'], ['J-a-01.pw.mjs'], null, atHead).reaches, true, 'product code without a map reaches all');
  eq(commitReaches([`${REAL_APP}J-a-01.pw.mjs`], ['J-a-01.pw.mjs'], null, atHead).reaches, true, "a failing journey's own file reaches it");
  eq(commitReaches([`${REAL_APP}J-b-02.pw.mjs`], ['J-a-01.pw.mjs'], null, atHead).reaches, false, "another journey's file does not");
  eq(subjectPr('feat: x (#7602)'), 7602, 'squash subject names its pull request');
  eq(subjectPr('feat: x'), null, 'no number');
  const ok = { subject: 'feat: x (#1)', parents: 1, files: ['apps/x.ts'], pr: { number: 1, head: { ref: 'feat/x' } } };
  eq(refuseRevert(ok), null, 'a squash commit reverts');
  eq(refuseRevert({ ...ok, subject: 'Revert "feat: x" (#2)' }) !== null, true, 'never revert a revert (subject)');
  eq(refuseRevert({ ...ok, pr: { number: 2, head: { ref: 'revert/auto-abc' } } }) !== null, true, 'never revert a revert (branch)');
  eq(refuseRevert({ ...ok, parents: 2 }) !== null, true, 'a merge commit is not reverted');
  eq(refuseRevert({ ...ok, files: ['.github/workflows/ci.yml'] }) !== null, true, 'a workflow change is not reverted by the App');
  eq(revertBranch(A), 'revert/auto-aaaaaaaaaa', 'branch name');
  eq(
    revertTitle({ prNumber: 7, sha: A, files: ['apps/x.ts'], redRun: 9 }),
    'Revert #7, which turned the Real-app journeys red (run 9)',
    'title',
  );
  eq(
    revertTitle({ prNumber: 7, sha: A, files: ['tooling/ci/gates.mjs'], redRun: 9 }).startsWith('ci: revert #7'),
    true,
    'a gate revert says ci:',
  );
  eq(/J-[a-z]/.test(revertTitle({ prNumber: 7, sha: A, files: [], redRun: 9 })), false, 'no journey step in the title');
  const body = revertBody({ repo: 'o/r', sha: A, subject: 's (#7)', prNumber: 7, redRun: 9, steps: ['J-a-01#2'], base: 'main' });
  eq(
    ['actions/runs/9', '`J-a-01 #2`', '#7'].every((t) => body.includes(t)),
    true,
    'body names the red run, the steps and the culprit',
  );
  eq(
    revertTitle({ prNumber: 7, sha: A, files: ['apps/x.ts'], redRun: 9, kind: 'ci' }),
    "Revert #7, which turned main's CI red (run 9)",
    'a CI revert title',
  );
  const ciText = failingText({ kind: 'ci', tests: ['tooling/ci/journey-reach-map.test.mjs'], jobs: ['Doctrine gates'] });
  eq(ciText, '`tooling/ci/journey-reach-map.test.mjs`, the Doctrine gates job', 'a CI red names its files and jobs');
  const ciBody = revertBody({ repo: 'o/r', sha: A, subject: 's (#7)', prNumber: 7, redRun: 9, steps: [], base: 'main', failing: ciText });
  eq(
    ['actions/runs/9', 'the Doctrine gates job', '#7'].every((t) => ciBody.includes(t)),
    true,
    'a CI body names the run, the job and the culprit',
  );
  eq(failingText({ kind: 'journeys', steps: ['J-a-01#2'] }), '`J-a-01 #2`', 'a journeys red names its steps');
  eq(journeysOf(['J-a-01#2', 'J-a-01#3', 'J-b-02#1']), ['J-a-01', 'J-b-02'], 'each failing journey once, in order');
  const linked = breakIssueNotes({ steps: ['J-a-01#2', 'J-a-01#3'], revertUrl: 'https://github.com/o/r/pull/9', redRunUrl: 'u' });
  eq(
    linked.map((n) => [n.title, n.labels]),
    [['Journey broken on main: J-a-01', ['regression']]],
    "a revert notes the journey's one issue as a regression",
  );
  eq(linked[0].body.includes('https://github.com/o/r/pull/9'), true, 'the note links the revert');
  eq(linked[0].opens, true, 'a traced red opens its journey issue when main trust has not yet');
  eq(linked[0].body.includes('<!-- steps: J-a-01#2, J-a-01#3 -->'), true, 'the opened issue names its steps, so main trust can close it');
  const untraced = breakIssueNotes({ steps: ['J-b-02#1'], reason: 'no commit between them can reach J-b-02', redRunUrl: 'u' });
  eq(
    untraced.map((n) => n.labels),
    [['main-unknown-red']],
    'a red traced to no single merge is main-unknown-red',
  );
  eq(untraced[0].body.includes('no commit between them can reach J-b-02'), true, 'the note says why');
  eq(untraced[0].opens, false, 'an untraced red opens no issue: main-unknown-red stops every builder');
  const rpr = (over = {}) => ({
    number: 8138,
    draft: false,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-2481c93533', sha: 'c'.repeat(40), repo: { full_name: 'o/r' } },
    ...over,
  });
  const rrun = (over = {}) => ({
    id: 1,
    run_number: 9,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'failure',
    run_started_at: '2026-11-12T16:00:00Z',
    ...over,
  });
  const rruns = (ci = {}, review = {}) => ({
    'ci.yml': [rrun(ci)],
    'ci-review.yml': [rrun({ id: 2, event: 'pull_request_target', conclusion: 'success', ...review })],
  });
  const at = { repo: 'o/r', mainAt: Date.parse('2026-11-13T00:51:39Z'), rebased: 0 };
  eq(refreshWhy(rpr(), { ...at, runs: rruns() }).refresh, true, "#8138: its CI red before main's head: rebased");
  eq(
    refreshWhy(rpr(), { ...at, runs: rruns({ conclusion: 'success' }, { conclusion: 'failure' }) }).refresh,
    true,
    'a red CI review alone: rebased',
  );
  eq(refreshWhy(rpr(), { ...at, runs: rruns({ conclusion: 'success' }) }).refresh, false, 'every check green: left');
  eq(
    refreshWhy(rpr(), { ...at, runs: rruns({ run_started_at: '2026-11-13T01:00:00Z' }) }).refresh,
    false,
    "red after main's head: once per merge",
  );
  eq(
    refreshWhy(rpr(), { ...at, runs: rruns({}, { status: 'in_progress', conclusion: null }) }).refresh,
    false,
    'a check still going: left',
  );
  eq(refreshWhy(rpr(), { ...at, runs: rruns(), rebased: REFRESH_MAX }).refresh, false, 'bounded: REFRESH_MAX rebases');
  eq(
    refreshWhy(rpr({ user: { login: 'ZenYoda3', type: 'User' } }), { ...at, runs: rruns() }).refresh,
    false,
    "a person's pull request: never",
  );
  eq(refreshWhy(rpr({ head: { ...rpr().head, repo: { full_name: 'x/y' } } }), { ...at, runs: rruns() }).refresh, false, 'a fork: never');
  eq(refreshWhy(rpr({ head: { ...rpr().head, ref: 'fix/x' } }), { ...at, runs: rruns() }).refresh, false, 'another branch: never');
  eq(refreshWhy(rpr({ draft: true }), { ...at, runs: rruns() }).refresh, false, 'a draft: never');
  eq(
    refreshWhy(rpr(), { ...at, runs: { 'ci.yml': [rrun(), rrun({ id: 3, run_number: 10, conclusion: 'success' })], 'ci-review.yml': [] } })
      .refresh,
    false,
    'the newest run decides',
  );
  const updated = { ...at, runs: rruns({ run_started_at: '2026-11-13T01:00:00Z' }), commits: 2 };
  const merged = refreshWhy(rpr(), updated);
  eq(merged.refresh, true, '#11548: a merge of main on the branch: rebased back to its one commit');
  eq(merged.why, 'it holds 2 commits, not its one revert', 'says why');
  eq(refreshWhy(rpr(), { ...updated, runs: rruns({ conclusion: 'success' }) }).refresh, true, 'even with every check green');
  eq(refreshWhy(rpr(), { ...updated, commits: 1 }).refresh, false, 'its one commit, checks after main: left');
  eq(refreshWhy(rpr(), { ...updated, rebased: REFRESH_MAX }).refresh, false, 'still bounded by REFRESH_MAX');
  eq(refreshWhy(rpr({ user: { login: 'ZenYoda3', type: 'User' } }), updated).refresh, false, "a person's pull request: never");
  const conflicted = breakIssueNotes({ steps: ['J-c-03#4'], conflict: '#7 (`abcdef0123`)', redRunUrl: 'u' });
  eq(
    conflicted.map((n) => [n.labels, n.opens]),
    [[['regression'], true]],
    "a revert that conflicts: the journey's issue is a regression, opened",
  );
  eq(
    conflicted[0].body.includes('#7') && conflicted[0].body.includes('conflicts') && !conflicted[0].body.includes('revert it by hand'),
    true,
    'it names the culprit and the conflict',
  );
  eq(conflicted[0].body.includes('<!-- steps: J-c-03#4 -->'), true, 'the issue names its steps, so main trust can close it');
  eq(
    [shardOf('Journeys (shard 17 of 32)'), shardOf('real-app-journeys-shard-3'), shardOf('Journeys revert'), shardOf('real-app-journeys')],
    [17, 3, null, null],
    'shard numbers',
  );
  eq(
    joinReports([report(spec('J-a-01 #1 x', 'expected')), report(spec('J-a-01 #2 y', 'unexpected'))]).suites.length,
    2,
    'shard reports join',
  );
  eq(revertSteps(pass, joinReports([red])), ['J-a-01#2'], "a shard's report alone starts the revert");
  eq(bisectTitle(A, ['J-a-01#2', 'J-b-02#1']), `Main bisect ${A} J-a-01#2,J-b-02#1`, 'the run name');
  eq(
    [...coveredSteps([bisectTitle(A, ['J-a-01#2']), bisectTitle(B, ['J-c-03#1']), 'Main bisect', null], A)],
    ['J-a-01#2'],
    "only that commit's started steps",
  );
  eq(
    endedShards(
      [
        { name: 'Journeys (shard 1 of 2)', status: 'completed' },
        { name: 'Journeys (shard 2 of 2)', status: 'in_progress' },
        { name: 'What this run runs', status: 'completed' },
      ],
      new Set(),
    ).map((j) => j.shard),
    [1],
    'only shard jobs that ended',
  );
  eq(endedShards([{ name: 'Journeys (shard 1 of 2)', status: 'completed' }], new Set([1])), [], 'a shard is read once');
  eq(
    revertMergePull('Revert #7929, which turned the Real-app journeys red (run 42970678172) (#7936)'),
    7936,
    "the revert's own pull request",
  );
  eq(revertMergePull('ci: revert #7, which turned the Real-app journeys red (run 9) (#8)'), 8, 'a gate revert');
  eq(
    [
      revertMergePull('Revert #7929, which turned the Real-app journeys red (run 1)'),
      revertMergePull('Revert "x" (#5)'),
      revertMergePull("Revert #7, which turned main's CI red (run 9) (#8)"),
    ],
    [null, null, null],
    'anything else is not one',
  );
  eq(failingSteps('x\n- Failing: `J-home-ia-07 #4`, `J-a-01 #12`\n- Culprit: #1'), ['J-home-ia-07#4', 'J-a-01#12'], 'the failing steps');
  eq(
    journeyFilesOf(['J-a-01#2'], ['J-a-01.pw.mjs', 'J-a-01-lookup.pw.mjs', 'J-a-010.pw.mjs', 'J-a-02.pw.mjs']),
    ['J-a-01-lookup.pw.mjs', 'J-a-01.pw.mjs'],
    "the journey's own files",
  );
  const backed = backNotes({ steps: ['J-a-01#2'], back: true, sha: A, runUrl: 'u' });
  eq(
    [backed[0].title, backed[0].labels, backed[0].opens, /the break is back/.test(backed[0].body)],
    ['Journey broken on main: J-a-01', [], false, true],
    'back: a comment, no label, no new issue',
  );
  eq(/not back/.test(backNotes({ steps: ['J-a-01#2'], back: false, sha: A, runUrl: 'u' })[0].body), true, 'still red says so');
  eq(
    /did not finish/.test(backNotes({ steps: ['J-a-01#2'], back: null, sha: A, runUrl: 'u' })[0].body),
    true,
    'a run that broke says nothing',
  );
  const mixed = ['J-cex-spot-15#1', 'J-copy-bots-otc-06#1', 'J-copy-bots-otc-24#9'];
  const noted = confirmNotes({ steps: mixed, back: false, failing: 'J-copy-bots-otc-06#1,J-copy-bots-otc-24#9', sha: A, runUrl: 'u' });
  eq(
    noted.map((n) => [n.title, /pass again/.test(n.body), /still fail/.test(n.body)]),
    [
      ['Journey broken on main: J-cex-spot-15', true, false],
      ['Journey broken on main: J-copy-bots-otc-06', false, true],
      ['Journey broken on main: J-copy-bots-otc-24', false, true],
    ],
    "a mixed confirm run: the passing step's issue hears pass again, the failing ones still fail",
  );
  eq(
    confirmNotes({ steps: mixed, back: false, sha: A, runUrl: 'u' }).every((n) => /still fail/.test(n.body)),
    true,
    'no FAILING (an older probe): every step takes the run result, as before',
  );
  eq(
    [
      splitByResult({ steps: mixed, back: null, failing: 'J-cex-spot-15#1' }),
      splitByResult({ steps: mixed, back: true, failing: '' }),
      splitByResult({ steps: mixed, back: false, failing: 'J-other-01#1' }),
    ],
    [
      { pass: [], fail: [], unfinished: mixed },
      { pass: mixed, fail: [], unfinished: [] },
      { pass: [], fail: mixed, unfinished: [] },
    ],
    'a run that did not finish says nothing; a green run passes all; a FAILING naming none of the steps counts the run',
  );
  eq(
    splitByResult({ steps: mixed, back: false, failing: 'J-copy-bots-otc-06#1' }),
    { pass: ['J-cex-spot-15#1', 'J-copy-bots-otc-24#9'], fail: ['J-copy-bots-otc-06#1'], unfinished: [] },
    'settle: the passing steps take the flaky path, the failing one the regression path',
  );
  const settle = (back) =>
    settleNotes({
      steps: ['J-a-01#2', 'J-a-01#3', 'J-b-01#1'],
      back,
      sha: A,
      runUrl: 'u',
      redRunUrl: 'https://x/actions/runs/42',
      at: 't',
    });
  const passed = settle(true);
  const settled = settleNotes({
    steps: ['J-a-01#2', 'J-b-01#1', 'J-c-01#1'],
    back: true,
    sha: A,
    runUrl: 'u',
    redRunUrl: 'https://x/actions/runs/42',
    at: 't',
    money: { 'J-a-01#2': true, 'J-b-01#1': false },
  });
  const marked = settled.map((n) => /<!-- money-flaky: (\S+) -->/.exec(n.body)?.[1] ?? null);
  eq(
    marked,
    ['J-a-01#2', null, 'J-c-01#1'],
    'a money step (or one the guard does not know) is marked money-flaky; a non-money step is not',
  );
  eq(
    settled.map((n) => /failure screenshot.*write the cause/i.test(n.body)),
    [true, false, true],
    'settled flaky money steps tell the builder to read the failure screenshot and write the cause; non-money steps do not',
  );
  const guard = moneyGuardAt('.');
  eq(guard['J-cex-spot-01#8'], true, "the guard at this checkout calls J-cex-spot-01 #8 money, as main's verdict did");
  const real = settleNotes({ steps: ['J-cex-spot-01#8'], back: true, sha: A, runUrl: 'u', redRunUrl: 'r', at: 't', money: guard })[0].body;
  eq(real.includes('<!-- money-flaky: J-cex-spot-01#8 -->'), true, "#8379's step, settled flaky, opens marked money-flaky");
  eq(
    /failure screenshot.*write the cause/i.test(real),
    true,
    'a real money step settled flaky tells the builder to read the failure screenshot and write the cause',
  );
  eq(
    passed.map((n) => [n.title, n.labels, n.opens]),
    [
      ['Flaky step on main: J-a-01 #2', ['flaky'], true],
      ['Flaky step on main: J-a-01 #3', ['flaky'], true],
      ['Flaky step on main: J-b-01 #1', ['flaky'], true],
    ],
    'passes alone: one flaky issue per step, no break issue',
  );
  eq(
    passed.some((n) => n.labels.includes('regression')),
    false,
    'planted fault: a pass alone never opens a regression',
  );
  eq(
    parseSettle(passed[0].body),
    { v: 1, steps: ['J-a-01#2'], red_run: 42, sha: A, run: 'u', result: 'pass', at: 't' },
    'the settle record reads back',
  );
  const failed = settle(false);
  eq(
    failed.map((n) => [n.title, n.labels, n.opens, /<!-- steps: ([^>]*) -->/.exec(n.body)?.[1]]),
    [
      ['Journey broken on main: J-a-01', ['regression'], true, 'J-a-01#2, J-a-01#3'],
      ['Journey broken on main: J-b-01', ['regression'], true, 'J-b-01#1'],
    ],
    'fails again alone: one regression issue per journey at once, naming the steps Main trust closes it on',
  );
  eq(
    settle(null).map((n) => [n.labels, n.opens]),
    [
      [['main-unknown-red'], true],
      [['main-unknown-red'], true],
    ],
    'a settle run that broke: a labelled main-unknown-red issue, never nothing',
  );
  eq(
    afterRevoke(new Error('could not open the revert pull request: HTTP 422'), 'the revert token may still be live').message,
    'could not open the revert pull request: HTTP 422; and the revert token may still be live',
    'both errors are said',
  );
  eq(afterRevoke(null, 'the revert token may still be live').message, 'the revert token may still be live', 'the revoke alone');
  const e0 = new Error('x');
  eq(afterRevoke(e0, null) === e0, true, 'the earlier error alone, unchanged');
  eq(afterRevoke(null, null), null, 'nothing went wrong');
  const app = (over) => ({
    user: { login: 'intafaced-mac-agents[bot]' },
    head: { ref: 'revert/auto-abc' },
    state: 'open',
    merged_at: null,
    body: '- Red run: https://github.com/o/r/actions/runs/42 on `main`',
    ...over,
  });
  eq(revertForRun([app({})], 42)?.state, 'open', 'an open App revert for this red run is found');
  eq(
    revertForRun([app({ state: 'closed', merged_at: '2026-11-12T10:00:00Z' })], '42')?.merged_at,
    '2026-11-12T10:00:00Z',
    'a merged one too',
  );
  eq(revertForRun([app({ state: 'closed' })], 42), null, 'one closed unmerged is no longer the cause');
  eq(revertForRun([app({ draft: true })], 42), null, 'a draft is not yet the cause: the probe may withdraw it');
  eq(revertForRun([app({})], 4), null, 'planted fault: another run (42 is not 4) names no revert');
  eq(revertForRun([app({ user: { login: 'ZenYoda3' } })], 42), null, 'only the App opens the automatic revert');
  eq(revertForRun([app({ head: { ref: 'fix/42' } })], 42), null, 'only on a revert/auto- branch');
  const rec42 = settleNotes({ steps: ['J-a-01#2'], back: true, sha: A, runUrl: 'u', redRunUrl: 'https://x/actions/runs/42', at: 't' })[0]
    .body;
  eq(settledFor([{ user: { login: 'github-actions[bot]' }, body: rec42 }], 42), true, 'the flaky issue this red settled');
  eq(settledFor([{ user: { login: 'github-actions[bot]' }, body: rec42 }], 43), false, "another red's flaky issue stays open");
  eq(settledFor([{ user: { login: 'ZenYoda3' }, body: rec42 }], 42), false, 'only the workflow writes the record');
  eq(
    failingSteps(
      'Automatic revert by the revert on main.\n\n- Red run: https://github.com/INTAFACED/intafaced/actions/runs/42970678172 on `main`\n- Failing: `J-home-ia-07 #4`\n- Culprit: #7929',
    ),
    ['J-home-ia-07#4'],
    "plant 1's revert body",
  );
  const ctlBody = revertBody({
    repo: 'o/r',
    sha: A,
    subject: 's (#7)',
    prNumber: 7,
    redRun: 9,
    steps: ['J-a-01#2'],
    base: 'main',
    control: B,
  });
  eq(/^- Control: `bbbbbbbbbb`, the last commit/m.test(ctlBody), true, 'the control line');
  eq(
    /- Control:/.test(revertBody({ repo: 'o/r', sha: A, subject: 's', prNumber: 7, redRun: 9, steps: ['J-a-01#2'], base: 'main' })),
    false,
    'no control, no line',
  );
  const rec = recoveryRecord({ revertPr: 8, revertBody: ctlBody, steps: ['J-a-01#2'], repair: C, confirmRun: 'u', back: true, at: 't' });
  eq(
    [rec.red_run, rec.blamed, rec.control, rec.confirm.result],
    [9, { pr: 7, sha: A.slice(0, 10) }, { sha: B.slice(0, 10), passed: true }, 'pass'],
    'the record from the body',
  );
  eq(parseRecord(recoveryComment(rec)), rec, 'the record reads back');
  eq([parseRecord('no mark'), parseRecord(`<!-- ${RECORD_MARK} {bad} -->`)], [null, null], 'no record, or a broken one, reads as none');
  eq(
    recoveryRecord({ revertPr: 8, revertBody: 'x', steps: [], repair: C, confirmRun: 'u', back: null, at: 't' }).confirm.result,
    'unfinished',
    'an unfinished confirm',
  );
  eq(
    culpritOf(revertBody({ repo: 'o/r', sha: A, subject: 's', prNumber: 7, redRun: 9, steps: ['J-a-01#2'], base: B, failing: [] })),
    A.slice(0, 10),
    'the culprit commit is read back from the revert body',
  );
  eq(culpritOf('no culprit line'), null, 'a body without a culprit line names none, so nothing is cancelled');
});

test('journeys-revert: a revoked token is refused', async () => {
  const eq = (got, want, m) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${m}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  };
  const answers = (...list) => {
    const left = [...list];
    return async () => left.shift() ?? 200;
  };
  const noWait = async () => {};
  eq(await refusedAfterRevoke(answers(401), { sleep: noWait }), { refused: true, status: 401, tries: 1 }, 'refused at once');
  eq(
    await refusedAfterRevoke(answers(200, 200, 401), { sleep: noWait }),
    { refused: true, status: 401, tries: 3 },
    'refused once the revoke lands',
  );
  eq(await refusedAfterRevoke(answers(502, 401), { sleep: noWait }), { refused: true, status: 401, tries: 2 }, 'a 5xx is asked again');
  eq(
    await refusedAfterRevoke(answers(), { sleep: noWait }),
    { refused: false, status: 200, tries: REVOKE_PROBES.length },
    'still live: not refused',
  );
  eq(
    await refusedAfterRevoke(answers(403, 403, 403, 403, 403, 403), { sleep: noWait }),
    { refused: false, status: 403, tries: 6 },
    'only a 401 counts',
  );
  const slept = [];
  await refusedAfterRevoke(answers(), { sleep: async (ms) => slept.push(ms) });
  eq(slept, REVOKE_PROBES.filter(Boolean), 'waits between tries');
});

test('journeys-revert: a change landing on a red main runs its broken steps alone on it, and cancels nothing', async () => {
  const eq = (got, want, m) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${m}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
  };
  const [R, H, O] = ['a', 'b', 'c'].map((c) => c.repeat(40));
  eq(breakTitle(`Main bisect ${R} J-a-01#2,J-b-02#3`), { bad: R, steps: ['J-a-01#2', 'J-b-02#3'] }, "a revert search's title");
  eq(breakTitle(`Main bisect ${R} J-a-01#2 settle`), { bad: R, steps: ['J-a-01#2'] }, "a settle's title");
  eq(breakTitle(`Main bisect ${R} J-a-01#2 true`), null, "a confirm's own title names no break");
  eq(breakTitle('Main bisect'), null, "the unit-test bisect's title names no break");
  const failed = new Map([
    ['J-a-01#2', 'J-a-01.pw.mjs'],
    ['J-c-03#1', 'J-c-03.pw.mjs'],
  ]);
  eq(
    repairSteps([`Main bisect ${O} J-a-01#2,J-b-02#3`, `Main bisect ${R} J-c-03#1 true`, 'Main bisect'], failed),
    ['J-a-01#2'],
    'only a step a revert or settle was started for that still fails outright; a step never seen passing (J-c-03#1) is not run',
  );
  const run = (id, conclusion, created_at, over = {}) => ({
    id,
    head_branch: 'main',
    event: 'push',
    conclusion,
    created_at,
    head_sha: R,
    ...over,
  });
  eq(
    newestMainRun([
      run(1, 'failure', '2026-12-08T01:00:00Z'),
      run(2, 'cancelled', '2026-12-08T03:00:00Z'),
      run(3, 'success', '2026-12-08T04:00:00Z', { event: 'pull_request', head_branch: 'x' }),
      run(4, 'success', '2026-12-08T02:00:00Z', { event: 'schedule' }),
    ]).id,
    4,
    "main's newest finished run: a replaced run and a pull request's are left out",
  );
  const fake = ({ runs, compare = 'ahead', titles = [`Main bisect ${O} J-a-01#2`] }) => {
    const calls = [];
    const gh = async (method, path, body) => {
      calls.push([method, path, body]);
      if (method === 'POST') return { status: 204, json: null };
      if (path.includes('/real-app-journeys.yml/runs')) return { status: 200, json: { workflow_runs: runs } };
      if (path.includes('/main-bisect.yml/runs'))
        return { status: 200, json: { workflow_runs: titles.map((display_title) => ({ display_title })) } };
      if (path.includes('/compare/')) return { status: 200, json: { status: compare } };
      throw new Error(`unexpected ${method} ${path}`);
    };
    return { gh, calls };
  };
  const env = { GH_TOKEN: '', HEAD_SHA: H };
  const readReport = async () => ({
    suites: [{ file: 'J-a-01.pw.mjs', specs: [{ title: 'J-a-01 #2 x', tests: [{ status: 'unexpected' }] }] }],
  });
  const red = [run(7, 'failure', '2026-12-08T01:00:00Z')];
  {
    const { gh, calls } = fake({ runs: red });
    await confirmRepair(gh, 'o/r', env, { readReport });
    const posts = calls.filter(([m]) => m === 'POST');
    eq(posts.length, 1, 'one start');
    eq(posts[0][1], '/repos/o/r/actions/workflows/main-bisect.yml/dispatches', 'it starts main-bisect, never a cancel');
    eq(
      posts[0][2],
      { ref: 'main', inputs: { good: H, bad: H, journeys: 'J-a-01#2', red_run: '7', base: 'main', confirm: 'true' } },
      "the broken step alone on main's new head, in the confirm group",
    );
  }
  const none = async (opts, m) => {
    const { gh, calls } = fake(opts);
    await confirmRepair(gh, 'o/r', env, { readReport });
    eq(calls.filter(([meth]) => meth === 'POST').length, 0, m);
    eq(
      calls.some(([, p]) => p.endsWith('/cancel')),
      false,
      `${m}: nothing cancelled`,
    );
  };
  await none({ runs: [run(7, 'success', '2026-12-08T01:00:00Z')] }, 'a green main runs nothing');
  await none({ runs: [run(7, 'failure', '2026-12-08T01:00:00Z', { head_sha: H })] }, 'the red run on this very commit runs nothing');
  await none({ runs: red, compare: 'behind' }, 'a commit not after the red run runs nothing');
  await none({ runs: red, titles: [] }, 'no revert or settle started for the red: nothing to run');
  await none({ runs: [] }, 'no finished main run read: nothing');
});

test('spent: an open automatic revert closes once main passes its failing steps outright with the culprit still in', () => {
  const body = [
    'Automatic revert by the revert on main (tooling/ci/journeys-revert.mjs, OWNER 249 (3): "a red main is reverted").',
    '',
    '- Red run: https://github.com/o/r/actions/runs/44208633045 on `main`',
    '- Failing: `J-portfolio-01 #1`, `J-portfolio-01 #3`',
    '- Culprit: #8811, commit `061984dd94` fix(local-stack): x (#8811)',
  ].join('\n');
  const pr = (over = {}) => ({
    number: 8817,
    draft: false,
    body,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-061984dd94', sha: 'c'.repeat(40), repo: { full_name: 'o/r' } },
    ...over,
  });
  const states = (one = 'passed', three = 'passed') =>
    new Map([
      ['J-portfolio-01#1', one],
      ['J-portfolio-01#3', three],
    ]);
  const at = { repo: 'o/r', holdsCulprit: true, pastRed: true };
  assert.equal(redRunOf(body), 44208633045);
  assert.equal(redRunOf('no line'), null);
  assert.equal(isAutoRevert(pr(), 'o/r'), true);
  const d = spentWhy(pr(), { ...at, states: states() });
  assert.equal(d.close, true, '#8817: main green with its culprit in: closed');
  assert.match(d.why, /J-portfolio-01#1, J-portfolio-01#3 passed outright on main with the culprit still in/);
  const left = (over, why) => assert.equal(spentWhy(over.pr ?? pr(), { ...at, states: states(), ...over }).close, false, why);
  left({ states: states('passed', 'failed') }, 'a failing step still red: left');
  left({ states: states('passed', 'flaky') }, 'a pass only on the retry: left');
  left({ states: new Map([['J-portfolio-01#1', 'passed']]) }, 'a step the run lacks: left');
  left({ holdsCulprit: false }, 'the merge already gone from this head: left');
  left({ holdsCulprit: undefined }, "a compare that couldn't say: left");
  left({ pastRed: false }, "a run on a head before the red run's: left");
  left(
    { pr: pr({ body: body.replace(/^- Failing: .*$/m, '- Failing: `apps/x.test.ts`, the Build job') }) },
    "main's CI revert names no step: left",
  );
  left({ pr: pr({ user: { login: 'ZenYoda3', type: 'User' } }) }, "a person's pull request: never");
  left({ pr: pr({ head: { ...pr().head, ref: 'fix/x' } }) }, 'another branch: never');
  left({ pr: pr({ head: { ...pr().head, repo: { full_name: 'x/y' } } }) }, 'a fork: never');
  left({ pr: pr({ draft: true }) }, 'a draft: never');
});

// Catches: #16260 lost Home when the wallet probe won the race. A single probe never exercises a second proven cause.
test('the same undo stays live for every confirmed step until all pass together', async () => {
  const sha = '3b22293c81' + '0'.repeat(30);
  const repo = 'o/r';
  const pr = {
    number: 16260,
    state: 'open',
    draft: false,
    base: { ref: 'main' },
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: revertBranch(sha), repo: { full_name: repo } },
    body: revertBody({ repo, sha, subject: 'Home', steps: ['J-wallet-22#5'], redRun: 91, base: 'main' }),
  };
  const next = { repo, sha, base: 'main', steps: ['J-home-ia-01#2', 'J-home-ia-01#6'], redRun: 91 };
  const added = revert.extendRevert(pr, next);
  assert.deepEqual(added.steps, next.steps);
  pr.body = added.body;
  assert.equal(revert.extendRevert(pr, next), null);
  assert.equal(revert.extendRevert({ ...pr, draft: true }, { ...next, steps: ['J-z-01#3'] }), null);
  const all = ['J-wallet-22#5', ...next.steps];
  assert.deepEqual(failingSteps(pr.body), all);
  const later = revert.extendRevert(pr, { ...next, steps: ['J-z-01#3'], redRun: 98 });
  assert.equal(await revert.pastEveryRed(later.body, async (id) => id === 91), false);
  assert.equal(await revert.pastEveryRed(later.body, async (id) => id === 91 || id === 98), true);
  const states = new Map([[all[0], 'passed']]);
  const done = () => spentWhy(pr, { repo, states, holdsCulprit: true, pastRed: true }).close;
  assert.equal(done(), false);
  states.set(all[1], 'passed');
  states.set(all[2], 'failed');
  assert.equal(done(), false);
  states.set(all[2], 'passed');
  assert.equal(done(), true);
});

test("spent: a revert of main's CI red closes once main's CI passes on its first attempt with the culprit still in", () => {
  const body = [
    'Automatic revert by the revert on main (tooling/ci/journeys-revert.mjs, OWNER 249 (3): "a red main is reverted").',
    '',
    '- Red run: https://github.com/o/r/actions/runs/46641399870 on `main`',
    '- Failing: `apps/customer/src/features/trade/screen/perps/desk-settings.render.test.tsx`, the Typecheck & build job',
    '- Culprit: #12121, commit `8db5c193dc` fix(customer): x (#12121)',
  ].join('\n');
  const pr = (over = {}) => ({
    number: 12157,
    draft: false,
    title: "Revert #12121, which turned main's CI red (run 46641399870)",
    body,
    user: { login: 'intafaced-mac-agents[bot]', type: 'Bot' },
    head: { ref: 'revert/auto-8db5c193dc', sha: 'c'.repeat(40), repo: { full_name: 'o/r' } },
    ...over,
  });
  const green = { id: 46661115939, conclusion: 'success', attempt: 1, head: 'd'.repeat(40) };
  const at = { repo: 'o/r', states: new Map(), holdsCulprit: true, pastRed: true, ci: green };
  assert.equal(isCiRevert(pr()), true);
  assert.equal(isCiRevert(pr({ title: "ci: revert #12121, which turned main's CI red (run 4)" })), true);
  assert.equal(isCiRevert(pr({ title: 'Revert #12121, which turned the Real-app journeys red (run 4)' })), false);
  const d = spentWhy(pr(), at);
  assert.equal(d.close, true, '#12157: main CI green with its culprit in: closed');
  assert.match(d.why, /CI run 46661115939 passed on its first attempt with the culprit still in/);
  const left = (over, why) => assert.equal(spentWhy(over.pr ?? pr(), { ...at, ...over }).close, false, why);
  left({ ci: { ...green, conclusion: 'failure' } }, "main's CI still red: left");
  left({ ci: { ...green, attempt: 2 } }, 'green only on a re-run: left');
  left({ ci: null }, "main's CI unread: left");
  left({ holdsCulprit: false }, 'the merge already gone from that head: left');
  left({ pastRed: undefined }, "a compare that couldn't say: left");
  left({ pr: pr({ user: { login: 'ZenYoda3', type: 'User' } }) }, "a person's pull request: never");
  assert.equal(ciBack(green, { holdsCulprit: true, pastRed: true }).close, true);

  const moneyTitle = revertTitle({ prNumber: 13581, sha: 'a'.repeat(40), files: ['apps/customer/src/a.tsx'], redRun: 47, kind: 'money' });
  assert.equal(moneyTitle, "Revert #13581, which turned main's Customer Money browser checks red (run 47)");
  const money = pr({ title: moneyTitle });
  assert.equal(checkRevertKind(money), 'money');
  assert.equal(checkRevertKind(pr()), 'ci');
  assert.equal(checkRevertKind(pr({ title: 'Revert #1, which turned the Real-app journeys red (run 4)' })), null);
  assert.equal(isCiRevert(money), true, 'a check revert: no journey report is needed for it');
  const red = { ...green, id: 5, conclusion: 'failure' };
  assert.equal(spentWhy(money, { ...at, ci: green, money: red }).close, false, 'CI green says nothing of the money check: left');
  assert.equal(spentWhy(money, { ...at, ci: green, money: null }).close, false, 'the money run unread: left');
  const back = spentWhy(money, { ...at, ci: red, money: { ...green, id: 6 } });
  assert.equal(back.close, true, 'the money check green on its first attempt with the culprit in: closed');
  assert.match(back.why, /Customer Money browser checks run 6/);
  assert.equal(
    failingText({ kind: 'money', tests: ['apps/customer/src/features/coin/screen/coin.playwright.config.mjs'] }),
    '`apps/customer/src/features/coin/screen/coin.playwright.config.mjs`',
    'a money red names its configs',
  );
});

test("early: its own GitHub error stops it and hands the run to the run-end start, never failing main's run (project-state#2548)", async () => {
  const env = {
    GITHUB_REPOSITORY: 'INTAFACED/intafaced',
    WORKFLOW_ID: 'real-app-journeys.yml',
    RUN_ID: '44608160601',
    HEAD_SHA: 'c'.repeat(40),
    GH_TOKEN: 't',
  };
  const real = globalThis.fetch;
  const out = [];
  const log = console.log;
  const write = process.stdout.write;
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  console.log = (line) => out.push(String(line));
  process.stdout.write = (text) => (out.push(String(text)), true);
  try {
    globalThis.fetch = async () => {
      throw new TypeError('fetch failed');
    };
    assert.equal(await earlyJob(env), 0, 'a network failure: the job ends 0');
    let calls = 0;
    globalThis.fetch = async () => (calls++, new Response('{}', { status: 403 }));
    assert.equal(await earlyJob(env), 0, 'a 403: the job ends 0');
    assert.equal(calls, 1, 'a 403 stops at once: no retry');
    globalThis.fetch = async () => new Response(JSON.stringify({ head_branch: 'fix/x' }), { status: 200 });
    assert.equal(await earlyJob(env), undefined, 'a run not on main: nothing to do, as before');
  } finally {
    globalThis.fetch = real;
    console.log = log;
    process.stdout.write = write;
    if (summaryFile !== undefined) process.env.GITHUB_STEP_SUMMARY = summaryFile;
  }
  const text = out.join('\n');
  assert.match(text, /::warning title=Journeys revert, early::stopped: fetch failed; the run-end start decides/);
  assert.match(
    text,
    /stopped \(GitHub 403 on GET \/repos\/INTAFACED\/intafaced\/actions\/runs\/44608160601: stopping, not retrying\); the run-end start \(main trust\) decides/,
  );
  assert.match(text, /is not on main; nothing to do/);
});

test('the revert client waits out a spent hourly budget once, and still stops at once on any other 403', async () => {
  const real = globalThis.fetch;
  const wait = process.env.API_BUDGET_WAIT_MIN;
  const log = console.log;
  console.log = () => {};
  const now = Date.UTC(2026, 11, 4, 22, 11, 30);
  const reset = Math.floor(now / 1000) + 50 * 60;
  const spent = () =>
    new Response('{"message":"API rate limit exceeded for installation."}', {
      status: 403,
      headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) },
    });
  const path = '/repos/INTAFACED/intafaced/actions/runs/47431407113';
  try {
    let calls = 0;
    const slept = [];
    const deps = { sleep: async (ms) => slept.push(ms), now: () => now };
    process.env.API_BUDGET_WAIT_MIN = '61';
    globalThis.fetch = async () => (++calls === 1 ? spent() : new Response('{"id":47431407113}', { status: 200 }));
    const read = await client('t', deps)('GET', path);
    assert.deepEqual(read, { status: 200, json: { id: 47431407113 } }, 'the read after the reset is used');
    assert.equal(calls, 2, 'asked once more, after the wait');
    assert.equal(slept.length, 1, 'one wait');
    assert.ok(slept[0] >= 50 * 60_000 && slept[0] < 51 * 60_000, `waited to the reset, not less: ${slept[0]} ms`);

    calls = 0;
    slept.length = 0;
    globalThis.fetch = async () => (calls++, spent());
    await assert.rejects(client('t', deps)('GET', path), (e) => {
      assert.match(
        e.message,
        /^GitHub 403 on GET \/repos\/INTAFACED\/intafaced\/actions\/runs\/47431407113: stopping, not retrying; judge down: GitHub's hourly API budget is spent until 23:01 UTC/,
      );
      return true;
    });
    assert.equal(calls, 2, 'a budget still spent: two asks, then the stop');

    calls = 0;
    slept.length = 0;
    globalThis.fetch = async () => (
      calls++,
      new Response('{"message":"You have exceeded a secondary rate limit"}', { status: 403, headers: { 'retry-after': '60' } })
    );
    await assert.rejects(client('t', deps)('GET', path), (e) => /^GitHub 403 on GET \S+: stopping, not retrying$/.test(e.message));
    assert.equal(calls, 1, 'a refusal stops at once');
    assert.equal(slept.length, 0, 'and waits for nothing');

    delete process.env.API_BUDGET_WAIT_MIN;
    calls = 0;
    globalThis.fetch = async () => (calls++, spent());
    await assert.rejects(client('t', deps)('GET', path), /stopping, not retrying; judge down: GitHub's hourly API budget is spent/);
    assert.equal(calls, 1, 'no wait allowed: one call');
    assert.equal(slept.length, 0);
  } finally {
    globalThis.fetch = real;
    console.log = log;
    if (wait === undefined) delete process.env.API_BUDGET_WAIT_MIN;
    else process.env.API_BUDGET_WAIT_MIN = wait;
  }
});

test('7 Dec 2026 replayed: main still red after its revert closed unmerged starts the revert again, bounded (intafaced #14658)', () => {
  const BAD = '65ef3c5f8dc4c69b25091de58c205b66c3b34f19';
  const steps = ['J-wallet-13#1', 'J-wallet-13#2', 'J-wallet-13#3', 'J-wallet-13#4'];
  const wallet13 = (status) => ({
    suites: [
      {
        title: 'J-wallet-13.pw.mjs',
        file: 'J-wallet-13.pw.mjs',
        specs: [1, 2, 3, 4].map((n) => ({ title: `J-wallet-13 #${n} x`, file: 'J-wallet-13.pw.mjs', tests: [{ status }] })),
      },
    ],
  });
  const red = wallet13('unexpected');
  assert.deepEqual(revertSteps(red, red), []);
  const regression = new Set(['J-wallet-13']);
  assert.deepEqual(
    revert.rearmSteps?.({ now: red, regression, live: new Set() }) ?? [],
    steps,
    'still red with no live revert: the revert starts again',
  );
  const { REVERT_TRIES_MAX, conflictCount, conflictMark, giveUpNotes, rearmPlan, rearmSteps, revertPullState, withdrawable } = revert;
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(steps) }), []);
  assert.deepEqual(rearmSteps({ now: red, regression: new Set(), live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), stopped: regression }), []);
  assert.deepEqual(rearmSteps({ now: wallet13('expected'), regression, live: new Set() }), []);
  assert.deepEqual(rearmSteps({ now: red, fresh: steps, regression, live: new Set() }), [], "a new break is the first look's");

  const find = (status) => ({ display_title: `Main bisect ${BAD} ${steps.join(',')}`, status });
  const settle = { display_title: `Main bisect eac7c4ff5167b63baf3fab25723d4a25c13b686f ${steps.join(',')} settle`, status: 'completed' };
  assert.deepEqual(rearmPlan([settle, find('completed')], steps), { groups: [{ bad: BAD, steps }], busy: [], spent: [], unknown: [] });
  assert.deepEqual(rearmPlan([find('in_progress'), find('completed')], steps).busy, steps, 'a find still going: wait for it');
  assert.deepEqual(rearmPlan(Array(REVERT_TRIES_MAX).fill(find('completed')), steps).spent, steps, 'bounded: then it stops');
  assert.deepEqual(rearmPlan([settle], steps).unknown, steps, 'a settle run is no find');

  const pull = (o) => ({ number: 14471, head: { ref: 'revert/auto-f5d9dee22d' }, state: 'open', draft: false, merged_at: null, ...o });
  assert.deepEqual(revertPullState([pull({ state: 'closed' })]), { ready: null, draft: null, merged: null, closed: 1 });
  assert.equal(revertPullState([pull({})]).ready?.number, 14471, 'one open and ready stands');
  assert.equal(revertPullState([pull({ state: 'closed', merged_at: '2026-12-07T12:00:00Z' })]).merged?.number, 14471);
  assert.equal(revertPullState([pull({ draft: true })]).draft?.number, 14471, 'a draft waits for the probe');
  assert.equal(revertPullState([pull({ state: 'closed', draft: true })]).closed, 0, 'a withdrawn draft is no try');
  assert.equal(revertPullState([pull({ head: { ref: 'fix/14471' } })]).ready, null, 'only a revert/auto- branch');

  const SHA = 'f5d9dee22d0000000000000000000000000000aa';
  const app = (body) => ({ user: { login: 'intafaced-mac-agents[bot]' }, body });
  assert.equal(
    conflictCount([app(`x ${conflictMark(SHA)}`), app('no mark'), { user: { login: 'someone' }, body: conflictMark(SHA) }], SHA),
    1,
  );
  assert.equal(conflictCount([app(conflictMark('0'.repeat(40)))], SHA), 0);

  const notes = giveUpNotes({ steps, why: 'tried 3 times', culprit: '#14444, commit `f5d9dee22d`' });
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'Revert on main stopped: J-wallet-13');
  assert.match(notes[0].body, /#14444/);
  assert.match(notes[0].body, /tried 3 times/);

  assert.equal(withdrawable(pull({ draft: true })), true);
  assert.equal(withdrawable(pull({})), false, 'a ready revert is never withdrawn');
  assert.equal(withdrawable(pull({ draft: true, state: 'closed' })), false);
  assert.equal(withdrawable(pull({ draft: true, head: { ref: 'fix/1' } })), false);
});

test('8 Dec 2026 replayed: a step main lists as unbuilt starts no find again, however red (intafaced #14704)', () => {
  const steps = ['J-derivatives-27#9', 'J-derivatives-27#10'];
  const red = {
    suites: [
      {
        title: 'J-derivatives-27.pw.mjs',
        file: 'J-derivatives-27.pw.mjs',
        specs: [9, 10].map((n) => ({
          title: `J-derivatives-27 #${n} x`,
          file: 'J-derivatives-27.pw.mjs',
          tests: [{ status: 'unexpected' }],
        })),
      },
    ],
  };
  const regression = new Set(['J-derivatives-27']);
  const { baselineUnbuilt, rearmSteps } = revert;
  const baseline = JSON.stringify({
    steps: [
      { step: 'J-derivatives-27#9', state: 'unbuilt', issue: 14474 },
      { step: 'J-derivatives-27#10', state: 'unbuilt', issue: 14474 },
      { step: 'J-wallet-13#1', state: 'regression', issue: 14400 },
    ],
  });
  const unbuilt = baselineUnbuilt?.(baseline) ?? new Set();
  assert.deepEqual([...unbuilt].sort(), steps.slice().sort(), 'only the unbuilt entries');
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set() }), steps);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), unbuilt }), []);
  assert.deepEqual(rearmSteps({ now: red, regression, live: new Set(), unbuilt: new Set([steps[0]]) }), [steps[1]]);
  assert.equal(baselineUnbuilt('not json').size, 0);
  assert.equal(baselineUnbuilt(undefined).size, 0);
  assert.equal(baselineUnbuilt('{"steps":{}}').size, 0);
  const real = baselineUnbuilt(readFileSync(new URL('../../docs/runbooks/journey-baseline.json', import.meta.url), 'utf8'));
  for (const s of steps) assert.ok(real.has(s), `${s} is unbuilt on main`);
});

test("journeys-revert: a pass ahead of the baseline's stricter test starts no find (intafaced #14703)", async () => {
  const STRICT = 'f5d9dee22d7c462f691af126f7815092f3cda2b0';
  const GOOD = '65ef3c5f8dc4c69b25091de58c205b66c3b34f19';
  const AFTER = '2d6d0243a5db8fb39eb40a120ee765bcbb8cdb8d';
  const baseline = JSON.stringify({
    steps: [
      { step: 'J-derivatives-07#6', state: 'unbuilt', strengthenedBy: STRICT },
      { step: 'J-derivatives-07#7', state: 'unbuilt', strengthenedBy: STRICT },
      { step: 'J-x-01#1', state: 'unbuilt' },
      { step: 'J-x-01#2', state: 'red', strengthenedBy: STRICT },
    ],
  });
  const strengthened = revert.strengthenedSteps(baseline);
  assert.deepEqual([...strengthened.keys()], ['J-derivatives-07#6', 'J-derivatives-07#7'], 'only unbuilt entries with a stricter commit');
  assert.equal(revert.strengthenedSteps('not json').size, 0, 'an unreadable baseline names none');
  const contains = async (sha, runSha) => (runSha === GOOD ? false : runSha === AFTER ? true : undefined);
  let compares = 0;
  const unproven = await revert.unprovenPasses(strengthened, GOOD, (sha, runSha) => (compares++, contains(sha, runSha)));
  assert.equal(compares, 1, 'one compare for the two steps one stricter commit names');
  assert.deepEqual([...unproven], ['J-derivatives-07#6', 'J-derivatives-07#7']);
  assert.equal((await revert.unprovenPasses(strengthened, AFTER, contains)).size, 0, 'a pass with the stricter test in still counts');
  assert.equal(
    (await revert.unprovenPasses(strengthened, 'f'.repeat(40), contains)).size,
    0,
    'an unread compare keeps the pass (fail closed)',
  );

  const s = (title, status) => ({ title, file: 'J-derivatives-07.pw.mjs', tests: [{ status }] });
  const at = (specs) => ({ suites: [{ title: 'J-derivatives-07.pw.mjs', file: 'J-derivatives-07.pw.mjs', specs }] });
  const prev = at([s('J-derivatives-07 #5 a', 'expected'), s('J-derivatives-07 #6 b', 'expected'), s('J-derivatives-07 #7 c', 'expected')]);
  const now = at([
    s('J-derivatives-07 #5 a', 'unexpected'),
    s('J-derivatives-07 #6 b', 'unexpected'),
    s('J-derivatives-07 #7 c', 'unexpected'),
  ]);
  assert.deepEqual(
    revert.revertSteps(prev, now, new Set(), new Set(), unproven),
    ['J-derivatives-07#5'],
    'only the step whose pass proved the test it runs now',
  );
  assert.deepEqual(
    revert.revertSteps(prev, now, new Set(), new Set()),
    ['J-derivatives-07#5', 'J-derivatives-07#6', 'J-derivatives-07#7'],
    'planted fault: without it, the pass from before the stricter test starts finds for the unbuilt steps',
  );
});

// Catches: main's re-run judged on its older report: GitHub lists a run's artifacts by id, highest first, 100 to a page, so a
// newest result with a low id is on the second page (run 50377920155 has 111, and three shards only there).
test("journeys-revert: a run's newest report is read from every page of its artifacts", async () => {
  const art = (id, name, at) => ({ id, name, created_at: `2026-12-18T${at}:00Z` });
  const all = [
    art(999, 'real-app-journeys', '20:27'),
    ...Array.from({ length: 99 }, (_, i) => art(900 - i, `real-app-journeys-shard-${i + 1}`, '20:20')),
    art(5, 'real-app-journeys', '20:49'),
  ];
  const asked = [];
  const gh = async (_method, path) => {
    const page = Number(new URL(path, 'https://x').searchParams.get('page') ?? 1);
    asked.push(page);
    return { status: 200, json: { total_count: all.length, artifacts: all.slice((page - 1) * 100, page * 100) } };
  };
  const live = await revert.runArtifacts(gh, 'o/r', 1);
  assert.equal(live.find((a) => a.name === 'real-app-journeys').id, 5);
  assert.equal(live.length, 100);
  assert.deepEqual(asked, [1, 2]);
  const cut = async (method, path) => (path.endsWith('page=2') ? { status: 500, json: null } : gh(method, path));
  assert.deepEqual(await revert.runArtifacts(cut, 'o/r', 1), [], 'half a list is no list: an older report is never read for it');
});
