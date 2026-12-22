import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  RECORD_VERSION,
  artifactName,
  changedDirs,
  compare,
  explainPackage,
  failureId,
  mainState,
  nearestRecord,
  protectedWhy,
  recordOf,
  verdictText,
} from './base-failures.mjs';
import { REPORT_VERSION } from './test-results-reporter.mjs';

const BASE = 'b'.repeat(40);

const report = (pkg, failed, extra = {}) => ({
  v: REPORT_VERSION,
  package: pkg,
  dir: `packages/${pkg.split('/')[1]}`,
  reason: failed.length ? 'failed' : 'passed',
  modules: 3,
  tests: 9,
  unhandled: [],
  failed: failed.map(([file, name, reason]) => ({ file, state: 'failed', errors: [], suites: [], tests: [{ name, errors: [reason] }] })),
  ...extra,
});

const prRecord = (pkg, dir, failed, { script = 'vitest run', reports } = {}) => ({
  v: RECORD_VERSION,
  sha: 'm'.repeat(40),
  event: 'pull_request',
  shard: 'changed',
  attempt: 1,
  outcome: 'failure',
  problems: [],
  packages: [explainPackage({ name: pkg, dir, exit: 1, script, reports: reports ?? [{ ...report(pkg, failed), dir }] })],
});

function mainWith(failures, { sha = BASE, runOver = {}, jobOver = {}, recordOver = {} } = {}) {
  const run = { id: 77, head_sha: sha, event: 'push', head_branch: 'main', status: 'completed', conclusion: 'failure', ...runOver };
  const job = {
    name: 'Tests (3/16)',
    status: 'completed',
    conclusion: failures.length ? 'failure' : 'success',
    run_attempt: 2,
    ...jobOver,
  };
  const packages = failures.map(([pkg, dir, file, name, reason]) => ({
    name: pkg,
    dir,
    exit: 1,
    explained: true,
    failures: [{ package: pkg, dir, file, kind: 'test', name, reason }],
  }));
  const rec = {
    v: RECORD_VERSION,
    sha,
    event: 'push',
    shard: '3/16',
    attempt: 2,
    outcome: failures.length ? 'failure' : 'success',
    problems: [],
    packages,
    ...recordOver,
  };
  return { base: sha, run, jobs: [job], records: new Map([[artifactName('3/16', 2), rec]]) };
}

const REGISTRY = [
  '@intafaced/contracts',
  'packages/contracts',
  'packages/contracts/src/procedure-registry.test.ts',
  'the written records of calls > the registry is every `defineProcedure` in src/',
  "AssertionError: expected [Function] to not throw an error but 'Error: Command failed: node scripts/p…' was thrown",
];
const [pkg, dir, file, name, reason] = REGISTRY;
const MANIFESTS = new Map([
  [dir, { name: pkg, dependencies: { '@intafaced/dep': 'workspace:*' } }],
  ['packages/dep', { name: '@intafaced/dep', dependencies: { '@intafaced/deeper': 'workspace:*' } }],
  ['packages/deeper', { name: '@intafaced/deeper' }],
  ['apps/elsewhere', { name: '@intafaced/elsewhere' }],
  ['services/svc-other', { name: '@intafaced/svc-other' }],
]);

test('(a) a failure main recorded the same way on the base, in a test of nothing protected, is excused', () => {
  const v = compare({ pr: prRecord(pkg, dir, [[file, name, reason]]), main: mainState(mainWith([REGISTRY])) });
  assert.equal(v.pass, true, JSON.stringify(v.held));
  assert.deepEqual(
    v.excused.map((e) => failureId(e.f)),
    [`${pkg} › ${file} › ${name}`],
  );
  const text = verdictText({ verdict: v, base: BASE, runUrl: 'https://github.com/o/r/actions/runs/77' }).join('\n');
  assert.match(text, /Excused: 1 failure/);
  assert.match(text, /actions\/runs\/77/);
  assert.match(text, /procedure-registry\.test\.ts/);
});

