import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { CRITICAL } from './critical-flows.mjs';
import { claimedSteps, JOURNEY_DIR, journeysRun, pickWalks, walksIn, WIDE_FILES } from './journey-pick.mjs';
import { building } from './phase.mjs';
import { launchFiles } from '../scripts/journey-shards.mjs';

const here = walksIn(readdirSync(new URL(`../../${JOURNEY_DIR}`, import.meta.url)));
// The strict set of the launch, unless a test says otherwise.
const pick = (files, over = {}) => pickWalks({ files, here, every: false, early: false, ...over });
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
const next = 'next-front-venue.pw.mjs';

// Catches: a change to money, sign-in or trading code merging without the walks that prove those work, and one to the new front
// alone waiting for walks that never open it.
test('a change waits for the walks of the critical flows it touches', () => {
  for (const [file, ...wanted] of [
    ['services/svc-identity/src/index.ts', 'J-identity-01', 'J-identity-02', next],
    ['apps/customer/src/features/money/move/Withdraw.tsx', 'J-wallet-09', 'J-wallet-24'],
    ['crates/svc-bank/src/ramps.rs', 'J-wallet-01'],
    ['crates/svc-ledger/src/lib.rs', 'J-derivatives-01', 'J-derivatives-04', 'J-portfolio-01', 'J-wallet-01'],
    ['services/svc-trade/src/spot/place.ts', ...orders, next],
    ['services/svc-trade/src/a-new-room/door.ts', ...orders, next],
    ['apps/customer/src/features/session/page-session.ts', 'J-identity-01', 'J-identity-02', next],
    ['apps/customer/src/next/live/orders/engine.ts', next],
    ['apps/customer/src/next/boot.tsx', next],
    ['apps/customer/src/next/ui/desk/Review.tsx', next],
    ['apps/customer/src/next/a-new-room.ts', next],
    ['apps/customer/src/app/next-door.ts', next],
    ['apps/customer/tests/real-app/next-front.mjs', next],
    ['apps/customer/src/next/ui/desk/desk.css'],
    ['apps/customer/tests/real-app/desk.mjs', 'J-cex-spot-01'],
    ['tooling/scripts/local-stack-services/ledger.mjs', 'J-cex-spot-01'],
    ['docs/a.md'],
    ['services/svc-trade/src/spot/place.test.ts'],
    ['apps/customer/src/features/charts/ChartPanel.tsx'],
  ])
    assert.deepEqual(journeys([file]), wanted, file);
  const both = ['apps/customer/src/next/boot.tsx', 'services/svc-trade/src/spot/place.ts'];
  assert.deepEqual(journeys(both), [...orders, next], 'a change to more than the new front keeps the walks of the rest');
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
      const files = here.filter((f) => f === j || f.startsWith(`${j}.`) || f.startsWith(`${j}-`));
      assert.ok(files.length, `${flow}: ${j}`);
      assert.deepEqual(
        files.filter((f) => !pick(null).includes(f)),
        [],
        j,
      );
    }
});

test('a change runs the walks it edits, their recordings too, and those of the steps its title claims', () => {
  assert.deepEqual(pick([`${JOURNEY_DIR}next-idle.pw.mjs`]), ['next-idle.pw.mjs']);
  assert.deepEqual(pick([`${JOURNEY_DIR}J-ops-console-28.pw.mjs`]), ['J-ops-console-28.pw.mjs']);
  assert.deepEqual(pick([`${JOURNEY_DIR}J-gone-01.pw.mjs`]), [], 'a walk it deletes cannot run');
  assert.deepEqual(journeys(['packages/venue-hyperliquid/recordings/J-derivatives-01-hl-venue.json']), ['J-derivatives-01']);
  assert.deepEqual(pick(['docs/a.md'], { title: 'svc-ops: J-ops-console-28 a dispute (#1-3)' }), []);
  assert.deepEqual(pick(['docs/a.md'], { title: 'svc-ops: J-ops-console-28 #1-3 a dispute' }), ['J-ops-console-28.pw.mjs']);
});

// Catches: the owner's switch doing nothing (project-state#5091).
test('at the launch PR_JOURNEYS=all brings every walk back, for a change a walk can meet', () => {
  assert.deepEqual(pick(['apps/customer/src/features/charts/ChartPanel.tsx'], { every: true }), here);
  assert.deepEqual(pick(null, { every: true }), here);
  assert.deepEqual(pick(['docs/a.md', 'tooling/ci/gates.mjs'], { every: true }), []);
});

// Catches: a change held for minutes by walks that main runs right after it (project-state decision PR #5549).
test('until the launch no change waits for a walk, whatever it touches or claims', () => {
  const early = { early: true, title: 'svc-ops: J-ops-console-28 #1-3 a dispute' };
  for (const files of [['services/svc-trade/src/spot/place.ts'], [`${JOURNEY_DIR}J-ops-console-28.pw.mjs`], null]) {
    assert.deepEqual(pick(files, early), []);
    assert.deepEqual(pick(files, { ...early, every: true }), [], 'their workflow does not start on a pull request');
  }
  assert.deepEqual(claimedSteps({ title: early.title }, { early: true }), []);
});

// Catches: the switch set to `launch` while no walk starts on a pull request, so nothing would guard a merge or every one would hang.
test('the walks start on a pull request exactly when the switch says launch', () => {
  const text = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const starts = /^on:\n(?: .*\n|\n)*? {2}pull_request:\n {4}branches: \[main\]\n/m.test(text);
  assert.equal(starts, !building, 'put the two lines named at the top of real-app-journeys.yml back under `on:`, or take them out');
});

test('the steps a title claims, less the ones the body leaves; a revert claims none', () => {
  const claimed = (pull) => claimedSteps(pull, { early: false });
  const title = 'svc-ops: J-ops-console-28 #1 to #3 and #5, a dispute';
  assert.deepEqual(claimed({ title, body: '' }), ['J-ops-console-28#1', 'J-ops-console-28#2', 'J-ops-console-28#3', 'J-ops-console-28#5']);
  assert.deepEqual(claimed({ title, body: 'Left-or-replaced: J-ops-console-28 #2 #5' }), ['J-ops-console-28#1', 'J-ops-console-28#3']);
  assert.deepEqual(claimed({ title: `Revert "${title}"`, body: '' }), []);
});
