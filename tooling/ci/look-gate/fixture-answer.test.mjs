import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureAnswer } from './fixture-answer.mjs';

const at = { signedIn: true, now: Date.parse('2026-11-01T00:00:00Z') };

test('a refused read is refused only on GET, and a read with no fixture still gets none', () => {
  assert.equal(fixtureAnswer('http://x/api/v1/venue/market-states', 'POST', '{}', at), null);
  assert.equal(fixtureAnswer('http://x/api/v1/venue/no-such-read', 'GET', null, at), null);
  assert.equal(fixtureAnswer('http://x/api/edge/no-such-read', 'GET', null, at), null);
  assert.equal(fixtureAnswer('http://x/api/edge/rate-limits/usage', 'POST', '{}', at), null);
  assert.equal(fixtureAnswer('http://x/api/edge/rate-limits/usage', 'GET', null, at)?.json.state, 'counted');
});
