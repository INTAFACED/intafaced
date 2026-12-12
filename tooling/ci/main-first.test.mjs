import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFER_MARK,
  DISPATCH_MARK,
  RELEASE_JOB,
  TOUCH_JOB,
  decide,
  budgetSpent,
  deferWhy,
  PICK_REFUSED,
  dispatchBusy,
  mainWaiting,
  toRelease,
  windowRuns,
  RELEASE_MAX,
  RELEASE_PAGE,
  RELEASE_WINDOW_MS,
  strandedWhy,
} from './main-first.mjs';

const touch = (status, marked, deferred = false) => [
  {
    name: TOUCH_JOB,
    status,
    steps: [
      { name: DISPATCH_MARK, conclusion: marked ? 'success' : 'skipped' },
      { name: DEFER_MARK, conclusion: deferred ? 'success' : 'skipped' },
    ],
  },
];

test('mainWaiting: a main run still taking runners, and the runs that hold nothing back', async () => {
  const problems = [];
  const jobs = {
    1: [{ name: 'What this run runs', status: 'queued' }],
    2: [
      { name: 'What this run runs', status: 'in_progress' },
      { name: 'Build the stack once', status: 'completed', conclusion: 'skipped' },
    ],
    3: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: 'Journeys (shard 1 of 2)', status: 'in_progress' },
      { name: 'Journeys (shard 2 of 2)', status: 'queued' },
    ],
    4: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: 'Journeys (shard 1 of 2)', status: 'in_progress' },
      { name: 'Journeys (shard 2 of 2)', status: 'in_progress' },
    ],
    5: [{ name: 'What this run runs', status: 'completed', conclusion: 'failure' }],
    6: [{ name: 'What this run runs', status: 'in_progress' }],
    7: [{ name: 'What this run runs', status: 'completed', conclusion: 'success' }],
    10: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: RELEASE_JOB, status: 'completed', conclusion: 'success' },
      { name: 'Journeys (shard 1 of 2)', status: 'queued' },
    ],
    11: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: RELEASE_JOB, status: 'in_progress' },
      { name: 'Journeys (shard 1 of 2)', status: 'queued' },
    ],
    12: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: 'Build the stack once', status: 'in_progress' },
    ],
    13: [
      { name: 'What this run runs', status: 'completed', conclusion: 'success' },
      { name: 'Build the stack once', status: 'completed', conclusion: 'success' },
      { name: 'Journeys (shard 1 of 2)', status: 'in_progress' },
    ],
  };
  const jobsOf = async (id) => jobs[id];
  const run = (id, status, over = {}) => ({ id, status, head_branch: 'main', event: 'push', ...over });
  const cases = [
    [[run(1, 'in_progress')], /1 job\(s\) waiting/],
    [[run(2, 'in_progress')], /not queued its shards/],
    [[run(3, 'in_progress')], /1 job\(s\) waiting/],
    [[run(4, 'in_progress')], null],
    [[run(5, 'in_progress')], null],
    [[run(6, 'in_progress')], /not queued its shards/],
    [[run(7, 'in_progress')], null],
    [[run(8, 'in_progress'), run(1, 'in_progress')], /run 1 has 1 job/],
    [[run(9, 'queued')], /queued for a runner/],
    [[run(10, 'queued')], null],
    [[run(10, 'in_progress')], null],
    [[run(11, 'in_progress')], /1 job\(s\) waiting/],
    [[run(10, 'queued'), run(9, 'queued')], /run 9 is queued/],
    [[run(9, 'pending')], null],
    [[run(12, 'in_progress')], /not queued its shards yet \(its build is running\)/],
    [[run(13, 'in_progress')], null],
    [[run(1, 'in_progress', { head_branch: 'feature' })], null],
    [[run(1, 'in_progress', { event: 'pull_request' })], null],
    [[run(4, 'in_progress'), run(1, 'in_progress')], /run 1 has 1 job/],
    [[], null],
  ];
  for (const [runs, want] of cases) {
    const got = await mainWaiting(runs, jobsOf);
    if (want === null ? got !== null : !want.test(got ?? '')) problems.push(`${JSON.stringify(runs)} → ${got}`);
  }
  assert.deepEqual(problems, []);
});

