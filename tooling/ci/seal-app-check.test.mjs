// seal-app-check.mjs: only the newest seal run on a head writes the App's `CI merge seal`; it opens in progress, is
// reused within its run, and closes with the seal job's final result (failing closed on anything unknown) as the App's
// newest check; merge-seal.yml gives the App's key to the steps that need it alone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { APP_ID, SEAL, caller, close, conclusionOf, newerRun, open, openCheckOf, prior } from './seal-app-check.mjs';

const REPO = 'o/r';
const SHA = 'a'.repeat(40);
const RUN = '123';
const RUN_URL = 'https://github.com/o/r/actions/runs/123';
const ctx = { repo: REPO, sha: SHA, runId: RUN, runUrl: RUN_URL };

/** A fake GitHub: the App's calls answer GETs with `listed` and give a new check run id 900; its run list answers `runs`. */
function fake({ listed = [], runs = [{ id: 123, event: 'pull_request_target' }] } = {}) {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') return { check_runs: listed };
    if (method === 'POST') return { id: 900 };
    return {};
  };
  const reads = [];
  const read = async (method, path) => {
    reads.push(`${method} ${path}`);
    return { workflow_runs: runs };
  };
  return { call, read, calls, reads };
}

const check = (over) => ({ id: 1, name: SEAL, app: { id: APP_ID }, external_id: RUN, status: 'in_progress', ...over });
const NEWER = [
  { id: 123, event: 'pull_request_target' },
  { id: 200, event: 'pull_request_target' },
];

test('the conclusion is the seal job result, and anything unknown fails', () => {
  assert.equal(conclusionOf('success'), 'success');
  assert.equal(conclusionOf('failure'), 'failure');
  assert.equal(conclusionOf('cancelled'), 'cancelled');
  for (const s of ['', undefined, 'skipped', 'neutral', 'Success']) assert.equal(conclusionOf(s), 'failure', String(s));
});

test("only this run's unfinished App seal is reused, the newest of them", () => {
  assert.equal(openCheckOf([check({ id: 5 }), check({ id: 7 })], RUN).id, 7);
  assert.equal(openCheckOf([check({ status: 'completed' })], RUN), null, 'a finished verdict is never reopened');
  assert.equal(openCheckOf([check({ external_id: '999' })], RUN), null, "another run's check");
  assert.equal(openCheckOf([check({ app: { id: 15368 } })], RUN), null, "GitHub Actions' check");
  assert.equal(openCheckOf([check({ name: 'CI jobs' })], RUN), null, 'another name');
  assert.equal(openCheckOf(undefined, RUN), null);
});

test('a newer pull_request_target seal run on the head is the one that writes', () => {
  assert.equal(newerRun(NEWER, RUN).id, 200);
  assert.equal(
    newerRun(
      [
        { id: 123, event: 'pull_request_target' },
        { id: 99, event: 'pull_request_target' },
      ],
      RUN,
    ),
    null,
  );
  assert.equal(newerRun([{ id: 500, event: 'pull_request' }], RUN), null, 'another event is not the seal');
  assert.equal(newerRun(undefined, RUN), null);
});

test('a re-run of an older run is the newest: newer is the attempt that started later, not the higher id (intafaced #12580)', () => {
  const rerun = [
    { id: 123, event: 'pull_request_target', run_started_at: '2026-12-02T19:36:21Z' }, // attempt 2
    { id: 200, event: 'pull_request_target', run_started_at: '2026-12-02T19:34:51Z' }, // attempt 1, its seal skipped
  ];
  assert.equal(newerRun(rerun, '123'), null, 'the re-run writes, open and close alike');
  assert.equal(newerRun(rerun, '200').id, 123, 'the higher id, started earlier, defers to the re-run');
  const same = [
    { id: 123, event: 'pull_request_target', run_started_at: '2026-12-02T19:00:00Z' },
    { id: 200, event: 'pull_request_target', run_started_at: '2026-12-02T19:00:00Z' },
  ];
  assert.equal(newerRun(same, '123').id, 200, 'a tie falls back to the id');
  assert.equal(
    newerRun([{ id: 200, event: 'pull_request_target', run_started_at: '2026-12-02T19:00:00Z' }], '123').id,
    200,
    'this run unlisted: the id decides',
  );
});

