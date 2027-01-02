import assert from 'node:assert/strict';
import { test } from 'node:test';
import { evidenceOf } from './journey-run.mjs';

const REPO = 'INTAFACED/intafaced';
const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const WALK = 'next-one-venue.pw.mjs';
const BESIDE = 'next-two-venue.pw.mjs';
const files = [WALK, BESIDE];
const at = (attempt, second) => `2027-01-01T1${attempt}:00:${String(second).padStart(2, '0')}Z`;

const suite = (file, ...statuses) => ({
  file,
  specs: statuses.map((status, i) => ({
    file,
    title: `test ${i + 1}`,
    tests: [
      {
        status: { passed: 'expected', failed: 'unexpected' }[status] ?? status,
        results: (status === 'flaky' ? ['failed', 'passed'] : [status]).map((s) => ({ status: s })),
      },
    ],
  })),
});
const report = (suites, { sha = SHA, errors = [] } = {}) => ({ config: { metadata: { gitCommit: { hash: sha } } }, errors, suites });

/** One attempt as GitHub keeps it. Everything is green unless a test says otherwise. */
function attemptOf({
  own = report([suite(WALK, 'passed', 'passed')]),
  retry,
  merged = report([...(own?.suites ?? []), suite(BESIDE, 'passed')]),
  failed = [],
  missing = [],
  verdict = 'success',
  job = verdict,
  expired = [],
  final = true,
} = {}) {
  const shard = 'real-app-journeys-shard-2';
  return {
    job: { conclusion: job, steps: [{ name: 'Verdict', conclusion: verdict }] },
    kept: [
      ...(own ? [{ name: shard, second: 10, files: { 'report.json': own } }] : []),
      ...(retry ? [{ name: `${shard}-retry`, second: 11, files: { 'report.json': retry } }] : []),
      ...(final
        ? [
            {
              name: 'real-app-journeys',
              second: 30,
              files: { 'report.json': merged, 'failed.json': { failed, missing, untested: [], shards: [BESIDE, WALK] } },
            },
          ]
        : []),
    ].map((a) => ({ ...a, expired: expired.includes(a.name) })),
  };
}

const runOf = (id, attempts = [attemptOf()], over = {}) => ({
  attempts,
  run: {
    id,
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    head_sha: SHA,
    head_branch: 'some-branch',
    path: '.github/workflows/real-app-journeys.yml',
    event: 'workflow_dispatch',
    display_title: `Real-app journeys by hand, ${WALK} ${BESIDE}`,
    status: 'completed',
    conclusion: attempts.at(-1).job.conclusion,
    run_attempt: attempts.length,
    ...over,
  },
});

/** GitHub's answers, without a network. */
function github(runs) {
  const held = new Map();
  const artifacts = new Map(
    runs.map(({ run, attempts }) => [
      run.id,
      attempts.flatMap(({ kept }, i) =>
        kept.map((a, n) => {
          const id = run.id * 100 + i * 10 + n;
          held.set(id, a.files);
          return {
            id,
            name: a.name,
            expired: a.expired,
            created_at: at(i + 1, a.second),
            workflow_run: { head_sha: a.sha ?? run.head_sha },
          };
        }),
      ),
    ]),
  );
  return {
    get(path) {
      if (path.includes(`/runs?head_sha=${SHA}&`)) return { total_count: runs.length, workflow_runs: runs.map((r) => r.run) };
      const [, id, attempt] =
        /\/actions\/runs\/(\d+)\/(?:attempts\/(\d+)\/jobs|artifacts)\?/.exec(path) ?? assert.fail(`unexpected ${path}`);
      if (!attempt) return { total_count: artifacts.get(Number(id)).length, artifacts: artifacts.get(Number(id)) };
      const { job } = runs.find((r) => r.run.id === Number(id)).attempts[attempt - 1];
      const whole = { name: 'Real-app journeys', head_sha: SHA, status: 'completed', html_url: `https://job/${id}/${attempt}` };
      return { total_count: 1, jobs: [{ ...whole, started_at: at(attempt, 20), completed_at: at(attempt, 40), ...job }] };
    },
    json(repo, artifact, file) {
      assert.equal(artifact.expired, false, 'an expired artifact is never asked for');
      return held.get(artifact.id)[file] ?? null;
    },
  };
}

const ask = (...runs) => evidenceOf({ sha: SHA, files, wanted: [WALK], full: files }, github(runs))[0];
const state = (...runs) => ask(...runs).state;
const one = (attempt) => state(runOf(1, [attemptOf(attempt)]));

test('a walk whose own tests and final Verdict passed on this commit is PASSED, with its run and its evidence', () => {
  const said = ask(runOf(7));
  assert.equal(said.state, 'PASSED');
  assert.deepEqual(said.runs[0].link, `https://github.com/${REPO}/actions/runs/7/attempts/1`);
  assert.deepEqual(
    said.runs[0].tests.map((t) => t.state),
    ['passed', 'passed'],
  );
  assert.deepEqual(said.runs[0].links, [
    'Verdict: https://job/7/1',
    `Final report: https://github.com/${REPO}/actions/runs/7/artifacts/701`,
    `Shard 2: https://github.com/${REPO}/actions/runs/7/artifacts/700`,
  ]);
});

test('no run, or a request that has not finished, is no evidence', () => {
  assert.equal(state(), 'NO EVIDENCE');
  assert.equal(state(runOf(1, [attemptOf()], { status: 'in_progress', conclusion: null })), 'NO EVIDENCE');
  assert.equal(state(runOf(1, [attemptOf()], { display_title: `Real-app journeys by hand, ${BESIDE}` })), 'NO EVIDENCE');
  assert.equal(state(runOf(1), runOf(2, [attemptOf()], { status: 'queued', conclusion: null })), 'NO EVIDENCE');
});

