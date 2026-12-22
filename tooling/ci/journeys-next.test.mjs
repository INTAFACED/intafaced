import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decide, FULL_BY_HAND } from './journeys-next.mjs';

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

test('at most one full run by hand per head: a second red on that head starts nothing', () => {
  const byHand = { ...red, id: 12379, event: 'workflow_dispatch', display_title: FULL_BY_HAND, created_at: '2026-11-26T07:00:00Z' };
  assert.match(decide({ run: red, runs: [byHand, red], head: HEAD }).why, /already had its full run by hand/);
  const itself = { ...red, event: 'workflow_dispatch', display_title: FULL_BY_HAND };
  assert.match(decide({ run: itself, runs: [itself], head: HEAD }).why, /already had its full run by hand/);
  assert.equal(decide({ run: red, runs: [{ ...byHand, head_sha: OLD }, red], head: HEAD }).start, true);
});