test('--open makes an in-progress check on the head, named by the run, when the run has none open', async () => {
  const f = fake({ listed: [check({ status: 'completed' })] });
  assert.deepEqual(await open({ ...f, ...ctx }), { id: 900 });
  assert.match(f.reads[0], /^GET \/repos\/o\/r\/actions\/workflows\/merge-seal\.yml\/runs\?head_sha=a{40}&event=pull_request_target/);
  assert.match(f.calls[0].path, /^\/repos\/o\/r\/commits\/a{40}\/check-runs\?/);
  assert.match(f.calls[0].path, new RegExp(`app_id=${APP_ID}`));
  assert.match(f.calls[0].path, /filter=all/);
  const made = f.calls[1];
  assert.equal(made.method, 'POST');
  assert.equal(made.path, '/repos/o/r/check-runs');
  assert.deepEqual(
    { name: made.body.name, head_sha: made.body.head_sha, external_id: made.body.external_id, status: made.body.status },
    { name: SEAL, head_sha: SHA, external_id: RUN, status: 'in_progress' },
  );
  assert.equal(made.body.details_url, RUN_URL);
});

test('--open reuses the check this run opened while it waited, so the run keeps one', async () => {
  const f = fake({ listed: [check({ id: 42 })] });
  assert.deepEqual(await open({ ...f, ...ctx }), { id: 42 });
  assert.deepEqual(
    f.calls.map((c) => `${c.method} ${c.path.split('?')[0]}`),
    [`GET /repos/o/r/commits/${SHA}/check-runs`, 'PATCH /repos/o/r/check-runs/42'],
  );
  assert.equal(f.calls[1].body.status, 'in_progress');
});

test('an older run writes nothing, open or close: the newest run on the head decides, as for the Actions seal', async () => {
  for (const step of [open, close]) {
    const f = fake({ listed: [check({ id: 42 })], runs: NEWER });
    const r = await step({ ...f, ...ctx, jobStatus: 'success' });
    assert.match(r.skipped, /run 200 is newer/);
    assert.deepEqual(f.calls, [], 'no App call');
  }
});

test("--close completes this run's check when it is the newest, else posts the verdict as a new newest check", async () => {
  for (const [jobStatus, conclusion] of [
    ['success', 'success'],
    ['failure', 'failure'],
    ['cancelled', 'cancelled'],
    ['', 'failure'],
  ]) {
    const a = fake({ listed: [check({ id: 40, external_id: '99', status: 'completed' }), check({ id: 42 })] });
    assert.deepEqual(await close({ ...a, ...ctx, jobStatus }), { conclusion });
    assert.deepEqual(
      a.calls.map((c) => `${c.method} ${c.path.split('?')[0]}`),
      [`GET /repos/o/r/commits/${SHA}/check-runs`, 'PATCH /repos/o/r/check-runs/42'],
    );
    assert.equal(a.calls[1].body.status, 'completed');
    assert.equal(a.calls[1].body.conclusion, conclusion);

    // None open (its open failed), or another check made after it: a new completed one, so the newest is this verdict.
    for (const listed of [[], [check({ id: 42 }), check({ id: 43, external_id: '99' })]]) {
      const b = fake({ listed });
      await close({ ...b, ...ctx, jobStatus });
      assert.deepEqual(
        b.calls.map((c) => `${c.method} ${c.path.split('?')[0]}`),
        [`GET /repos/o/r/commits/${SHA}/check-runs`, 'POST /repos/o/r/check-runs'],
      );
      assert.deepEqual(
        {
          name: b.calls[1].body.name,
          head_sha: b.calls[1].body.head_sha,
          status: b.calls[1].body.status,
          conclusion: b.calls[1].body.conclusion,
        },
        { name: SEAL, head_sha: SHA, status: 'completed', conclusion },
      );
    }
  }
});

test('a GitHub call retries a 5xx and a network error, never a refusal or a limit', async () => {
  const answers = (list) => {
    let i = 0;
    return async () => {
      const a = list[i++];
      if (a instanceof Error) throw a;
      return { status: a, text: async () => (a < 300 ? '{"id":1}' : 'no') };
    };
  };
  assert.deepEqual(await caller('t', { fetchFn: answers([502, new Error('socket'), 201]), wait: async () => {} })('POST', '/x'), { id: 1 });
  for (const s of [403, 429, 422, 404]) {
    let n = 0;
    const once = answers([s, 201]);
    const fetchFn = async (...a) => (n++, once(...a));
    await assert.rejects(caller('t', { fetchFn, wait: async () => {} })('POST', '/x'), new RegExp(`GitHub ${s}`));
    assert.equal(n, 1, `${s} is not retried`);
  }
  await assert.rejects(caller('t', { fetchFn: answers([500, 502, 503]), wait: async () => {} })('GET', '/x'), /GitHub 503/);
});

