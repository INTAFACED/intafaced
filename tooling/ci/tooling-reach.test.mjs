import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify } from './ci-affected.mjs';
import { journeyTouch } from './journey-touch.mjs';
import { checkoutTree, covers, reachOf } from './tooling-reach.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const own = checkoutTree(ROOT);
const scan = () => reachOf(own);

test('the scan finds what the journeys run and the unit-test jobs are known to use, and not what they are known not to', () => {
  const { journeys, tests } = scan();
  for (const f of ['tooling/uiproof/playwright-browsers.mjs', 'tooling/vitest/budget.mjs', 'tooling/pay-sim/src/cli.ts'])
    assert.ok(covers(journeys, f), `the journeys run reaches ${f}`);
  for (const f of [
    'tooling/design/RECIPE.md',
    'tooling/design/volt-recipe.mjs',
    'tooling/codemod/call-records/index.mjs',
    'tooling/beta/beta-host.mjs',
    'tooling/t3/setup-worktree.mjs',
  ])
    assert.ok(!covers(journeys, f), `no journeys run reaches ${f}`);
  for (const f of [
    '.github/workflows/ci.yml',
    'tooling/ci/ci-affected.mjs',
    'tooling/ci/test-shards.mjs',
    'tooling/ci/test-seconds.json',
    'tooling/ci/cross-package-reads.mjs',
    'tooling/ci/test-read-edges.json',
    'tooling/ci/test-typecheck.mjs',
    'tooling/scripts/tooling-tests.mjs',
    'tooling/preview/outreach/fixture.test.mjs',
    'tooling/preview/outreach/fixture.mjs',
    'tooling/pay-sim/src/cli.ts',
  ])
    assert.ok(covers(tests, f), `the unit-test jobs run or read ${f}`);
  for (const f of ['tooling/ci/gates.mjs', 'tooling/ci/ci-review.mjs', '.github/workflows/merge-seal.yml', 'tooling/design/RECIPE.md'])
    assert.ok(!covers(tests, f), `no unit-test job runs ${f}`);
});

test('#9552 and the factory pull requests: tooling that reaches no journey runs no journeys and no unit shard', () => {
  for (const files of [
    [
      'tooling/design/RECIPE.md',
      'tooling/design/volt-keep-ids.json',
      'tooling/design/volt-keep-ids.mjs',
      'tooling/design/volt-keep-ids.test.mjs',
    ],
    ['tooling/codemod/call-records/report.mjs'],
    ['tooling/beta/beta-host.mjs', 'tooling/beta/beta-host.test.mjs'],
    ['tooling/ci/ci-review.mjs', 'tooling/ci/ci-review.test.mjs', '.github/workflows/ci-review.yml', 'AGENTS.md'],
  ]) {
    assert.equal(journeyTouch(files, undefined, null, null, scan().journeys).mode, 'none', JSON.stringify(files));
    assert.equal(classify(files, { tree: own, reach: scan() }).full, false, JSON.stringify(files));
  }
});
