import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateClosure, isMainCiCode, isMovedGlobalForCommit } from './closure-reuse.mjs';
import { affectedToolingTests, buildRepoImportGraph, loadWorkspace, reachTests } from './workspace-graph.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ws = loadWorkspace(ROOT);

// Catches: compositional closure reuse falsely skipping colliding concurrent PRs, edited squash blobs, CI-code changes, or daily full runs, or failing to reuse disjoint exact-input closures.
test('compositional closure reuse: disjoint PRs reuse, colliding PRs run exact interaction tests, and planted faults fail closed', () => {
  const files = [
    'apps/customer/package.json',
    'apps/customer/src/a.ts',
    'apps/customer/src/a.test.ts',
    'apps/customer/src/b.ts',
    'apps/customer/src/b.test.ts',
    'apps/customer/src/shared.ts',
    'apps/customer/src/ab.test.ts',
    'apps/customer/tests/real-app/J-home-ia-01.pw.mjs',
    'apps/customer/tests/real-app/cited-paths.test.mjs',
    'apps/customer/scripts/futures-selectors.test.mjs',
  ];
  const content = {
    'apps/customer/package.json': JSON.stringify({ name: '@intafaced/customer', scripts: { test: 'vitest', typecheck: 'tsc' } }),
    'apps/customer/src/a.ts': "import './shared'; export const a = 1;",
    'apps/customer/src/a.test.ts': "import './a';",
    'apps/customer/src/b.ts': 'export const b = 2;',
    'apps/customer/src/b.test.ts': "import './b';",
    'apps/customer/src/shared.ts': 'export const s = 0;',
    'apps/customer/src/ab.test.ts': "import './a'; import './b';",
    'apps/customer/tests/real-app/J-home-ia-01.pw.mjs': 'export {};',
    'apps/customer/tests/real-app/cited-paths.test.mjs': "import { readdirSync } from 'node:fs'; readdirSync('.');",
    'apps/customer/scripts/futures-selectors.test.mjs': 'export {};',
  };
  const graph = buildRepoImportGraph({ files, read: (f) => content[f] ?? '' });
  const okPr = { ok: true, pr: { number: 42 }, runId: 999, testsBase: 'b0' };

  const disjoint = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h1',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(disjoint.testsMode, 'reuse');
  assert.equal(disjoint.buildMode, 'reuse');

  const colliding = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2',
        parent: 'p0',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/b.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(colliding.testsMode, 'targeted');
  assert.deepEqual(colliding.targetedTests, ['apps/customer/src/ab.test.ts']);
  assert.equal(colliding.buildMode, 'targeted');
  assert.deepEqual(colliding.targetedBuildDirs, ['apps/customer']);

  const sameFileConflict = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2b',
        parent: 'p0',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/a.ts'],
        exactTreeMatch: false,
        prBlobsVerified: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(sameFileConflict.testsMode, 'targeted');
  assert.deepEqual(sameFileConflict.targetedTests, ['apps/customer/src/a.test.ts', 'apps/customer/src/ab.test.ts']);

  const tamperedBlob = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2c',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.notEqual(tamperedBlob.testsMode, 'reuse');

  const pwOnly = evaluateClosure({
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2d',
        parent: 'p0',
        files: ['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'],
        prInfo: { ok: false, why: 'no PR run' },
        movedFiles: null,
        prBlobsVerified: false,
      },
    ],
    diffFromBase: ['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'],
    classification: { full: false, affected: true, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(pwOnly.testsMode, 'targeted');
  assert.equal(pwOnly.buildMode, 'none');
  assert.deepEqual(pwOnly.targetedTests, [
    'apps/customer/scripts/futures-selectors.test.mjs',
    'apps/customer/tests/real-app/cited-paths.test.mjs',
  ]);

  const ciEdit = evaluateClosure({
    baseSha: 'p0',
    commits: [{ sha: 'h3', parent: 'p0', files: ['tooling/ci/gates.mjs'], prInfo: okPr, movedFiles: [], exactTreeMatch: true }],
    diffFromBase: ['tooling/ci/gates.mjs'],
    classification: { full: false, affected: false, rust: false },
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(ciEdit.testsMode, 'fallback');

  const daily = evaluateClosure({
    baseSha: null,
    commits: [],
    diffFromBase: [],
    graph,
    ws,
    crossReads: [],
  });
  assert.equal(daily.testsMode, 'full');

  const manualHit = reachTests(graph, ['services/svc-pay/src/x.ts'], {
    crossReads: [{ readerPkg: 'apps/customer', readerFile: null, targetPkg: 'services/svc-pay', targetPrefix: 'services/svc-pay' }],
  });
  assert.equal(manualHit.tests.includes('apps/customer/src/a.test.ts'), true);

  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['apps/customer/src/a.ts']), false);
  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['crates/svc-ledger/src/lib.rs']), true);
  assert.equal(isMainCiCode('tooling/ci/proven-steps.json'), false);
  assert.equal(isMainCiCode('.github/workflows/ci.yml'), true);

  assert.equal(disjoint.gatesMode, 'fast');
  assert.equal(ciEdit.gatesMode, 'full');
  assert.equal(daily.gatesMode, 'full');
  assert.equal(daily.toolingMode, 'full');
  assert.deepEqual(affectedToolingTests(['apps/customer/src/app/shell.css'], ROOT), { mode: 'skip', files: [] });
  assert.equal(affectedToolingTests(['tooling/ci/gates.mjs'], ROOT).mode, 'full');
  const ceilTool = affectedToolingTests(['tooling/ci/ceilings.json'], ROOT);
  assert.equal(ceilTool.mode, 'targeted');
  assert.ok(ceilTool.files.length > 0 && ceilTool.files.length <= 80);
  const realAppTool = affectedToolingTests(['apps/customer/tests/real-app/J-home-ia-01.pw.mjs'], ROOT);
  assert.equal(realAppTool.mode, 'targeted');
  assert.ok(realAppTool.files.length > 0, 'journey-file edit runs journey-scan tooling tests');
});
