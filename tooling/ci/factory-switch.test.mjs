import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgeAgain, judgeSwitch, readSwitch, switchProblem, sweep } from './factory-switch.mjs';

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

test('sweep reports a head it could not sweep and fails', async () => {
  const get = async (path) => {
    if (path.includes('/pulls?')) return [{ number: 1, head: { sha: 'a' } }];
    throw new Error('HTTP 500');
  };
  const errors = [];
  const orig = console.error;
  console.error = (m) => errors.push(m);
  try {
    assert.equal(
      await sweep({ repo: 'o/r', base: 'main', paused: true, get, post: async () => ({}), sleep: async () => {}, log: () => {} }),
      false,
    );
  } finally {
    console.error = orig;
  }
  assert.match(errors[0], /Not swept::#1: HTTP 500/);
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
  assert.equal(await ask(1), 'its seal is running now', 'the sweep does not wait');
  states.push('completed');
  answers.push({ status: 403, message: 'API rate limit exceeded' });
  await assert.rejects(ask(3), /HTTP 403 API rate limit exceeded/);
});
