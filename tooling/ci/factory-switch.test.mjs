import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { judgeAgain, judgeSwitch, readSwitch, switchProblem, WAIT_FAST_MS, WAIT_SLOW_MS, waitMsFor } from './factory-switch.mjs';

test('run passes, with or without a trailing newline', () => {
  assert.equal(judgeSwitch('run').pass, true);
  assert.equal(judgeSwitch('run\n').pass, true);
});

test('pause, blank and any other text fail', () => {
  for (const t of ['pause', 'pause\n', '', '   ', 'Run', 'RUN', 'running', 'run\npause', 'paused', undefined, null]) {
    assert.equal(judgeSwitch(t).pass, false, JSON.stringify(t));
  }
  assert.match(judgeSwitch('pause\n').why, /says "pause", not "run"/);
  assert.doesNotMatch(judgeSwitch('pause\n::warning::x').why, /\n/);
});

test('reads the raw file on the factory-switch branch', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, text: async () => 'run\n' };
  };
  assert.equal(await readSwitch({ repo: 'o/r', token: 't', fetchImpl }), 'run\n');
  assert.equal(seen.url, '/repos/o/r/contents/FACTORY?ref=factory-switch');
  assert.equal(seen.init.headers.accept, 'application/vnd.github.raw');
  assert.equal(seen.init.headers.authorization, 'Bearer t');
  await readSwitch({ repo: 'o/r', fetchImpl });
  assert.equal(seen.init.headers.authorization, undefined, 'no token, no header (never "Bearer undefined")');
});

test('a missing branch or file, or any refusal, throws so the seal fails closed', async () => {
  for (const status of [401, 403, 404, 429, 500]) {
    const fetchImpl = async () => ({ ok: false, status, text: async () => 'run' });
    await assert.rejects(readSwitch({ repo: 'o/r', token: 't', fetchImpl }), new RegExp(`HTTP ${status}`));
  }
});

test('switchProblem: only a readable `run` is no problem; a refused, unreadable or thrown read fails closed', async () => {
  const answer = (status, text) => async () => ({ ok: status === 200, status, text: async () => text });
  assert.equal(await switchProblem({ repo: 'o/r', token: 't', fetchImpl: answer(200, 'run\n') }), null);
  assert.equal((await switchProblem({ repo: 'o/r', token: 't', fetchImpl: answer(200, 'pause\n') }))?.title, 'Factory paused');
  for (const status of [401, 403, 404, 429, 500]) {
    const p = await switchProblem({ repo: 'o/r', token: 't', fetchImpl: answer(status, 'run') });
    assert.equal(p?.title, 'Factory switch unreadable', `HTTP ${status}`);
    assert.match(p.why, new RegExp(`HTTP ${status}.*fails closed`));
  }
  const thrown = await switchProblem({
    repo: 'o/r',
    token: 't',
    fetchImpl: async () => {
      throw new Error('connect ETIMEDOUT');
    },
  });
  assert.equal(thrown?.title, 'Factory switch unreadable');
  const badBody = await switchProblem({
    repo: 'o/r',
    token: 't',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () => {
        throw new Error('body cut off');
      },
    }),
  });
  assert.equal(badBody?.title, 'Factory switch unreadable');
});

test('judgeAgain re-runs the newest seal, and waits first for one that is judging now', async () => {
  const states = ['in_progress', 'completed', 'completed'];
  const posted = [];
  const answers = [{ status: 403, message: 'This workflow is already running' }, { status: 201 }];
  const waits = [];
  const ask = (tries) =>
    judgeAgain({
      repo: 'o/r',
      sha: 'a',
      get: async () => ({
        workflow_runs: [
          { id: 1, status: 'completed' },
          { id: 2, status: states.shift() },
        ],
      }),
      post: async (path) => (posted.push(path), answers.shift()),
      tries,
      sleep: async (ms) => waits.push(ms),
    });
  assert.equal(await ask(3), 'its seal is judged again');
  assert.deepEqual(posted, ['/repos/o/r/actions/runs/2/rerun', '/repos/o/r/actions/runs/2/rerun']);
  assert.equal(waits.length, 2);
  states.push('in_progress');
  assert.equal(await ask(1), 'its seal is running now', 'one try does not wait');
  states.push('completed');
  answers.push({ status: 403, message: 'API rate limit exceeded' });
  await assert.rejects(ask(3), /HTTP 403 API rate limit exceeded/);
});

