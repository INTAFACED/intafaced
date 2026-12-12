import test from 'node:test';
import { API, budget, decide, failingTestPaths, main, missingLabels, ownerFor, probedJobs, redShas, settlesRed } from './main-trust.mjs';

const eq = (got, want, m) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${m}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
};

test('the decision table, the probed jobs, the red shas, the failing test paths, the owner and the labels', () => {
  eq(decide({ conclusion: 'failure', attempt: 1 }), 'rerun', 'first red re-runs');
  eq(
    probedJobs([
      { name: 'Doctrine gates', conclusion: 'failure' },
      { name: 'Doctrine gates', conclusion: 'failure' },
      { name: 'Tests (shard 1)', conclusion: 'failure' },
      { name: 'Format', conclusion: 'success' },
    ]),
    ['Doctrine gates'],
    'a failed Doctrine gates job is probed by its command; a job with no probe is left to its test files',
  );
  eq(probedJobs([{ name: 'Doctrine gates', conclusion: 'success' }]), [], 'a green job is not probed');
  eq(
    probedJobs([
      { name: 'Typecheck & build', conclusion: 'failure' },
      { name: 'Tests (2/16)', conclusion: 'failure' },
    ]),
    ['Typecheck & build'],
    "main's build red (run 42828463480, 10 Nov) starts the bisect by its own command",
  );
  eq(decide({ conclusion: 'failure', attempt: 2 }), 'real-red', 'second red is real');
  eq(decide({ conclusion: 'success', attempt: 2 }), 'green-after-rerun', 'green after re-run');
  eq(decide({ conclusion: 'success', attempt: 1 }), 'green', 'plain green');
  eq(decide({ conclusion: 'cancelled', attempt: 1 }), 'ignore', 'cancelled ignored');
  eq(
    redShas(['Main failed twice on `46b3f74801` (x)', 'Main failed twice on `46b3f74801`', 'Main failed twice on `abcdef1234`']),
    ['46b3f74801', 'abcdef1234'],
    'red shas, deduped',
  );
  eq(redShas([null, 'nothing here']), [], 'no red named');
  eq(
    [settlesRed(['ahead', 'identical']), settlesRed(['ahead', 'behind']), settlesRed(['diverged']), settlesRed([])],
    [true, false, false, false],
    'a green settles only reds at or behind it',
  );
  const resolve = (rel, pkgs) => (pkgs.includes('svc-protocol') ? 'services/svc-protocol' : 'packages/x');
  eq(
    failingTestPaths(
      ['Run tests', 'Failing: Failed:    svc-protocol#test; FAIL  src/lending/a.onchain.test.ts > S > cascade; FAIL  src/b.test.ts > x;'],
      resolve,
    ),
    ['services/svc-protocol/src/b.test.ts', 'services/svc-protocol/src/lending/a.onchain.test.ts'],
    'parses the Failing step',
  );
  eq(failingTestPaths(['Why: AssertionError: x'], resolve), [], 'other steps ignored');
  eq(ownerFor('services/svc-a/x.test.ts', { 'services/svc-a/': 'alice' }, 'bob'), 'alice', 'override wins');
  eq(ownerFor('services/svc-b/x.test.ts', { 'services/svc-a/': 'alice' }, 'bob'), 'bob', 'last committer otherwise');
  eq(ownerFor('x.test.ts', {}, null), null, 'unknown owner stays null');
  eq(missingLabels([], ['main-unknown-red'], ['main-unknown-red', 'regression']), ['main-unknown-red'], 'a bare issue gets its label');
  eq(
    missingLabels([{ name: 'regression' }], ['main-unknown-red'], ['main-unknown-red', 'regression']),
    [],
    'a traced red keeps regression',
  );
});