test("the cap: two running, marked full dispatch runs make a third wait; a deferred, targeted, main or own run doesn't count", async () => {
  const problems = [];
  const djobs = {
    11: touch('completed', true),
    12: touch('completed', true),
    13: touch('in_progress', true),
    14: touch('completed', false),
    16: touch('completed', true, true),
  };
  const dOf = async (id) => djobs[id];
  const d = (id, over = {}) => ({ id, status: 'in_progress', event: 'workflow_dispatch', head_branch: `b${id}`, ...over });
  const capCases = [
    [[d(11), d(12)], 99, /2 hand-dispatched full runs/],
    [[d(11), d(12)], 12, null],
    [[d(11), d(13)], 99, null],
    [[d(11), d(14)], 99, null],
    [[d(11), d(16)], 99, null],
    [[d(11), d(12, { head_branch: 'main' })], 99, null],
    [[d(11), d(12, { event: 'pull_request' })], 99, null],
    [[d(11), d(12, { status: 'completed' })], 99, null],
    [[d(11), d(12), d(15)], 99, /2 hand-dispatched/],
  ];
  for (const [runs, self, want] of capCases) {
    const got = await dispatchBusy(runs, dOf, self);
    if (want === null ? got !== null : !want.test(got ?? '')) problems.push(`cap ${JSON.stringify(runs)} ${self} → ${got}`);
  }
  assert.deepEqual(problems, []);
});

test('the decision defers while main waits, goes on when it does not or GitHub cannot be read, and reads once', async () => {
  let reads = 0;
  const waiting = await decide(async () => (reads++, "main's run 1 is queued for a runner"));
  assert.ok(waiting.defer && reads === 1, `did not defer while main waits, or read more than once: ${JSON.stringify(waiting)} ${reads}`);
  assert.ok(!(await decide(async () => null)).defer, 'deferred with main not waiting');
  const broken = await decide(async () => {
    throw new Error('HTTP 502');
  });
  assert.ok(!broken.defer && /could not be read/.test(broken.why), `deferred on an unreadable API: ${JSON.stringify(broken)}`);
});

test("deferWhy: a released re-run and a targeted run don't wait for main; the cap still holds; a first full attempt waits", async () => {
  let mainRead = 0;
  const mainBusy = async () => (mainRead++, "main's run 1 has 44 job(s) waiting for a runner");
  assert.ok((await deferWhy({ attempt: '2', main: mainBusy })) === null && !mainRead, 'a released re-run deferred for main again');
  assert.ok(await deferWhy({ attempt: '2', main: mainBusy, cap: async () => 'the cap is full' }), 'a released dispatch skipped the cap');
  assert.ok(await deferWhy({ attempt: '1', main: mainBusy }), "a first attempt didn't wait for main");
  assert.ok(!(await deferWhy({ attempt: '1', main: async () => null })), 'deferred with nothing waiting');
  mainRead = 0;
  assert.ok((await deferWhy({ attempt: '1', main: mainBusy, targeted: true })) === null && !mainRead, 'a targeted run waited for main');
  assert.ok(await deferWhy({ attempt: '1', main: mainBusy, targeted: false }), "a full run didn't wait for main");
});

