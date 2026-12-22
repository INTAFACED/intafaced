import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JOBS_PAGE, jobsPage, runJobs, runJobsSync } from './run-jobs.mjs';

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

test("22 Nov replayed: run 44481200108's 97 jobs after its re-run are read whole, in pages GitHub answers", async () => {
  const { asked, get } = github(jobsOf(97));
  const jobs = await runJobs('/repos/o/r/actions/runs/44481200108/jobs?filter=latest', get);
  assert.deepEqual(
    jobs.map((j) => j.id),
    jobsOf(97).map((j) => j.id),
  );
  assert.deepEqual(
    asked,
    [1, 2, 3, 4].map((p) => `/repos/o/r/actions/runs/44481200108/jobs?filter=latest&per_page=30&page=${p}`),
  );
  assert.equal(JOBS_PAGE, 30);
});

test('a page with no jobs list makes the read null; a failed page throws as its reader does; a path with its own page is refused', async () => {
  assert.equal(await runJobs('/r/runs/1/jobs', async () => ({ message: 'Not Found' })), null);
  assert.equal(
    runJobsSync('/r/runs/1/jobs', () => undefined),
    null,
  );
  let n = 0;
  const second = async () => (++n === 1 ? { total_count: 40, jobs: jobsOf(30) } : null);
  assert.equal(await runJobs('/r/runs/1/jobs', second), null, 'a missing later page is not a whole read');
  await assert.rejects(() => runJobs('/r/runs/1/jobs', async () => Promise.reject(new Error('GitHub 502'))), /GitHub 502/);
  assert.throws(() => jobsPage('/r/runs/1/jobs?filter=latest&per_page=100', 1), /names its own page/);
  await assert.rejects(() => runJobs('/r/runs/1/jobs', async () => ({ total_count: 9999, jobs: jobsOf(30) })), /not whole/);
});

