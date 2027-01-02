import assert from 'node:assert/strict';
import test from 'node:test';
import { APP_REPO, CI_BUILD, CI_FIRST, JUDGES, SHORT_WALK } from '../ci/passed-all.mjs';
import { PLAYED, judged, mustHavePassed, newestPassed } from './passed.mjs';

const [WALKS, CI] = JUDGES;
const sha = (letter) => letter.repeat(40);
const job = (name, conclusion = 'success') => ({ name, conclusion, run_attempt: 1 });
const FAST = { [WALKS]: [job(SHORT_WALK)], [CI]: [job(CI_FIRST), job(CI_BUILD)] };

/** GitHub's record, made up: `[judge, version, conclusion, jobs]`, oldest first. */
function github(...runs) {
  const all = runs.map(([judge, head_sha, conclusion, jobs = FAST[judge]], at) => ({
    judge,
    jobs,
    id: at + 1,
    run_number: at + 1,
    head_sha,
    conclusion,
    status: conclusion ? 'completed' : 'in_progress',
    event: 'push',
    head_branch: 'main',
    path: `.github/workflows/${judge}`,
    repository: { full_name: APP_REPO },
    head_repository: { full_name: APP_REPO },
  }));
  const asked = [];
  const ask = async (path) => {
    asked.push(path);
    const { pathname, searchParams } = new URL(path, 'https://api.github.com/');
    const of = /runs\/(\d+)\/jobs/.exec(pathname);
    if (of) {
      const { jobs } = all.find((run) => run.id === Number(of[1]));
      return { jobs, total_count: jobs.length };
    }
    const [head, status] = [searchParams.get('head_sha'), searchParams.get('status')];
    return {
      workflow_runs: all.filter(
        (run) => pathname.includes(run.judge) && (!head || run.head_sha === head) && (!status || run.conclusion === status),
      ),
    };
  };
  return { ask, asked };
}
const green = (version) => [
  [WALKS, version, 'success'],
  [CI, version, 'success'],
];
const onMain = () => true;
const may = (as, record, more) => mustHavePassed(sha('a'), { as, onMain, ask: record.ask, ...more });

test('production takes a version of main that passed everything, and no other', async () => {
  await may('production', github(...green(sha('a'))));
  await assert.rejects(may('production', github(...green(sha('a'))), { onMain: () => false }), /isn't a version of main/);
  await assert.rejects(may('production', github(...green(sha('b')))), /has not run/);
  await assert.rejects(may('production', github([WALKS, sha('a'), 'success'], [CI, sha('a'), 'failure'])), /ended failure/);
  await assert.rejects(may('production', github([WALKS, sha('a'), null], [CI, sha('a'), 'success'])), /still running/);
  // A later pass doesn't clear a short walk that failed: it moves money.
  const again = github([WALKS, sha('a'), 'failure', [job(SHORT_WALK, 'failure')]], ...green(sha('a')));
  await assert.rejects(may('production', again), /failed on/);
  // Nor one of CI's tests, or a long walk: which of them is about money doesn't stand in its name.
  const twice = [{ ...job('Rust (svc-ledger)', 'failure') }, { ...job('Rust (svc-ledger)'), run_attempt: 2 }];
  await assert.rejects(may('production', github([WALKS, sha('a'), 'success'], [CI, sha('a'), 'success', twice])), /svc-ledger\) failed on/);
  const walked = [{ ...job('Journeys (3/9)', 'failure') }, { ...job('Journeys (3/9)'), run_attempt: 2 }];
  await assert.rejects(may('production', github([WALKS, sha('a'), 'success', walked], [CI, sha('a'), 'success'])), /failed on/);
});

test('what cannot be read counts as not passed', async () => {
  const ask = async () => {
    throw new Error('unread');
  };
  await assert.rejects(may('production', { ask }), /unread/);
  await assert.rejects(newestPassed({ as: 'production', onMain, ask }), /unread/);
});

test('a new machine takes the newest version that passed everything', async () => {
  const record = github(
    ...green(sha('a')),
    ...green(sha('b')),
    [WALKS, sha('c'), 'success'],
    [CI, sha('c'), 'failure'],
    [WALKS, sha('d'), null],
  );
  assert.equal(await newestPassed({ as: 'production', onMain, ask: record.ask }), sha('b'));
  assert.ok(record.asked.length < 15, `${record.asked.length} of the sixty free questions an hour`);
  await assert.rejects(newestPassed({ as: 'production', onMain, ask: github([WALKS, sha('a'), 'success']).ask }), /no version of main/);
});

test('only a rehearsal runs what nobody judged', () => {
  const real = ['tooling/host/host.yml'];
  assert.deepEqual([judged('production', real), judged('copy', real)], [true, true]);
  assert.deepEqual([judged('rehearsal', real), judged('production', [...real, PLAYED])], [false, false]);
});