test("merge-seal.yml: the App's key reaches only its mint steps, the token only seal-app-check, and the verdict is the seal job's final result", () => {
  const text = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const steps = text.split(/\n(?=\s+- (?:name|uses): )/);
  const keyed = steps.filter((s) => s.includes('secrets.MERGE_SEAL_APP_KEY'));
  assert.equal(keyed.length, 4, "one mint in each of the now, seal and publish jobs, and the now job's read (--prior)");
  for (const s of keyed) {
    assert.match(s, /uses: actions\/create-github-app-token@[0-9a-f]{40} /, 'the official action, pinned by full sha');
    assert.match(s, /app-id: 6023382\b/);
    assert.match(s, /repositories: \$\{\{ github\.event\.repository\.name \}\}/, 'this repository alone');
    assert.match(s, s.includes('id: prior-token') ? /permission-checks: read\n?$/ : /permission-checks: write/);
    assert.doesNotMatch(s, /permission-(?!checks)/, 'no other permission');
    assert.match(s, /continue-on-error: true/, "the App never changes the Actions seal's result");
  }
  const tokened = steps.filter((s) => s.includes('outputs.token'));
  assert.equal(tokened.length, 4);
  for (const s of tokened) {
    // The read token goes to --prior alone; the write token to --open and --close.
    assert.match(
      s,
      /APP_TOKEN: \$\{\{ steps\.app-token\.outputs\.token \}\}[^]*--(?:open|close)(?:\n|$)|APP_TOKEN: \$\{\{ steps\.prior-token\.outputs\.token \}\}[^]*--prior(?:\n|$)/,
    );
    assert.equal([...s.matchAll(/^\s+(?:run|uses): (.*)$/gm)].length, 1, 'one command');
    assert.match(s, /^\s+run: node tooling\/ci\/seal-app-check\.mjs --(?:open|close|prior)$/m);
    assert.match(s, /continue-on-error: true/);
  }
  assert.doesNotMatch(
    text,
    /pull_request\.head\.(?:ref|repo)|ref: \$\{\{ github\.event\.pull_request/,
    "no step checks out the pull request's code",
  );
  assert.equal(text.match(/^ {4}environment: merge-seal$/gm)?.length, 3, 'the now, seal and publish jobs');
  const publish = text.slice(text.indexOf('\n  publish:\n'));
  assert.match(publish, /\n {4}needs: \[now, seal\]\n/);
  assert.match(publish, /\n {4}if: \$\{\{ always\(\) && needs\.seal\.result != 'skipped' \}\}\n/);
  assert.match(publish, /JOB_STATUS: \$\{\{ needs\.seal\.result \}\}/);
  assert.doesNotMatch(text, /job\.status/, 'the verdict is never read before the seal job has ended');
});

test("merge-seal.yml: a first attempt opens the App's check only once it seals now, so a waiting draft shows none in progress", () => {
  const text = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const now = text.slice(text.indexOf('\n  now:\n'), text.indexOf('\n  seal:\n'));
  const at = (re) => now.search(re);
  assert.ok(at(/run: node tooling\/ci\/journey-seal\.mjs --seal-now/) > 0);
  assert.ok(
    at(/run: node tooling\/ci\/journey-seal\.mjs --seal-now/) < at(/- name: Mint the seal App's token\n/),
    'the decision comes before the mint, so a waiting run mints nothing',
  );
  assert.match(
    now,
    /- name: Mint the seal App's token\n {8}id: app-token\n {8}continue-on-error: true\n {8}if: \$\{\{ !cancelled\(\) && \(steps\.now\.outcome != 'success' \|\| steps\.now\.outputs\.now == 'true'\) \}\}\n/,
    'minted when the seal runs now, or when the decision failed and the seal runs at once',
  );
  assert.match(
    now,
    /- name: Open the App's CI merge seal on this head\n {8}continue-on-error: true\n {8}if: \$\{\{ !cancelled\(\) && steps\.app-token\.outcome == 'success' \}\}\n/,
  );
});

test('a run made while an older one writes: the older run sets what it wrote to cancelled, never leaving a green newest', async () => {
  for (const step of [open, close]) {
    let reads = 0;
    const f = fake({ listed: [check({ id: 42 })] });
    // The first read (before writing) sees this run as the newest; the read after the write finds run 200.
    const read = async () => ({ workflow_runs: reads++ === 0 ? [{ id: 123, event: 'pull_request_target' }] : NEWER });
    const r = await step({ ...f, read, ...ctx, jobStatus: 'success' });
    assert.match(r.skipped, /run 200 started while this one wrote; check 42 set to cancelled/);
    const last = f.calls.at(-1);
    assert.equal(`${last.method} ${last.path}`, 'PATCH /repos/o/r/check-runs/42');
    assert.deepEqual({ status: last.body.status, conclusion: last.body.conclusion }, { status: 'completed', conclusion: 'cancelled' });
  }
});

test("#13213: the App's check spends the App's budget alone, so a spent workflow budget never leaves an old verdict standing", () => {
  const yml = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const steps = yml.split(/\n {6}- /).filter((s) => /node tooling\/ci\/seal-app-check\.mjs/.test(s));
  assert.equal(steps.length, 4);
  for (const s of steps) assert.doesNotMatch(s, /secrets\.GITHUB_TOKEN/);
});

// project-state#4332: on a push or an open the seal-now step may wait for a spent budget's reset, but only on a head the
// App's seal never stood on, read on the App's own budget; a head sealed before (the same commit pushed again) must not
// keep that verdict standing while the step waits.
test("#4332 --prior: the App's seal checks on the head, any status; another app's or name's never counts", async () => {
  assert.equal(await prior({ ...ctx, ...fake({ listed: [] }) }), false);
  assert.equal(await prior({ ...ctx, ...fake({ listed: [check({ status: 'completed', conclusion: 'success' })] }) }), true);
  assert.equal(await prior({ ...ctx, ...fake({ listed: [check({ external_id: '999' })] }) }), true, "another run's");
  assert.equal(await prior({ ...ctx, ...fake({ listed: [check({ app: { id: 15368 } })] }) }), false, "GitHub Actions' check");
  assert.equal(await prior({ ...ctx, ...fake({ listed: [check({ name: 'CI jobs' })] }) }), false, 'another name');
  const f = fake();
  await prior({ ...ctx, ...f });
  assert.deepEqual(
    f.calls.map((c) => c.method),
    ['GET'],
    'reads only',
  );
  assert.match(f.calls[0].path, /\/commits\/a{40}\/check-runs\?check_name=CI\+merge\+seal&app_id=6023382/);
});

test('#4332 merge-seal.yml: the seal-now step waits for a reset only when --prior read none on a push or an open', () => {
  const text = readFileSync(new URL('../../.github/workflows/merge-seal.yml', import.meta.url), 'utf8');
  const now = text.slice(text.indexOf('\n  now:\n'), text.indexOf('\n  seal:\n'));
  const step = (name) => now.slice(now.indexOf(`- name: ${name}\n`)).split(/\n {6}- /)[0];
  const mint = step("Mint the seal App's token to read this head's checks");
  assert.match(mint, /\n {8}continue-on-error: true\n/);
  assert.match(mint, /\n {8}if: github\.event\.action == 'opened' \|\| github\.event\.action == 'synchronize'\n/);
  assert.match(mint, /\n {10}permission-checks: read$/);
  assert.doesNotMatch(mint, /write/, 'a read token');
  const read = step("Has the App's seal stood on this head before");
  assert.match(read, /\n {8}id: prior\n {8}continue-on-error: true\n {8}if: steps\.prior-token\.outcome == 'success'\n/);
  assert.match(read, /run: node tooling\/ci\/seal-app-check\.mjs --prior\n?$/);
  // Unset (the read failed, or not a push or an open) and `true` both give no wait.
  assert.match(
    step('Seal now, or wait for the inputs'),
    /\n {10}API_BUDGET_WAIT_MIN: \$\{\{ steps\.prior\.outputs\.prior == 'false' && '61' \|\| '' \}\}\n/,
  );
  assert.ok(now.indexOf('--prior') < now.indexOf('--seal-now'));
});

// intafaced #13884 and #13843 (5 Dec 2026): run 47569949681's re-run gave the verdict, but deferred to run
// 47570076655, started later and already finished with its seal waiting, so its `publish` job was skipped; nobody wrote
// the App's seal and both green, armed PRs stayed blocked.
const WAITED = [
  { id: 47569949681, event: 'pull_request_target', status: 'in_progress', run_started_at: '2026-12-05T21:13:35Z' },
  {
    id: 47570076655,
    event: 'pull_request_target',
    status: 'completed',
    conclusion: 'success',
    run_attempt: 1,
    run_started_at: '2026-12-05T21:14:59Z',
  },
];
const jobsOf = (publish, now = 'success') => ({
  jobs: [
    { name: 'Does the seal wait for its inputs', conclusion: now },
    { name: "The seal's verdict from its App", conclusion: publish },
  ],
});
function waitedRead(publish, runs = WAITED) {
  const reads = [];
  const read = async (method, path) => {
    reads.push(path.split('?')[0]);
    return path.includes('/jobs') ? jobsOf(publish) : { workflow_runs: runs };
  };
  return { read, reads };
}

test('#13884: a newer run that finished without writing its verdict (it only waited) stops nothing: the verdict is written', async () => {
  const f = fake({ listed: [check({ id: 42, external_id: '47569949681' })] });
  const { read, reads } = waitedRead('skipped');
  const r = await close({ ...f, read, ...ctx, runId: '47569949681', jobStatus: 'success' });
  assert.deepEqual(r, { conclusion: 'success' });
  assert.equal(f.calls.at(-1).body.conclusion, 'success');
  assert.ok(reads.includes('/repos/o/r/actions/runs/47570076655/attempts/1/jobs'), "the newer run's attempt's jobs are read");
  // open alike: the waiting run never opens a check, so this run does.
  const g = fake();
  assert.ok((await open({ ...g, read: waitedRead('skipped').read, ...ctx, runId: '47569949681' })).id);
});

test('#13884: a newer finished run that did write its verdict, or whose jobs are unread, still decides', async () => {
  const failedRun = [WAITED[0], { ...WAITED[1], conclusion: 'cancelled' }];
  for (const read of [
    waitedRead('success').read,
    waitedRead('failure').read,
    waitedRead(null).read, // a publisher queued: it will write
    waitedRead('skipped', failedRun).read, // a run cancelled or failed is no wait
    async (m, path) => (path.includes('/jobs') ? jobsOf('skipped', 'failure') : { workflow_runs: WAITED }), // its now job failed
    async (m, path) => {
      if (path.includes('/jobs')) throw new Error('GitHub 502');
      return { workflow_runs: WAITED };
    },
    async () => ({ workflow_runs: WAITED }),
  ]) {
    const f = fake({ listed: [check({ id: 42, external_id: '47569949681' })] });
    const r = await close({ ...f, read, ...ctx, runId: '47569949681', jobStatus: 'success' });
    assert.match(r.skipped, /run 47570076655 is newer/);
    assert.deepEqual(f.calls, []);
  }
});

test('#13884: --close gives a newer run still running a minute to finish, then writes if it only waited', async () => {
  let n = 0;
  const running = [WAITED[0], { ...WAITED[1], status: 'in_progress' }];
  const read = async (method, path) => (path.includes('/jobs') ? jobsOf('skipped') : { workflow_runs: n++ < 2 ? running : WAITED });
  const waits = [];
  const f = fake({ listed: [check({ id: 42, external_id: '47569949681' })] });
  const r = await close({ ...f, read, wait: async (ms) => waits.push(ms), ...ctx, runId: '47569949681', jobStatus: 'success' });
  assert.deepEqual(r, { conclusion: 'success' });
  assert.ok(waits.length >= 1 && waits.length <= 4);
  // Still running after a minute: it decides, as before.
  const stuck = [];
  const g = fake({ listed: [check({ id: 42, external_id: '47569949681' })] });
  const r2 = await close({
    ...g,
    read: async () => ({ workflow_runs: running }),
    wait: async (ms) => stuck.push(ms),
    ...ctx,
    runId: '47569949681',
    jobStatus: 'success',
  });
  assert.match(r2.skipped, /run 47570076655 is newer/);
  assert.equal(stuck.length, 4);
});
