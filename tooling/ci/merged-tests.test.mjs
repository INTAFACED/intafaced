import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bothReach, browserRuns, importGraph, vitestFailures } from './merged-tests.mjs';

const PACKAGES = ['apps/customer', 'packages/ui'];
const TREE = {
  'packages/ui/package.json':
    '{"name":"@intafaced/ui","exports":{".":{"default":"./dist/index.js"},"./app":{"default":"./dist/app/index.js"}}}',
  'packages/ui/src/index.ts': "export { b } from './button.js';",
  'packages/ui/src/button.tsx': 'export const b = 1;',
  'packages/ui/src/app/index.ts': 'export const a = 1;',
  'apps/customer/package.json': '{"name":"@intafaced/customer"}',
  'apps/customer/src/desk/option-lines.ts': 'export const useLines = 1;',
  'apps/customer/src/desk/frame.tsx': "import { useLines } from './option-lines';\nimport { a } from '@intafaced/ui/app';",
  'apps/customer/src/desk/frame.test.tsx': "import './frame';\nvi.mock('./option-lines', () => ({}));",
  'apps/customer/src/other.ts': 'export const o = 1;',
  'apps/customer/src/other.test.ts': "import { o } from './other';",
  'apps/customer/src/record/compare-parts.tsx': "import { readdirSync } from 'node:fs';\nimport '../desk/frame';",
  'apps/customer/src/record/render-1.compare.tsx': "import './compare-parts';",
  'apps/customer/src/desk/fit.pw.mjs': '',
  'apps/customer/src/desk/old.pw.mjs': '',
  'services/svc-pay/src/a.test.ts': "import '@intafaced/ui';",
};
const files = Object.keys(TREE);
const graph = importGraph({ files, read: (f) => TREE[f] });
const pick = (change, newer) => bothReach({ files, graph, change, newer, packages: PACKAGES });

// Catches: #14071, #12177: a merge whose tests pass alone and fail beside a commit main took after its CI ran.
test('a test both sides reach runs again; one only the change or only main reaches does not', () => {
  const got = pick(['apps/customer/src/desk/frame.tsx'], ['packages/ui/src/app/index.ts']);
  assert.deepEqual(got.tests, ['apps/customer/src/desk/frame.test.tsx', 'apps/customer/src/record/render-1.compare.tsx']);
  assert.deepEqual(got.types, ['apps/customer']);
  assert.ok(
    pick(['apps/customer/src/desk/frame.test.tsx'], ['apps/customer/src/desk/option-lines.ts']).tests.includes(
      'apps/customer/src/desk/frame.test.tsx',
    ),
  );
  assert.deepEqual(pick(['apps/customer/src/other.ts'], ['services/svc-pay/src/a.test.ts', 'apps/customer/README.md']).tests, []);
});

// Catches: #15336, #15357: a page recorded on an old main, beside a commit that draws every page differently.
test('a recording either side changed is compared again whenever the other changed the app', () => {
  const compare = 'apps/customer/src/record/render-1.compare.tsx';
  assert.ok(pick(['apps/customer/render-record/agents.html'], ['apps/customer/src/other.ts']).tests.includes(compare));
  assert.ok(pick(['apps/customer/src/other.ts'], ['apps/customer/render-record/money__move.html']).tests.includes(compare));
});

// Catches: #13265, #13851, #14032: a desk fit spec added on one side, failed by a style the other side changed.
test('a browser spec one side changed runs when the other changed what the app draws, by the configs CI runs', () => {
  const fit = 'apps/customer/src/desk/fit.pw.mjs';
  assert.deepEqual(pick([fit], ['packages/ui/src/button.tsx']).specs, [fit]);
  assert.deepEqual(pick(['packages/ui/src/button.tsx'], [fit]).specs, [fit]);
  assert.deepEqual(pick([fit], ['apps/customer/src/other.test.ts']).specs, []);
  const config = (name) => 'run: pnpm exec playwright test --config apps/customer/src/' + name + '.playwright.config.mjs\n';
  assert.deepEqual(browserRuns([fit], config('app') + config('desk/fit')), [
    { config: 'apps/customer/src/desk/fit.playwright.config.mjs', specs: [fit] },
  ]);
  assert.deepEqual(browserRuns([fit], config('money/screen/money')), []);
});

// Catches: a failing file with no failing test in it (an import that throws) counted as a pass.
test('a vitest file that failed to load is a failure, and each failing test is named by its file', () => {
  const testResults = [
    { name: '/r/a.test.ts', status: 'failed', assertionResults: [] },
    {
      name: '/r/b.test.ts',
      status: 'failed',
      assertionResults: [
        { status: 'failed', fullName: 'x y' },
        { status: 'passed', fullName: 'z' },
      ],
    },
    { name: '/r/c.test.ts', status: 'passed', assertionResults: [{ status: 'passed', fullName: 'z' }] },
  ];
  assert.deepEqual(vitestFailures({ testResults }, '/r'), ['a.test.ts', 'b.test.ts > x y']);
});
