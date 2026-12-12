import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JOBS_PAGE, runJobs, runJobsUntil } from './run-jobs.mjs';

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

test('#13349 runJobsUntil: a page that holds a job it stops at ends the read; with none, the list is read whole', async () => {
  const running = (n, at) => jobsOf(n).map((j) => ({ ...j, status: j.id === at ? 'in_progress' : 'completed' }));
  const going = (j) => j.status !== 'completed';
  let gh = github(running(75, 12));
  let got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs?filter=latest', gh.get, going);
  assert.equal(got.whole, false);
  assert.equal(got.jobs.length, 30);
  assert.deepEqual(gh.asked, ['/repos/o/r/actions/runs/1/jobs?filter=latest&per_page=30&page=1']);
  gh = github(running(75, 70));
  got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs?filter=latest', gh.get, going);
  assert.deepEqual([got.whole, got.jobs.length, gh.asked.length], [true, 75, 3]);
  gh = github(running(75, 0));
  got = await runJobsUntil('/repos/o/r/actions/runs/1/jobs', gh.get, going);
  assert.deepEqual(got, { jobs: await runJobs('/repos/o/r/actions/runs/1/jobs', github(running(75, 0)).get), whole: true });
  assert.equal(await runJobsUntil('/r/runs/1/jobs', async () => ({ message: 'Not Found' }), going), null);
});

const RUN_JOBS = /(?:runs|attempts)\/(?:\$\{[^}]+\}|\$\w+|\d+)\/jobs(?![\w/-])/g;
function strays(files) {
  const out = [];
  for (const { path, text } of files) {
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (!RUN_JOBS.test(line)) return;
      RUN_JOBS.lastIndex = 0;
      const ok = path.endsWith('.yml')
        ? /per_page=30\b/.test(line) && /--paginate/.test(line + lines[i + 1])
        : /runJobs(Sync|Until)?\(/.test(lines[i - 1] + line) && !/per_page=/.test(line);
      if (!ok) out.push(`${path}:${i + 1}: read a run's jobs with runJobs from tooling/ci/run-jobs.mjs (pages of 30)`);
    });
  }
  return out;
}

test("no reader asks a run's jobs list by itself (project-state#3258)", () => {
  const paths = execFileSync('git', ['ls-files', 'tooling/*.mjs', '.github/workflows/*.yml'], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .split('\n')
    .filter((p) => p && !p.endsWith('.test.mjs') && p !== 'tooling/ci/run-jobs.mjs');
  assert.ok(paths.length > 50, 'the scan read the tree');
  assert.deepEqual(strays(paths.map((path) => ({ path, text: readFileSync(path, 'utf8') }))), []);
});
