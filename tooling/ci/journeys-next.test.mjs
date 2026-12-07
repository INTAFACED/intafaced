/**
 * journeys-next.mjs: main's next full journeys run starts when a red one ends with none coming, once per head.
 * The first case is the one that happened: run 12378 (26 Nov 2026) ended red on 741175b at 08:58 UTC with no main run
 * queued, and main's next journeys run was the 20:45 UTC schedule, which passed J-derivatives-01#7 on the same commit.
 * Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, FULL_BY_HAND, next } from './journeys-next.mjs';

const HEAD = '741175b'.padEnd(40, '0');
const OLD = 'a'.repeat(40);
const red = {
  id: 12378,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  head_sha: HEAD,
  created_at: '2026-11-26T08:01:00Z',
};
const older = {
  id: 12373,
  head_branch: 'main',
  event: 'push',
  status: 'completed',
  conclusion: 'failure',
  head_sha: OLD,
  created_at: '2026-11-26T07:30:00Z',
};

test('26 Nov: a red run with no main run coming starts the next full run', () => {
  assert.deepEqual(decide({ run: red, runs: [red, older], head: HEAD }), { start: true });
});

test('a green, cancelled or branch run starts nothing', () => {
  assert.equal(decide({ run: { ...red, conclusion: 'success' }, runs: [], head: HEAD }).start, false);
  assert.equal(decide({ run: { ...red, conclusion: 'cancelled' }, runs: [], head: HEAD }).start, false);
  assert.equal(decide({ run: { ...red, head_branch: 'fix/x' }, runs: [], head: HEAD }).start, false);
  assert.equal(decide({ run: { ...red, event: 'pull_request' }, runs: [], head: HEAD }).start, false);
});

test("a main run queued or going starts nothing: it is main's next word already", () => {
  for (const status of ['queued', 'in_progress', 'waiting', 'pending', 'requested']) {
    const coming = { ...red, id: 12379, status, conclusion: null, created_at: '2026-11-26T08:30:00Z' };
    const d = decide({ run: red, runs: [coming, red], head: HEAD });
    assert.equal(d.start, false, status);
    assert.match(d.why, /coming/);
  }
});

test('a newer main run that already ended starts nothing; a cancelled newer one does not count', () => {
  const newer = { ...red, id: 12380, conclusion: 'success', created_at: '2026-11-26T08:20:00Z' };
  assert.match(decide({ run: red, runs: [newer, red], head: HEAD }).why, /newer run 12380/);
  assert.equal(decide({ run: red, runs: [{ ...newer, conclusion: 'cancelled' }, red], head: HEAD }).start, true);
});

test('at most one full run by hand per head: a second red on that head starts nothing', () => {
  const byHand = { ...red, id: 12379, event: 'workflow_dispatch', display_title: FULL_BY_HAND, created_at: '2026-11-26T07:00:00Z' };
  assert.match(decide({ run: red, runs: [byHand, red], head: HEAD }).why, /already had its full run by hand/);
  const itself = { ...red, event: 'workflow_dispatch', display_title: FULL_BY_HAND };
  assert.match(decide({ run: itself, runs: [itself], head: HEAD }).why, /already had its full run by hand/);
  // A by-hand run on an older head does not stop a start on the new head.
  assert.equal(decide({ run: red, runs: [{ ...byHand, head_sha: OLD }, red], head: HEAD }).start, true);
});

test("main's head unread starts nothing", () => {
  assert.equal(decide({ run: red, runs: [red], head: undefined }).start, false);
});

/** A fake gh over a fixed set of answers, recording each call. */
const fakeGh = (answers) => {
  const calls = [];
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    const key = Object.keys(answers).find((k) => `${method} ${path}`.startsWith(k));
    return key ? answers[key] : { status: 404, json: null, text: '' };
  };
  return { call, calls };
};

test('next(): it dispatches a full run on main with no inputs, and only then', async () => {
  const answers = {
    'GET /repos/o/r/actions/runs/12378': { status: 200, json: red },
    'GET /repos/o/r/actions/workflows/real-app-journeys.yml/runs': { status: 200, json: { workflow_runs: [red, older] } },
    'GET /repos/o/r/git/ref/heads/main': { status: 200, json: { object: { sha: HEAD } } },
    'POST /repos/o/r/actions/workflows/real-app-journeys.yml/dispatches': { status: 204, json: null, text: '' },
  };
  const { call, calls } = fakeGh(answers);
  const d = await next({ repo: 'o/r', runId: 12378, call, log: () => {} });
  assert.equal(d.start, true);
  const post = calls.filter((c) => c.method === 'POST');
  assert.deepEqual(post, [
    { method: 'POST', path: '/repos/o/r/actions/workflows/real-app-journeys.yml/dispatches', body: { ref: 'main' } },
  ]);

  const dry = fakeGh(answers);
  await next({ repo: 'o/r', runId: 12378, call: dry.call, dryRun: true, log: () => {} });
  assert.equal(dry.calls.filter((c) => c.method === 'POST').length, 0, 'DRY_RUN starts nothing');
});

test('next(): an unread list or a refused start starts nothing and does not throw', async () => {
  const unread = fakeGh({ 'GET /repos/o/r/actions/runs/12378': { status: 200, json: red } });
  assert.equal((await next({ repo: 'o/r', runId: 12378, call: unread.call, log: () => {} })).start, false);
  assert.equal(unread.calls.filter((c) => c.method === 'POST').length, 0);
  const refused = fakeGh({
    'GET /repos/o/r/actions/runs/12378': { status: 200, json: red },
    'GET /repos/o/r/actions/workflows/real-app-journeys.yml/runs': { status: 200, json: { workflow_runs: [red] } },
    'GET /repos/o/r/git/ref/heads/main': { status: 200, json: { object: { sha: HEAD } } },
    'POST /repos/o/r/actions/workflows/real-app-journeys.yml/dispatches': { status: 403, json: null, text: 'Resource not accessible' },
  });
  const lines = [];
  const d = await next({ repo: 'o/r', runId: 12378, call: refused.call, log: (l) => lines.push(l) });
  assert.equal(d.start, false);
  assert.match(lines.join('\n'), /refused .*403/);
});