test('the release: the newest deferred run per branch and event, completed, recent; never main or a superseded one', async () => {
  const now = Date.parse('2026-11-09T11:00:00Z');
  const at = (m) => new Date(now - m * 60_000).toISOString();
  const r = (id, branch, mins, over = {}) => ({
    id,
    head_branch: branch,
    event: 'pull_request',
    status: 'completed',
    created_at: at(mins),
    ...over,
  });
  const rjobs = {
    21: touch('completed', false, true),
    22: touch('completed', false, true),
    23: touch('completed', false, false),
    24: touch('completed', false, true),
    25: touch('completed', false, true),
    26: touch('completed', false, true),
    27: touch('completed', false, true),
  };
  const rOf = async (id) => rjobs[id];
  const runs = [
    r(21, 'a', 30),
    r(22, 'b', 40),
    r(28, 'b', 10, { status: 'queued' }),
    r(23, 'c', 20),
    r(24, 'main', 20, { event: 'push' }),
    r(25, 'd', 8 * 60),
    r(26, 'e', 15, { event: 'workflow_dispatch' }),
    r(27, 'a', 50, { event: 'workflow_dispatch' }),
  ];
  assert.deepEqual(await toRelease(runs, rOf, now), [27, 21, 26], 'release picked');
  const big = r(29, 'f', 25);
  const brokenOf = async (id) => {
    if (id === 29) throw new Error('GitHub 502 on /actions/runs/29/jobs?filter=latest&per_page=100');
    return rjobs[id];
  };
  const past502 = await toRelease([...runs, big], brokenOf, now).catch((e) => e.message);
  assert.deepEqual(past502, [27, 21, 26], 'a 502 on one run stopped the release');
  const refusedOf = async (id) => {
    if (id === 29) throw new Error('GitHub 429 on /actions/runs/29/jobs: stopping, not retrying');
    return rjobs[id];
  };
  const refused = await toRelease([...runs, big], refusedOf, now).catch(() => 'stopped');
  assert.equal(refused, 'stopped', 'a 429 did not stop the release');
  const gone = [];
  let t = 0;
  const slowOf = async (id) => ((t += 60_000), rjobs[id]);
  const got = await toRelease(runs, slowOf, now, { release: async (id) => gone.push(id), deadline: 90_000, clock: () => t });
  assert.deepEqual(gone, [27, 21], 'each run found went before the time ran out, and none was read after');
  assert.deepEqual(got, gone);
});

test('the release reads every run in its window, page by page, not the newest 100 alone (project-state#2548, 5 Dec 2026)', async () => {
  const now = Date.parse('2026-12-05T08:55:28Z');
  const at = (m) => new Date(now - m * 60_000).toISOString();
  const old = { id: 1, head_branch: 'fix/13339', event: 'pull_request', status: 'completed', created_at: at(107) };
  const newer = Array.from({ length: 119 }, (_, i) => ({
    id: 1000 - i,
    head_branch: `j/${i}`,
    event: 'pull_request',
    status: 'completed',
    created_at: at(i * 0.5),
  }));
  const all = [...newer, old];
  const asked = [];
  const page = async (n) => {
    asked.push(n);
    return { workflow_runs: all.slice((n - 1) * RELEASE_PAGE, n * RELEASE_PAGE) };
  };
  const jobsOf = async (id) => touch('completed', false, id === 1);
  assert.deepEqual(await toRelease((await page(1)).workflow_runs, jobsOf, now), [], 'one page saw the old run');
  asked.length = 0;
  const runs = await windowRuns(page, now);
  assert.equal(runs.length, 120, 'every run in the window');
  assert.deepEqual(asked, [1, 2], 'it reads until a short page');
  assert.deepEqual(await toRelease(runs, jobsOf, now), [1], 'the deferred run is released');
  const past = Array.from({ length: RELEASE_PAGE }, (_, i) => ({ id: i, created_at: at(i * 5) }));
  asked.length = 0;
  await windowRuns(async (n) => (asked.push(n), { workflow_runs: past }), now);
  assert.deepEqual(asked, [1], 'it read past the window');
  // External: GitHub ends a filtered list at 1000 runs: at most 10 pages.
  asked.length = 0;
  const fresh = Array.from({ length: RELEASE_PAGE }, (_, i) => ({ id: i, created_at: at(0) }));
  await windowRuns(async (n) => (asked.push(n), { workflow_runs: fresh }), now);
  assert.equal(asked.length, 10, 'it read past 1000 runs');
});