test('(b) a failure only the pull request has fails, beside one main has', () => {
  const other = [file, 'the written records of calls > a new test this pull request broke', 'AssertionError: expected 1 to be 2'];
  const v = compare({ pr: prRecord(pkg, dir, [[file, name, reason], other]), main: mainState(mainWith([REGISTRY])) });
  assert.equal(v.pass, false);
  assert.equal(v.excused.length, 1);
  assert.deepEqual(
    v.held.map((h) => h.why),
    ['main did not fail it: only this pull request does'],
  );
  const alone = compare({ pr: prRecord(pkg, dir, [other]), main: mainState(mainWith([])) });
  assert.equal(alone.pass, false);
});

// Catches: a crashed or cut-off test run passing as a failure main already has.
test('a package whose red is not read test by test is held, whatever main has', () => {
  const main = mainState(mainWith([REGISTRY]));
  const held = (label, rec) => {
    const v = compare({ pr: rec, main });
    assert.equal(v.pass, false, label);
    assert.match(v.held[0].why, /^its failure is not read test by test/, label);
  };
  const r = report(pkg, [[file, name, reason]]);
  held('an unhandled error beside the shared failure', prRecord(pkg, dir, [], { reports: [{ ...r, dir, unhandled: ['Error: leaked'] }] }));
  held('an interrupted run', prRecord(pkg, dir, [], { reports: [{ ...r, dir, reason: 'interrupted' }] }));
  held(
    'one of two vitest runs never reported',
    prRecord(pkg, dir, [], { script: 'vitest run && vitest run --config x.config.ts', reports: [{ ...r, dir }] }),
  );
  held(
    'a command after vitest that a red run skipped',
    prRecord(pkg, dir, [], { script: 'vitest run && node scripts/linked-roundtrip.mjs', reports: [{ ...r, dir }] }),
  );
  held('no report at all (vitest crashed)', prRecord(pkg, dir, [], { reports: [] }));
  held(
    'a file failed with nothing recorded',
    prRecord(pkg, dir, [], { reports: [{ ...r, dir, failed: [{ file, state: 'failed', errors: [], suites: [], tests: [] }] }] }),
  );
  held('a report of another version', prRecord(pkg, dir, [], { reports: [{ ...r, dir, v: REPORT_VERSION + 1 }] }));
  const rec = recordOf({
    summary: {
      tasks: [
        { taskId: '@intafaced/db#build', task: 'build', package: '@intafaced/db', directory: 'packages/db', execution: { exitCode: 1 } },
      ],
    },
    reports: new Map(),
    scriptOf: () => 'vitest run',
    outcome: 'failure',
    sha: 'x',
    event: 'pull_request',
    shard: 'changed',
    attempt: '1',
  });
  assert.deepEqual(rec.problems, ['@intafaced/db#build failed (exit 1): not a test run']);
  assert.equal(compare({ pr: rec, main }).pass, false);
  const none = recordOf({
    summary: null,
    reports: new Map(),
    scriptOf: () => '',
    outcome: 'failure',
    sha: 'x',
    event: 'pull_request',
    shard: 'changed',
    attempt: 1,
  });
  assert.equal(compare({ pr: none, main }).pass, false);
  assert.deepEqual(
    recordOf({
      summary: null,
      reports: new Map(),
      scriptOf: () => '',
      outcome: 'success',
      sha: 'x',
      event: 'push',
      shard: '1/16',
      attempt: 1,
    }).packages,
    [],
  );
});

test('(c) a shared failure in a journey test still fails; a money, sign-in or permission test is read like any other', () => {
  const why = 'AssertionError: expected null not to be null';
  for (const [p, d, f, n] of [
    ['@intafaced/customer', 'apps/customer', 'apps/customer/tests/real-app/j-x.pw.mjs', 'step 1'],
    ['@intafaced/customer', 'apps/customer', 'apps/customer/src/app/x.test.tsx', 'J-agents-11 #6 > holds'],
  ]) {
    const v = compare({ pr: prRecord(p, d, [[f, n, why]]), main: mainState(mainWith([[p, d, f, n, why]])) });
    assert.equal(v.pass, false, `${f} › ${n} was excused`);
    assert.match(v.held[0].why, /^never excused: a journey test/, `${f} › ${n}: ${v.held[0].why}`);
  }
  for (const [p, d, f, n] of [
    ['@intafaced/svc-bank', 'services/svc-bank', 'services/svc-bank/src/x.test.ts', 'statements > lists them'],
    ['@intafaced/auth', 'packages/auth', 'packages/auth/src/x.test.ts', 'the sign-in form > keeps the email'],
  ])
    assert.equal(compare({ pr: prRecord(p, d, [[f, n, why]]), main: mainState(mainWith([[p, d, f, n, why]])) }).pass, true, `${f} › ${n}`);
});