test('another revision never counts: not in the run list, the artifact, the report or the Verdict job', () => {
  assert.throws(() => state(runOf(1, [attemptOf()], { head_sha: OTHER })), /Unexpected repository, workflow or commit/);
  assert.equal(one({ own: report([suite(WALK, 'passed', 'passed')], { sha: OTHER }) }), 'NO EVIDENCE');
  const artifact = attemptOf();
  artifact.kept[0].sha = OTHER;
  assert.equal(state(runOf(1, [artifact])), 'NO EVIDENCE');
  const job = attemptOf();
  job.job.head_sha = OTHER;
  assert.equal(state(runOf(1, [job])), 'NO EVIDENCE');
});

test('a green run with a missing or expired report is no evidence', () => {
  assert.equal(one({ own: null, merged: report([suite(WALK, 'passed', 'passed')]) }), 'NO EVIDENCE');
  assert.equal(one({ final: false }), 'NO EVIDENCE');
  const half = attemptOf();
  delete half.kept[1].files['failed.json'];
  assert.equal(state(runOf(1, [half])), 'NO EVIDENCE');
  assert.equal(one({ expired: ['real-app-journeys-shard-2'] }), 'NO EVIDENCE');
  assert.equal(one({ expired: ['real-app-journeys'] }), 'NO EVIDENCE');
});

test('a walk that was skipped, in part or whole, or is absent from its report is no evidence', () => {
  assert.equal(one({ own: report([suite(WALK, 'skipped', 'skipped')]) }), 'NO EVIDENCE');
  assert.equal(one({ own: report([suite(WALK, 'passed', 'skipped')]) }), 'NO EVIDENCE');
  assert.equal(one({ own: report([suite(BESIDE, 'passed')]) }), 'NO EVIDENCE');
  assert.equal(one({ missing: [WALK] }), 'NO EVIDENCE');
});

test('a shard that stopped early is no evidence', () => {
  const errors = [{ message: 'Timed out waiting 2400s for the entire test run' }];
  assert.equal(one({ own: report([suite(WALK, 'passed', 'passed')], { errors }) }), 'NO EVIDENCE');
});

test('a failure is FAILED, wherever it stands and whatever the jobs say', () => {
  const bad = report([suite(WALK, 'passed', 'failed')]);
  const good = report([suite(WALK, 'passed', 'passed')]);
  assert.equal(one({ own: bad, verdict: 'failure' }), 'FAILED');
  assert.equal(one({ own: bad }), 'FAILED');
  assert.equal(one({ own: bad, merged: good }), 'FAILED');
  assert.equal(one({ own: good, merged: bad }), 'FAILED');
  assert.equal(one({ retry: bad }), 'FAILED');
  assert.equal(one({ failed: [{ file: WALK, walk: 'test 1', state: 'flaky', why: 'it failed before' }] }), 'FAILED');
});

test('a test that passed on its second try is FAILED', () => {
  assert.equal(one({ own: report([suite(WALK, 'passed', 'flaky')]) }), 'FAILED');
});

test('reports that contradict each other are no evidence', () => {
  assert.equal(one({ retry: report([suite(WALK, 'passed')]) }), 'NO EVIDENCE');
  assert.equal(one({ merged: report([suite(WALK, 'passed')]) }), 'NO EVIDENCE');
});

test('a walk that passed beside a red Verdict or in a red run proves no pass', () => {
  assert.equal(one({ verdict: 'failure' }), 'NO EVIDENCE');
  assert.equal(one({ job: 'failure' }), 'NO EVIDENCE');
  assert.equal(state(runOf(1, [attemptOf({ verdict: 'failure' })], { conclusion: 'success' })), 'NO EVIDENCE');
  assert.equal(state(runOf(1, [attemptOf({ verdict: 'skipped', job: 'success' })])), 'NO EVIDENCE');
  assert.equal(state(runOf(1, [attemptOf()], { conclusion: 'failure' })), 'NO EVIDENCE');
});

test('an earlier attempt or another run that failed the walk is not made good by a green one', () => {
  const bad = attemptOf({ own: report([suite(WALK, 'passed', 'failed')]), verdict: 'failure' });
  assert.equal(state(runOf(1, [bad, attemptOf()])), 'FAILED');
  assert.equal(state(runOf(1), runOf(2, [bad])), 'FAILED');
  assert.equal(state(runOf(1, [bad]), runOf(2)), 'FAILED');
  // It may have failed there, and nobody can say any more.
  assert.equal(state(runOf(1, [attemptOf({ own: null, final: false, verdict: 'failure' }), attemptOf()])), 'NO EVIDENCE');
});

test('a run that went red for another walk does not take away a pass of this one', () => {
  const beside = attemptOf({ verdict: 'failure', failed: [{ file: BESIDE, walk: 'test 1', state: 'failed' }] });
  assert.equal(state(runOf(1, [beside]), runOf(2)), 'PASSED');
});

test('a run list that is not whole is never judged', () => {
  const { get, json } = github([runOf(1)]);
  const cut = (path) => (path.includes('head_sha') ? { ...get(path), total_count: 2 } : get(path));
  assert.throws(() => evidenceOf({ sha: SHA, files, wanted: [WALK], full: files }, { get: cut, json }), /Incomplete run list/);
});
