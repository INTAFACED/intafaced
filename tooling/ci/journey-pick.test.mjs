import assert from 'node:assert/strict';
import test from 'node:test';
import { claimedSteps, CRITICAL, journeyFiles, journeyOf, pickJourneys } from './journey-pick.mjs';

// Catches: a change to money, sign-in or trading code merging without the journeys that prove those work.
test('a change runs the critical journeys its code reaches, the tests it changes and the steps its title claims', () => {
  const picked = (...files) => pickJourneys({ files });
  assert.deepEqual(picked('packages/money-math/src/index.ts'), [...CRITICAL].sort());
  assert.ok(picked('services/svc-identity/src/index.ts').includes('J-identity-01'));
  assert.ok(picked('crates/svc-ledger/src/lib.rs').includes('J-wallet-01'));
  assert.ok(picked('services/svc-trade/src/spot/place.ts').includes('J-cex-spot-01'));
  assert.ok(picked('apps/customer/src/features/pay/index.ts').includes('J-wallet-01'));
  assert.deepEqual(picked('apps/customer/tests/real-app/J-bank-13.pw.mjs'), ['J-bank-13']);
  assert.deepEqual(picked('docs/a.md', 'services/svc-trade/src/a.test.ts', 'tooling/ci/gates.mjs'), []);
  assert.deepEqual(pickJourneys({ files: [], title: 'svc-bank: J-bank-13 a card (#1-3)', body: '' }), []);
  assert.deepEqual(pickJourneys({ files: [], title: 'svc-bank: J-bank-13 #1-3 a card', body: '' }), ['J-bank-13']);
});

test('the steps a title claims, less the ones the body leaves; a revert claims none', () => {
  const title = 'svc-bank: J-bank-13 #1 to #3 and #5, a card';
  assert.deepEqual(claimedSteps({ title, body: '' }), ['J-bank-13#1', 'J-bank-13#2', 'J-bank-13#3', 'J-bank-13#5']);
  assert.deepEqual(claimedSteps({ title, body: 'Left-or-replaced: J-bank-13 #2 #5' }), ['J-bank-13#1', 'J-bank-13#3']);
  assert.deepEqual(claimedSteps({ title: `Revert "${title}"`, body: '' }), []);
});

test('every critical journey has a test file here', () => {
  for (const j of CRITICAL) assert.ok(journeyFiles([j]).length, j);
  assert.equal(journeyOf('J-bank-13#2'), 'J-bank-13');
});