test('the release fits its 10-minute limit on a crowded window: candidates read 8 at once, one jobs page each (#14697)', async () => {
  const { releaseJobs, RELEASE_READS = 8 } = await import('./main-first.mjs');
  const now = Date.parse('2026-12-08T10:37:53Z');
  const at = (s) => new Date(now - s * 1000).toISOString();
  const runs = Array.from({ length: 400 }, (_, i) => ({
    id: 5000 + i,
    head_branch: `fix/${i}`,
    event: 'pull_request',
    status: 'completed',
    created_at: at(400 - i),
  }));
  const deferredIds = new Set(runs.filter((_, i) => i % 7 === 0).map((r) => r.id));
  let inFlight = 0;
  let peak = 0;
  const jobsOf = async (id) => {
    peak = Math.max(peak, ++inFlight);
    await new Promise((r) => setImmediate(r));
    inFlight--;
    return touch('completed', false, deferredIds.has(id));
  };
  const want = [...deferredIds].sort((a, b) => a - b).slice(0, RELEASE_MAX);
  assert.deepEqual(await toRelease(runs, jobsOf, now, { reads: 1 }), want);
  assert.equal(peak, 1, 'the planted release read more than one run at once');
  peak = 0;
  assert.deepEqual(await toRelease(runs, jobsOf, now, { reads: RELEASE_READS }), want, 'oldest first, at most RELEASE_MAX, as before');
  assert.equal(peak, RELEASE_READS, 'the release still reads one run at a time');
  let t = 0;
  let readAfter = 0;
  const gone = [];
  const timed = async (id) => {
    if (t > 60_000) readAfter++;
    await new Promise((r) => setImmediate(r));
    t += 1_000;
    return touch('completed', false, deferredIds.has(id));
  };
  const timedOut = await toRelease(runs, timed, now, {
    reads: RELEASE_READS,
    deadline: 60_000,
    clock: () => t,
    release: async (id) => gone.push(id),
  });
  assert.equal(readAfter, 0, `${readAfter} reads started after the deadline`);
  assert.ok(timedOut.length > 0 && timedOut.length < want.length, `released ${timedOut.length} of ${want.length}`);
  assert.deepEqual(
    [...gone].sort((a, b) => a - b),
    timedOut,
    'each run found went',
  );
  let after = 0;
  let refusedYet = false;
  const refusing = async (id) => {
    if (refusedYet) after++;
    await new Promise((r) => setImmediate(r));
    if (id === 5100) {
      refusedYet = true;
      throw new Error('GitHub 429 on /actions/runs/5100/jobs: stopping, not retrying');
    }
    return touch('completed', false, false);
  };
  assert.equal(await toRelease(runs, refusing, now, { reads: RELEASE_READS }).catch(() => 'stopped'), 'stopped');
  assert.ok(after < RELEASE_READS, `${after} reads started after the 429`);
  const big = [touch('completed', false, true)[0], ...Array.from({ length: 95 }, (_, i) => ({ name: `Journeys (shard ${i + 1} of 90)` }))];
  const asked = [];
  const getJson = async (path) => {
    asked.push(path);
    const page = Number(/[?&]page=(\d+)/.exec(path)[1]);
    return { total_count: big.length, jobs: big.slice((page - 1) * 30, page * 30) };
  };
  const got = await releaseJobs(7, getJson);
  assert.equal(asked.length, 1, `read ${asked.length} pages of run 7's jobs`);
  assert.match(asked[0], /^\/actions\/runs\/7\/jobs\?filter=latest&per_page=30&page=1$/);
  assert.deepEqual(await toRelease([{ ...runs[0], id: 7 }], async () => got, now), [7], 'its touch job marks it deferred');
  assert.equal(await releaseJobs(8, async () => ({ message: 'Server Error' })), null);
});

