import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import test from 'node:test';
import { CRITICAL } from './critical-flows.mjs';
import { claimedSteps, JOURNEY_DIR, journeysRun, pickWalks, walksIn, WIDE_FILES } from './journey-pick.mjs';
import { launchFiles } from '../scripts/journey-shards.mjs';

const here = walksIn(readdirSync(new URL(`../../${JOURNEY_DIR}`, import.meta.url)));
const pick = (files, over = {}) => pickWalks({ files, here, every: false, ...over });
const journeys = (files, over) => [...journeysRun(pick(files, over))].sort();
const every = [...new Set(CRITICAL.flatMap((flow) => flow.journeys))].sort();

const orders = [
  'J-bank-31',
  'J-cex-spot-01',
  'J-cex-spot-05',
  'J-derivatives-01',
  'J-derivatives-02',
  'J-derivatives-04',
  'J-derivatives-33',
  'J-derivatives-35',
];

// Catches: a change to money, sign-in or trading code merging without the walks that prove those work.
test('a change waits for the walks of the critical flows it touches', () => {
  for (const [file, ...wanted] of [
    ['services/svc-identity/src/index.ts', 'J-identity-01', 'J-identity-02'],
    ['apps/customer/src/features/money/move/Withdraw.tsx', 'J-wallet-09', 'J-wallet-24'],
    ['crates/svc-bank/src/ramps.rs', 'J-wallet-01'],
    ['crates/svc-ledger/src/lib.rs', 'J-derivatives-01', 'J-derivatives-04', 'J-portfolio-01', 'J-wallet-01'],
    ['services/svc-trade/src/spot/place.ts', ...orders],
    ['services/svc-trade/src/a-new-room/door.ts', ...orders],
    ['apps/customer/src/next/live/orders/engine.ts', ...orders, 'J-identity-01', 'J-identity-02'],
    ['apps/customer/src/next/boot.tsx', ...orders, 'J-identity-01', 'J-identity-02'],
    ['apps/customer/src/next/ui/desk/Review.tsx', ...orders],
    ['apps/customer/src/next/a-new-room.ts', ...orders],
    ['apps/customer/src/next/ui/desk/desk.css'],
    ['tooling/scripts/local-stack-services/ledger.mjs', 'J-cex-spot-01'],
    ['docs/a.md'],
    ['services/svc-trade/src/spot/place.test.ts'],
    ['apps/customer/src/features/charts/ChartPanel.tsx'],
  ])
    assert.deepEqual(journeys([file]), wanted, file);
  assert.deepEqual(journeys(null), every, 'files that could not be listed touch every flow');
  assert.deepEqual(journeys([]), every);
  assert.deepEqual(journeys(Array(3000).fill('docs/a.md')), every, 'a list GitHub cut off');
});

// Catches: a very wide change that breaks a launch walk only after it is on main, where every other change then waits (four
// times in the night of 22 December 2026, project-state#5207).
test('a very wide change waits for every launch walk', () => {
  const launch = launchFiles(here);
  const files = (n, end = '.tsx') => Array.from({ length: n }, (_, i) => `apps/customer/src/features/learn/a${i}${end}`);
  assert.deepEqual(pick(files(WIDE_FILES)), launch);
  assert.deepEqual(pick(files(WIDE_FILES - 1)), []);
  assert.deepEqual(pick(files(WIDE_FILES, '.test.tsx')), [], 'unit tests are no product');
  assert.ok(launch.length < here.length, 'the walks of later journeys keep waiting');
});

// Catches: a flow that starts part of a journey, whose other proven steps then count as missing and hold a good change.
test('a listed journey exists and runs whole', () => {
  for (const { flow, journeys } of CRITICAL)
    for (const j of journeys) {
      const files = here.filter((f) => f.startsWith(`${j}.`) || f.startsWith(`${j}-`));
      assert.ok(files.length, `${flow}: ${j}`);
      assert.deepEqual(
        files.filter((f) => !pick(null).includes(f)),
        [],
        j,
      );
    }
});

test('a change runs the walks it edits, their recordings too, and those of the steps its title claims', () => {
  assert.deepEqual(pick([`${JOURNEY_DIR}rooms-fit.pw.mjs`]), ['rooms-fit.pw.mjs']);
  assert.deepEqual(pick([`${JOURNEY_DIR}J-bank-13.pw.mjs`]), ['J-bank-13.pw.mjs']);
  assert.deepEqual(pick([`${JOURNEY_DIR}J-gone-01.pw.mjs`]), [], 'a walk it deletes cannot run');
  assert.deepEqual(journeys(['packages/venue-hyperliquid/recordings/J-derivatives-01-hl-venue.json']), ['J-derivatives-01']);
  assert.deepEqual(pick(['docs/a.md'], { title: 'svc-bank: J-bank-13 a card (#1-3)' }), []);
  assert.deepEqual(pick(['docs/a.md'], { title: 'svc-bank: J-bank-13 #1-3 a card' }), ['J-bank-13.pw.mjs']);
});

// Catches: the owner's switch doing nothing (project-state#5091).
test('PR_JOURNEYS=all brings every walk back, for a change a walk can meet', () => {
  assert.deepEqual(pick(['apps/customer/src/features/charts/ChartPanel.tsx'], { every: true }), here);
  assert.deepEqual(pick(null, { every: true }), here);
  assert.deepEqual(pick(['docs/a.md', 'tooling/ci/gates.mjs'], { every: true }), []);
});

test('the steps a title claims, less the ones the body leaves; a revert claims none', () => {
  const title = 'svc-bank: J-bank-13 #1 to #3 and #5, a card';
  assert.deepEqual(claimedSteps({ title, body: '' }), ['J-bank-13#1', 'J-bank-13#2', 'J-bank-13#3', 'J-bank-13#5']);
  assert.deepEqual(claimedSteps({ title, body: 'Left-or-replaced: J-bank-13 #2 #5' }), ['J-bank-13#1', 'J-bank-13#3']);
  assert.deepEqual(claimedSteps({ title: `Revert "${title}"`, body: '' }), []);
});
