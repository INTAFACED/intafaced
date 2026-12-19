import assert from 'node:assert/strict';
import test from 'node:test';
import { CANARY, CRITICAL, journeyOf, prPick, pullPick } from './journey-touch.mjs';

const files = (...xs) => ({ mode: 'files', full: [], files: xs });
const product = ['services/svc-bank/src/a.ts'];

test('a pull request runs only the critical flows it reaches; main runs the rest after the merge (Nino, 19 Dec 2026, project-state#5091)', () => {
  delete process.env.PR_JOURNEYS;
  assert.deepEqual(prPick(product, files('J-bank-13.pw.mjs', 'J-agents-12.pw.mjs')).mode, 'none', 'no critical flow reached: nothing runs');
  assert.deepEqual(prPick(product, files('J-bank-13.pw.mjs', 'J-cex-spot-01.pw.mjs', 'J-cex-spot-01-hl-venue.pw.mjs')).files, [
    'J-cex-spot-01.pw.mjs',
    'J-cex-spot-01-hl-venue.pw.mjs',
  ]);
  assert.deepEqual(
    prPick(['apps/customer/tests/real-app/J-bank-13.pw.mjs'], files('J-bank-13.pw.mjs')).files,
    ['J-bank-13.pw.mjs'],
    'a journey file the change edits still runs',
  );
  assert.deepEqual(
    prPick(product, files('J-bank-13.pw.mjs'), { named: { files: ['J-bank-13.pw.mjs'] } }).files,
    ['J-bank-13.pw.mjs'],
    'a journey its title names still runs',
  );
  assert.deepEqual(prPick(product, { mode: 'none', full: [], files: [] }).mode, 'none');
});

test('PR_JOURNEYS=all brings every reached journey back on pull requests', () => {
  process.env.PR_JOURNEYS = 'all';
  try {
    const touch = files('J-bank-13.pw.mjs', 'J-agents-12.pw.mjs');
    assert.deepEqual(prPick(product, touch), pullPick(product, touch));
  } finally {
    delete process.env.PR_JOURNEYS;
  }
});

test('the critical list names twelve journeys, each id read from its file names', () => {
  assert.equal(CRITICAL.size, 12);
  assert.deepEqual(
    ['J-cex-spot-01-hl-venue.pw.mjs', 'J-home-ia-01.pw.mjs', 'apps/customer/tests/real-app/J-wallet-26.pw.mjs'].map(journeyOf),
    ['J-cex-spot-01', 'J-home-ia-01', 'J-wallet-26'],
  );
  assert.ok(
    CANARY.some((f) => CRITICAL.has(journeyOf(f))),
    'the canary keeps a critical flow',
  );
});