test("a pull request's run whose pick met a spent API budget is deferred, targeted and re-run alike (#13110, run 47314023784)", async () => {
  const answer = (status, remaining) => async () => new Response('{}', { status, headers: { 'x-ratelimit-remaining': remaining } });
  const spent = () => budgetSpent(answer(403, '0'));
  assert.equal(await deferWhy({ attempt: '1', targeted: true, main: async () => null }), null);
  for (const attempt of ['1', '2'])
    assert.match(await deferWhy({ attempt, targeted: true, main: async () => null, budget: spent }), /hourly API budget is spent/);
  for (const ok of [answer(200, '900'), answer(403, '900'), answer(502, '')])
    assert.equal(await deferWhy({ targeted: true, main: async () => null, budget: () => budgetSpent(ok) }), null);
});

test('strandedWhy: a deferred run past the release window is let go when main is not waiting (#13221)', async () => {
  const now = Date.parse('2026-12-06T16:09:00Z');
  const run = { id: 47382776475, created_at: '2026-12-04T17:03:16Z' };
  assert.deepEqual(
    await toRelease(
      [{ ...run, head_branch: 'fix/13181', event: 'pull_request', status: 'completed' }],
      async () => assert.fail('not read'),
      now,
    ),
    [],
  );
  assert.match(await strandedWhy(run, async () => null, now), /deferred run 47382776475 was created 47 h ago/);
  assert.equal(await strandedWhy(run, async () => "main's run 9 is queued for a runner", now), null);
  let asked = false;
  const young = { id: 1, created_at: new Date(now - RELEASE_WINDOW_MS + 60_000).toISOString() };
  assert.equal(await strandedWhy(young, async () => ((asked = true), null), now), null);
  assert.equal(asked, false, 'a run in the window costs no read of main');
  assert.equal(await strandedWhy({ id: 2 }, async () => null, now), null);
});

test("#15528: a pick GitHub's budget refused is deferred, even when a reset lets main-first's own read through (run 49027793416)", async () => {
  const { execFileSync } = await import('node:child_process');
  const { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  // The pick's read, as run 49027793416 met it: `gh api` printed the 403 on stdout and failed.
  const dir = mkdtempSync(join(tmpdir(), 'pick-refused-'));
  try {
    const gh = join(dir, 'gh');
    const refusal = '{"message":"API rate limit exceeded for installation. If you reach out to GitHub Support","status":"403"}';
    writeFileSync(gh, `#!/bin/sh\necho '${refusal}'\nexit 1\n`);
    chmodSync(gh, 0o755);
    const out = join(dir, 'output');
    writeFileSync(out, '');
    const script = new URL('./journey-touch.mjs', import.meta.url).pathname;
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_OUTPUT: out,
      HEAD_SHA: 'a'.repeat(40),
      GITHUB_REPOSITORY: 'o/r',
    };
    assert.throws(() => execFileSync(process.execPath, [script, '--pull-files', '15500', join(dir, 'list')], { env, stdio: 'pipe' }));
    assert.match(readFileSync(out, 'utf8'), /^budget_refused=1$/m, 'the refused pick wrote nothing the deferral reads');
    // Any other failure of the read writes nothing: the CANARY stands, as before.
    writeFileSync(gh, '#!/bin/sh\necho \'{"message":"Not Found","status":"404"}\'\nexit 1\n');
    writeFileSync(out, '');
    assert.throws(() => execFileSync(process.execPath, [script, '--pull-files', '15500', join(dir, 'list')], { env, stdio: 'pipe' }));
    assert.equal(readFileSync(out, 'utf8'), '');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  // main-first takes the pick's refusal as it stands: a budget that reset between the two steps (11231 left) defers it too.
  const reset = () => budgetSpent(async () => new Response('{}', { status: 200, headers: { 'x-ratelimit-remaining': '11231' } }));
  assert.equal(await deferWhy({ attempt: '1', targeted: true, main: async () => null, budget: reset }), null);
  for (const attempt of ['1', '2'])
    assert.equal(await deferWhy({ attempt, targeted: true, main: async () => null, budget: reset, refused: true }), PICK_REFUSED);
  // The workflow carries the pick's refusal to main-first.
  const yml = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  assert.match(yml, /PICK_BUDGET_REFUSED: \$\{\{ steps\.pick\.outputs\.budget_refused \}\}/);
});
