import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ATTEMPT, WAIT_MINUTES, candidates, issueTitle, tick } from './journeys-revive.mjs';

const REPO = 'INTAFACED/intafaced';
const NOW = Date.parse('2026-11-11T16:30:00Z');
const run = (over = {}) => ({
  id: 43037279979,
  run_number: 4005,
  head_branch: 'main',
  head_repository: { full_name: REPO },
  head_sha: 'f20569a2d0000000000000000000000000000000',
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  run_attempt: 2,
  created_at: '2026-11-11T14:18:58Z',
  updated_at: '2026-11-11T15:23:40Z',
  ...over,
});

function fakeIo(runs, { reports = new Set(), open = new Set(), rerunStatus = 201 } = {}) {
  const calls = { rerun: [], created: [], checked: [] };
  return {
    calls,
    io: {
      listRuns: async () => runs,
      hasReport: async (r) => {
        calls.checked.push(r.id);
        return reports.has(r.id);
      },
      rerun: async (r) => {
        calls.rerun.push(r.id);
        return { ok: rerunStatus >= 200 && rerunStatus < 300, status: rerunStatus };
      },
      openIssue: async (title) => (open.has(title) ? { title } : null),
      createIssue: async (title, body) => calls.created.push({ title, body }),
      reportLikely: async (r) => {
        calls.likely = [...(calls.likely ?? []), r.id];
        return reports.has(r.id);
      },
    },
  };
}

test('a finished main run with no report is re-run once its wait has passed', async () => {
  const { io, calls } = fakeIo([run()]);
  const lines = await tick({ repo: REPO, now: NOW, io });
  assert.deepEqual(calls.rerun, [43037279979]);
  assert.deepEqual(calls.created, []);
  assert.match(lines[0], /run 4005 .* re-run of failed jobs requested/);
});

test('a run with a report is left alone', async () => {
  const { io, calls } = fakeIo([run()], { reports: new Set([43037279979]) });
  assert.deepEqual(await tick({ repo: REPO, now: NOW, io }), []);
  assert.deepEqual(calls.rerun, []);
  assert.deepEqual(calls.created, []);
});

test('cancelled, skipped and green runs, pull request and fork runs, and runs older than the window are not read', () => {
  const left = [
    run({ conclusion: 'cancelled' }),
    run({ conclusion: 'skipped' }),
    run({ conclusion: 'success' }),
    run({ event: 'pull_request' }),
    run({ head_branch: 'feature' }),
    run({ head_repository: { full_name: 'someone/fork' } }),
    run({ created_at: '2026-11-09T14:00:00Z' }),
  ];
  assert.deepEqual(candidates(left, { repo: REPO, now: NOW }), []);
  for (const conclusion of ['failure', 'timed_out', 'startup_failure'])
    assert.equal(candidates([run({ conclusion })], { repo: REPO, now: NOW }).length, 1, conclusion);
});

test('the tries are bounded: no re-run is asked for at or past the last attempt; the run is named in one issue, once', async () => {
  assert.equal(MAX_ATTEMPT, 5);
  for (let attempt = 1; attempt < MAX_ATTEMPT; attempt++) assert.ok(WAIT_MINUTES[attempt] > 0, `attempt ${attempt} has a wait`);
  const late = Date.parse('2026-11-12T12:00:00Z');
  for (const attempt of [MAX_ATTEMPT, MAX_ATTEMPT + 1]) {
    const { io, calls } = fakeIo([run({ run_attempt: attempt })]);
    const lines = await tick({ repo: REPO, now: late, io });
    assert.deepEqual(calls.rerun, [], `attempt ${attempt}: no re-run`);
    assert.equal(calls.created.length, 1);
    assert.equal(calls.created[0].title, 'Journeys run on main has no report: run 4005');
    assert.match(calls.created[0].body, /actions\/runs\/43037279979/);
    assert.match(lines[0], /after its last try, issue opened/);
  }
  const { io, calls } = fakeIo([run({ run_attempt: MAX_ATTEMPT })], { open: new Set([issueTitle(run())]) });
  await tick({ repo: REPO, now: late, io });
  assert.deepEqual(calls.created, [], 'an open issue is not opened again');
});

test('a re-run GitHub does not take is named at once, not asked for again every hour', async () => {
  const { io, calls } = fakeIo([run()], { rerunStatus: 422 });
  const lines = await tick({ repo: REPO, now: NOW, io });
  assert.deepEqual(calls.rerun, [43037279979]);
  assert.equal(calls.created.length, 1);
  assert.match(lines[0], /did not take its re-run \(422\), issue opened/);
});