test('(d) an unknown main state excuses nothing', () => {
  const pr = prRecord(pkg, dir, [[file, name, reason]]);
  const unknowns = {
    'no run on the base': { ...mainWith([REGISTRY]), run: null },
    'a run still going': mainWith([REGISTRY], { runOver: { status: 'in_progress', conclusion: null } }),
    'a cancelled run': mainWith([REGISTRY], { runOver: { conclusion: 'cancelled' } }),
    'a run for another commit': mainWith([REGISTRY], { runOver: { head_sha: 'c'.repeat(40) } }),
    'a run not on main': mainWith([REGISTRY], { runOver: { head_branch: 'feature' } }),
    'a pull request run': mainWith([REGISTRY], { runOver: { event: 'pull_request' } }),
    'a missing artifact': { ...mainWith([REGISTRY]), records: new Map() },
    "an earlier attempt's artifact": mainWith([REGISTRY], { jobOver: { run_attempt: 3 } }),
    'a record of another commit': mainWith([REGISTRY], { recordOver: { sha: 'c'.repeat(40) } }),
    'a record of another version': mainWith([REGISTRY], { recordOver: { v: RECORD_VERSION + 1 } }),
    'a cancelled Tests job': mainWith([REGISTRY], { jobOver: { conclusion: 'cancelled' } }),
    'a red job whose record names nothing': mainWith([REGISTRY], {
      recordOver: { packages: [], problems: ['turbo wrote no run summary'] },
    }),
    'no Tests job at all': { ...mainWith([REGISTRY]), jobs: [] },
  };
  for (const [label, m] of Object.entries(unknowns)) {
    const state = mainState(m);
    assert.equal(state.known, false, label);
    const v = compare({ pr, main: state });
    assert.equal(v.pass, false, label);
    assert.equal(v.excused.length, 0, label);
    assert.match(v.held[0].why, /^main's result is unknown/, label);
  }
  assert.equal(mainState(unknowns['a run still going']).waiting, true);
  assert.equal(mainState(unknowns['a cancelled run']).waiting, undefined);
  assert.equal(compare({ pr, main: null }).pass, false);
});

test('(e) the same test id with a different reason fails', () => {
  const v = compare({
    pr: prRecord(pkg, dir, [[file, name, 'AssertionError: expected 3 to be 4']]),
    main: mainState(mainWith([REGISTRY])),
  });
  assert.equal(v.pass, false);
  assert.match(v.held[0].why, /^main failed it for another reason: AssertionError: expected \[Function\]/);
  const w = compare({ pr: prRecord(pkg, dir, [[file, `${name} (again)`, reason]]), main: mainState(mainWith([REGISTRY])) });
  assert.equal(w.pass, false);
});

test('protected tests: a journey test by its folder, file or step id, and nothing else', () => {
  const at = (file, name) => protectedWhy({ dir: 'apps/customer', file, name });
  assert.equal(at('apps/customer/tests/real-app/j-x.pw.mjs', 'step 1'), 'a journey test');
  assert.equal(at('apps/customer/src/x.test.ts', 'J-wallet-13 #2 > sends'), 'a journey test');
  for (const n of ['the fee is shown', 'a payout', 'the sign-in form', 'roles'])
    assert.equal(at('apps/customer/src/x.test.ts', n), null, n);
});

const lineOf = (n) => [BASE, ...Array.from({ length: n - 1 }, (_, i) => `${(i + 1).toString(16).padStart(2, '0')}`.repeat(20))];
const noRun = (sha) => ({ state: mainState({ base: sha, run: null, jobs: [], records: new Map() }), run: null });
const cancelled = (sha) => {
  const m = mainWith([], { sha, runOver: { id: 70, conclusion: 'cancelled' } });
  return { state: mainState(m), run: m.run };
};
const going = (sha) => {
  const m = mainWith([], { sha, runOver: { id: 71, status: 'in_progress', conclusion: null } });
  return { state: mainState(m), run: m.run };
};
const recorded = (sha, failures) => {
  const m = mainWith(failures, { sha, runOver: { id: 45133724681 } });
  return { state: mainState(m), run: m.run };
};
const reader = (line, at) => {
  const asked = [];
  const readAt = async (sha) => {
    asked.push(sha);
    const i = line.indexOf(sha);
    return (at[i] ?? noRun)(sha);
  };
  return { readAt, asked };
};

test('(ancestor a) the base has no run and the nearest recorded commit before it failed the same way: excused, naming that commit', async () => {
  const line = lineOf(10);
  const { readAt } = reader(line, { 1: cancelled, 2: going, 3: (sha) => recorded(sha, [REGISTRY]), 5: (sha) => recorded(sha, []) });
  const main = await nearestRecord({ base: BASE, line, readAt });
  assert.equal(main.known, true);
  assert.equal(main.sha, line[3]);
  assert.equal(main.behind, 3);
  assert.equal(main.run.id, 45133724681);
  assert.equal(main.pending.sha, line[2], 'a run above the record that is still going is named');
  main.changed = new Set();
  const v = compare({ pr: prRecord(pkg, dir, [[file, name, reason]]), main });
  assert.equal(v.pass, true, JSON.stringify(v.held));
  const text = verdictText({
    verdict: v,
    base: BASE,
    runUrl: 'https://github.com/o/r/actions/runs/45133724681',
    record: { sha: main.sha, behind: main.behind },
  }).join('\n');
  assert.match(text, new RegExp(`recorded the same way on ${line[3]}, 3 commit\\(s\\) before ${BASE}`));
  assert.match(text, /actions\/runs\/45133724681/);
  const own = await nearestRecord({
    base: BASE,
    line,
    readAt: reader(line, { 0: (sha) => recorded(sha, []), 3: (sha) => recorded(sha, [REGISTRY]) }).readAt,
  });
  assert.equal(own.sha, BASE);
  assert.equal(compare({ pr: prRecord(pkg, dir, [[file, name, reason]]), main: own }).pass, false);
});

test('(ancestor c) a recorded commit before the base that passed the test, or main changed its package since, excuses nothing', async () => {
  const line = lineOf(6);
  const pr = prRecord(pkg, dir, [[file, name, reason]]);
  const passed = await nearestRecord({
    base: BASE,
    line,
    readAt: reader(line, { 2: (sha) => recorded(sha, []), 4: (sha) => recorded(sha, [REGISTRY]) }).readAt,
  });
  assert.equal(passed.sha, line[2], 'the nearest record, not the one that would excuse');
  const v = compare({ pr, main: { ...passed, changed: new Set() } });
  assert.equal(v.pass, false);
  assert.deepEqual(
    v.held.map((h) => h.why),
    ['main did not fail it: only this pull request does'],
  );
  const same = await nearestRecord({ base: BASE, line, readAt: reader(line, { 2: (sha) => recorded(sha, [REGISTRY]) }).readAt });
  const diffOf = (files) => (args) => (args[0] === 'diff' ? files.join('\n') : '');
  same.changed = changedDirs(same.sha, BASE, [dir], diffOf([`${dir}/src/x.ts`]), MANIFESTS);
  assert.deepEqual([...same.changed], [dir]);
  const w = compare({ pr, main: same });
  assert.equal(w.pass, false);
  assert.match(w.held[0].why, new RegExp(`^main changed ${dir} after the record it has \\(${line[2]}\\)`));
  assert.equal(
    changedDirs(BASE, BASE, [dir], diffOf([`${dir}/src/x.ts`]), MANIFESTS).size,
    0,
    "the base's own record has nothing after it",
  );
});
