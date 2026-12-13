import test from 'node:test';
import assert from 'node:assert/strict';
import { fixtureAnswer } from './fixture-answer.mjs';

const at = { signedIn: true, now: Date.parse('2026-11-01T00:00:00Z') };

test('a refused read is refused only on GET, and a read with no fixture still gets none', () => {
  assert.equal(fixtureAnswer('http://x/api/v1/venue/market-states', 'POST', '{}', at), null);
  assert.equal(fixtureAnswer('http://x/api/v1/venue/no-such-read', 'GET', null, at), null);
});

// Catches: a read at its own path (the developer portal's, an edge read, svc-ws's) falling back to the gate's 503, so a
// drawn room is pictured with "can't read" panels and judged as if its data were missing.
test('a read outside tRPC and /api/v1 is answered from PLAIN, on GET only, and refused from PLAIN_REFUSED', () => {
  const refused = { status: 503, json: { code: 'test.unset' } };
  const held = { ...at, plain: { '/ws/streams': () => ({ at: Date.now() }) }, plainRefused: { '/api/trade/unset': refused } };
  assert.deepEqual(fixtureAnswer('http://x/ws/streams', 'GET', null, held), { status: 200, json: { at: at.now } });
  assert.equal(fixtureAnswer('http://x/ws/streams', 'POST', '{}', held), null);
  assert.deepEqual(fixtureAnswer('http://x/api/trade/unset', 'GET', null, held), refused);
  assert.equal(fixtureAnswer('http://x/ws/other', 'GET', null, held), null);
});