// Catches: a change left red or waiting because the seal was taken for judged, and a machine spent on asking for the same seal again.
test('judgeAgain leaves a seal that passed with the run that ended, and a review that ends before CI', async () => {
  const ask = async ({ seal, ci = 'completed', ...over }) => {
    const posted = [];
    const said = await judgeAgain({
      repo: 'o/r',
      sha: 'a',
      ended: '10.2',
      get: async (path) => {
        if (path.includes('/check-runs?'))
          return { check_runs: [{ id: 1, conclusion: 'success', external_id: '10.2' }, ...(seal ? [{ id: 2, ...seal }] : [])] };
        return { workflow_runs: [{ id: 3, status: path.includes('/ci.yml/') ? ci : 'completed' }] };
      },
      post: async (path) => (posted.push(path), { status: 201 }),
      ...over,
    });
    return posted.length ? 'asked' : said;
  };
  assert.equal(await ask({ seal: { conclusion: 'success', external_id: '20.1 10.2' } }), 'its seal passed with this run already');
  assert.equal(await ask({ seal: { conclusion: 'success', external_id: '20.1 10.1' } }), 'asked', 'it knew only the first try of that run');
  assert.equal(await ask({ seal: { conclusion: 'success', external_id: '20.1 110.2' } }), 'asked');
  assert.equal(await ask({ seal: { conclusion: 'success' } }), 'asked', 'it says nothing about its runs');
  assert.equal(
    await ask({ seal: { conclusion: 'failure', external_id: '10.2' } }),
    'asked',
    'a red one may have been GitHub not answering',
  );
  assert.equal(await ask({ seal: { status: 'in_progress', conclusion: null, external_id: '10.2' } }), 'asked', 'it still waits');
  const review = { seal: { status: 'in_progress', conclusion: null }, beforeCi: true };
  assert.equal(await ask({ ...review, ci: 'in_progress' }), 'CI still runs, and its end asks for the seal');
  assert.equal(await ask(review), 'asked', 'CI had ended before the review');
});

// Catches: a change that waited for ever, because GitHub's list had no seal for it for a moment (eleven times in one evening).
test('judgeAgain looks again when the list has no seal, and gives up on a commit that never had one', async () => {
  const ask = (lists, tries, waits = []) =>
    judgeAgain({
      repo: 'o/r',
      sha: 'a',
      get: async () => ({ workflow_runs: lists.shift() ?? [] }),
      post: async () => ({ status: 201 }),
      tries,
      sleep: async (ms) => waits.push(ms),
    });
  assert.equal(await ask([[], [], [{ id: 1, status: 'completed' }]], 285), 'its seal is judged again');
  const waits = [];
  await assert.rejects(ask([], 285, waits), /no seal has run on this commit/);
  const spent = waits.reduce((a, b) => a + b, 0);
  assert.ok(spent >= 60_000 && spent <= 120_000, `gave up after ${spent} ms`);
  await assert.rejects(ask([], 1), /no seal has run on this commit/);
});

test('waitMsFor polls fast for early tries then backs off to the slow interval', () => {
  for (let n = 1; n <= 8; n++) assert.equal(waitMsFor(n), WAIT_FAST_MS, `try ${n}`);
  for (const n of [9, 10, 285]) assert.equal(waitMsFor(n), WAIT_SLOW_MS, `try ${n}`);
  assert.ok(WAIT_FAST_MS < WAIT_SLOW_MS);
});

// Catches: a pull request into another branch, which never gets a seal, waited for until its run ends red; and one into main left out.
test('seal-again.yml asks for no seal where the pull request is into another branch', () => {
  const yml = readFileSync(new URL('../../.github/workflows/seal-again.yml', import.meta.url), 'utf8');
  const pulls = 'github.event.workflow_run.pull_requests';
  assert.ok(yml.includes(`(!${pulls}[0] || contains(${pulls}.*.base.ref, github.event.repository.default_branch)) &&`));
});

// Catches: a skipped ci-review completion queueing in the same concurrency group and cancelling a real pending seal rerun.
test('seal-again.yml skips skipped ci-review runs and isolates them in their own concurrency group', () => {
  const yml = readFileSync(new URL('../../.github/workflows/seal-again.yml', import.meta.url), 'utf8');
  assert.match(yml, /conclusion == 'skipped' && '-skipped'/);
  assert.match(
    yml,
    /!\(github\.event\.workflow_run\.path == '\.github\/workflows\/ci-review\.yml' && github\.event\.workflow_run\.conclusion == 'skipped'\)/,
  );
});