test('a red main run waits out a spent API budget once and still opens its issue; any other 403 stops at once', async () => {
  async function run(env, refusal, lastGreen = 'behind') {
    const calls = [];
    const waits = [];
    const realFetch = globalThis.fetch;
    const realEnv = { ...process.env };
    const realLog = console.log;
    let refused = false;
    globalThis.fetch = async (url, init) => {
      const path = String(url).replace(API, '');
      calls.push(`${init.method} ${path.split('?')[0]}`);
      const reply = (status, json, headers = {}) => new Response(json === undefined ? '' : JSON.stringify(json), { status, headers });
      if (!refused) {
        refused = true;
        return reply(403, { message: 'API rate limit exceeded for installation.' }, refusal);
      }
      if (path.includes('/jobs?'))
        return reply(200, { jobs: [{ name: 'Tests (1/16)', conclusion: 'failure', steps: [{ name: 'Run tests' }] }] });
      if (path.startsWith('/search/issues')) return reply(200, { items: [] });
      if (path.includes('/git/ref/heads/last-green')) return reply(200, { object: { sha: 'b'.repeat(40) } });
      if (path.includes('/compare/')) return reply(200, { status: lastGreen });
      if (path === '/repos/o/r/issues' && init.method === 'POST') return reply(201, { number: 13825 });
      return reply(init.method === 'GET' ? 200 : 201, {});
    };
    Object.assign(process.env, {
      GITHUB_REPOSITORY: 'o/r',
      RUN_ID: '47537955803',
      HEAD_SHA: '24fd815949'.padEnd(40, '0'),
      GH_TOKEN: 't',
      ...env,
    });
    console.log = () => {};
    budget.sleep = async (ms) => void waits.push(ms);
    try {
      await main();
      return { calls, waits };
    } catch (e) {
      return { calls, waits, error: e.message };
    } finally {
      globalThis.fetch = realFetch;
      process.env = realEnv;
      console.log = realLog;
      budget.sleep = undefined;
    }
  }
  const reset = String(Math.floor(Date.now() / 1000) + 600);
  const spent = { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset };
  const red = { CONCLUSION: 'failure', RUN_ATTEMPT: '2', API_BUDGET_WAIT_MIN: '61' };
  const got = await run(red, spent);
  eq(got.error, undefined, 'the red goes on after the reset');
  eq(got.waits.length, 1, 'it waits once');
  eq(got.waits[0] > 590e3 && got.waits[0] <= 605e3, true, `it waits for the reset, 10 min away (waited ${got.waits[0]} ms)`);
  eq(
    got.calls.slice(0, 2),
    ['GET /repos/o/r/git/ref/heads/last-green', 'GET /repos/o/r/git/ref/heads/last-green'],
    'the refused read is asked again',
  );
  eq(got.calls.includes('POST /repos/o/r/issues'), true, '"Main is red" opens');
  const late = await run(red, spent, 'ahead');
  eq(
    [late.error, late.calls.includes('POST /repos/o/r/issues')],
    [undefined, false],
    'a red that woke after a green moved last-green past it opens nothing',
  );
  const first = await run({ CONCLUSION: 'failure', RUN_ATTEMPT: '1', API_BUDGET_WAIT_MIN: '61' }, spent);
  eq(
    [first.error, first.calls],
    [
      undefined,
      ['POST /repos/o/r/actions/runs/47537955803/rerun-failed-jobs', 'POST /repos/o/r/actions/runs/47537955803/rerun-failed-jobs'],
    ],
    "a first red's re-run is asked again after the reset",
  );
  const green = await run({ CONCLUSION: 'success', RUN_ATTEMPT: '1', API_BUDGET_WAIT_MIN: '' }, spent);
  eq([/stopping, not retrying/.test(green.error ?? ''), green.waits.length], [true, 0], 'a green, which sets no wait, stops at once');
  const secondary = await run(red, { 'x-ratelimit-remaining': '4000' });
  eq(
    [/stopping, not retrying/.test(secondary.error ?? ''), secondary.waits.length],
    [true, 0],
    'a 403 that is not the spent budget stops at once',
  );
});
