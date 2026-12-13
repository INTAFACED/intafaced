import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { evaluateClosure, isMainCiCode, isMovedGlobalForCommit } from './closure-reuse.mjs';
import { affectedPackagesForTask, buildRepoImportGraph, loadWorkspace, scanFileExactCrossReads } from './workspace-graph.mjs';
import { classify, shardMatrix } from './ci-affected.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ws = loadWorkspace(ROOT);
const crossReads = scanFileExactCrossReads(ROOT, ws);

// Catches: pure-Node workspace-graph.mjs diverging from turbo's reverse-dependency graph and dropping a dependent package from CI.
test('workspace-graph matches turbo --dry-run=json 1:1 on core packages', () => {
  for (const dir of ['packages/ui', 'packages/money-math', 'apps/customer']) {
    const ours = affectedPackagesForTask([`${dir}/src/index.ts`], { root: ROOT, ws, task: 'test', crossReads: [] }).packages;
    const dry = JSON.parse(
      execFileSync('pnpm', ['-s', 'turbo', 'run', 'test', '--dry-run=json', `--filter=...{./${dir}}`], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 64 << 20,
      }),
    );
    const turboPkgs = [
      ...new Set((dry.tasks || []).filter((t) => t.task === 'test' && t.command && t.command !== '<NONEXISTENT>').map((t) => t.package)),
    ].sort();
    assert.deepEqual(ours, turboPkgs);
  }
});

// Catches: coarse package-level cross-reads dragging all 5 svc-trade shards on customer UI edits, or missing svc-trade/pq-tls.test.ts when apps/customer/Dockerfile changes.
test('file-exact cross-package reads: customer UI edit never drags svc-trade, but customer Dockerfile DOES', () => {
  const uiEdit = affectedPackagesForTask(['apps/customer/src/app/shell.css'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(uiEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), false);
  const dockerEdit = affectedPackagesForTask(['apps/customer/Dockerfile'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(dockerEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), true);
});

// Catches: shardMatrix re-introducing the unconditional 219 s svc-protocol Foundry shard on unrelated customer PRs, or dropping it when svc-protocol changes.
test('shardMatrix drops unconditional svc-protocol when svc-protocol is not affected, keeps it when affected', () => {
  const custOnly = shardMatrix({ full: false, affected: true }, ['@intafaced/customer']);
  assert.equal(custOnly.includes('3/34'), false, 'customer-only PR must not run svc-protocol shard 3/34');
  const withProto = shardMatrix({ full: false, affected: true }, ['@intafaced/customer', '@intafaced/svc-protocol']);
  assert.equal(withProto.includes('3/34'), true, 'svc-protocol change MUST run shard 3/34');
});

// Catches: CI data files (proven-steps.json, ceilings.json) or Playwright real-app journeys exploding into full=true 34-shard unit test runs.
test('proven-steps.json, ceilings.json, and real-app .pw.mjs never trigger full=true unit test explosion', () => {
  assert.deepEqual(classify(['tooling/ci/proven-steps.json']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['tooling/ci/ceilings.json']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/src/app/shell.css', 'tooling/ci/ceilings.json']), { full: false, affected: true, rust: false });
  assert.deepEqual(classify(['apps/customer/tests/real-app/J-derivatives-01-hl-orders-venue.pw.mjs']), {
    full: false,
    affected: false,
    rust: false,
  });
});

// Catches: compositional closure reuse falsely skipping colliding concurrent PRs, CI-code changes, or daily full runs, or failing to reuse disjoint exact-input closures.
test('compositional closure reuse: disjoint concurrent PRs reuse; colliding PRs run ONLY interaction tests; planted faults fail closed', () => {
  const files = [
    'apps/customer/package.json',
    'apps/customer/src/a.ts',
    'apps/customer/src/a.test.ts',
    'apps/customer/src/b.ts',
    'apps/customer/src/b.test.ts',
    'apps/customer/src/shared.ts',
    'apps/customer/src/ab.test.ts',
  ];
  const content = {
    'apps/customer/package.json': JSON.stringify({ name: '@intafaced/customer', scripts: { test: 'vitest', typecheck: 'tsc' } }),
    'apps/customer/src/a.ts': "import './shared'; export const a = 1;",
    'apps/customer/src/a.test.ts': "import './a';",
    'apps/customer/src/b.ts': 'export const b = 2;',
    'apps/customer/src/b.test.ts': "import './b';",
    'apps/customer/src/shared.ts': 'export const s = 0;',
    'apps/customer/src/ab.test.ts': "import './a'; import './b';",
  };
  const graph = buildRepoImportGraph({ files, read: (f) => content[f] ?? '' });
  const okPr = { ok: true, pr: { number: 42 }, runId: 999, testsBase: 'b0', gatesBase: 'p0', gatesOk: true, toolingOk: true };
  const disjoint = evaluateClosure({
    sha: 'h1',
    baseSha: 'p0',
    commits: [
      {
        sha: 'h1',
        parent: 'p0',
        files: ['apps/customer/src/a.test.ts'],
        prInfo: okPr,
        movedFiles: ['services/svc-notify/src/x.ts'],
        exactTreeMatch: false,
        exactGatesTreeMatch: true,
      },
    ],
    diffFromBase: ['apps/customer/src/a.test.ts'],
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'skip', files: [] },
  });
  assert.equal(disjoint.testsMode, 'reuse');
  assert.equal(disjoint.buildMode, 'reuse');
  assert.equal(disjoint.gatesMode, 'reuse');
  assert.equal(disjoint.toolingMode, 'skip');
  const colliding = evaluateClosure({
    sha: 'h2',
    baseSha: 'p0',
    commits: [
      {
        sha: 'h2',
        parent: 'p0',
        files: ['apps/customer/src/a.ts'],
        prInfo: okPr,
        movedFiles: ['apps/customer/src/b.ts'],
        exactTreeMatch: false,
        exactGatesTreeMatch: false,
      },
    ],
    diffFromBase: ['apps/customer/src/a.ts'],
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'skip', files: [] },
  });
  assert.equal(colliding.testsMode, 'targeted');
  assert.deepEqual(colliding.targetedTests, ['apps/customer/src/ab.test.ts']);
  assert.equal(colliding.gatesMode, 'fast');
  const ciEdit = evaluateClosure({
    sha: 'h3',
    baseSha: 'p0',
    commits: [
      {
        sha: 'h3',
        parent: 'p0',
        files: ['tooling/ci/gates.mjs'],
        prInfo: okPr,
        movedFiles: [],
        exactTreeMatch: true,
        exactGatesTreeMatch: true,
      },
    ],
    diffFromBase: ['tooling/ci/gates.mjs'],
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'full', files: [] },
  });
  assert.equal(ciEdit.testsMode, 'fallback');
  assert.equal(ciEdit.gatesMode, 'full');
  const daily = evaluateClosure({
    sha: 'h4',
    baseSha: null,
    commits: [],
    diffFromBase: [],
    graph,
    ws,
    crossReads: [],
    toolingTarget: { mode: 'full', files: [] },
  });
  assert.equal(daily.testsMode, 'full');
  assert.equal(daily.gatesMode, 'full');
  assert.equal(daily.toolingMode, 'full');
  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['apps/customer/src/a.ts']), false);
  assert.equal(isMovedGlobalForCommit('crates/svc-bank/src/lib.rs', ['crates/svc-ledger/src/lib.rs']), true);
  assert.equal(isMainCiCode('tooling/ci/proven-steps.json'), false);
  assert.equal(isMainCiCode('.github/workflows/ci.yml'), true);
});
