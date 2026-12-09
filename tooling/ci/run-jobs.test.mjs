import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runJobs, runJobsUntil } from './run-jobs.mjs';

// A reply like GitHub's after a re-run (project-state#3258): 502 past 30 a page, else the page asked.
function github(all) {
  const asked = [];
  const get = (path) => {
    asked.push(path);
    const u = new URL(path, 'https://api.github.com');
    const per = Number(u.searchParams.get('per_page') ?? 30);
    if (per > 30) throw new Error(`GitHub 502 on GET ${path}`);
    const page = Number(u.searchParams.get('page') ?? 1);
    return { total_count: all.length, jobs: all.slice((page - 1) * per, page * per) };
  };
  return { asked, get };
}
const jobsOf = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `shard ${i + 1}` }));

test('#13349 runJobsUntil: a page that holds a job it stops at ends the read; with none, the list is read whole', async () => {
  const running = (n, at) => jobsOf(n).map((j) => ({ ...j, status: j.id === at ? 'in_progress' : 'completed' }));
  const going = (j) => j.status !== 'completed';
  // A journeys run of 75 jobs with a shard still going on page 1: one read, not three.
  let gh = github(running(75, 12));
  let got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs?filter=latest', gh.get, going);
  assert.equal(got.whole, false);
  assert.equal(got.jobs.length, 30);
  assert.deepEqual(gh.asked, ['/repos/o/r/actions/runs/1/jobs?filter=latest&per_page=30&page=1']);
  // The only job still going is on the last page: every page is read, as runJobs reads them.
  gh = github(running(75, 70));
  got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs?filter=latest', gh.get, going);
  assert.deepEqual([got.whole, got.jobs.length, gh.asked.length], [true, 75, 3]);
  // Planted: none going reads all 75, whole, the same list runJobs gives.
  gh = github(running(75, 0));
  got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs', gh.get, going);
  assert.deepEqual(got, { jobs: await runJobs('/repos/o/r/actions/runs/1/jobs', github(running(75, 0)).get), whole: true });
  assert.equal(await runJobsUntil('/r/runs/1/jobs', async () => ({ message: 'Not Found' }), going), null);
});
