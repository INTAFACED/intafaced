import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify, shardMatrix } from './ci-affected.mjs';
import { affectedPackagesForTask, exactCrossReadEdgesForFiles, loadWorkspace, scanFileExactCrossReads } from './workspace-graph.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const ws = loadWorkspace(ROOT);
const crossReads = scanFileExactCrossReads(ROOT, ws);

// Catches: pure-Node workspace-graph.mjs diverging from turbo's reverse-dependency graph and dropping a dependent package from CI.
test('workspace-graph matches turbo --dry-run=json 1:1 on test tasks and customer build reach', () => {
  for (const dir of ['packages/ui', 'packages/money-math', 'apps/customer', 'services/svc-protocol', 'packages/db']) {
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
    assert.deepEqual(ours, turboPkgs, `test mismatch for ${dir}`);

    const oursBuild = affectedPackagesForTask([`${dir}/src/index.ts`], { root: ROOT, ws, task: 'build', crossReads: [] }).packages;
    const dryBuild = JSON.parse(
      execFileSync('pnpm', ['-s', 'turbo', 'run', 'build', '--dry-run=json', `--filter=...{./${dir}}`], {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 64 << 20,
      }),
    );
    const turboBuildsCustomer = (dryBuild.tasks || []).some((t) => t.task === 'build' && t.package === '@intafaced/customer');
    assert.equal(oursBuild.includes('@intafaced/customer'), turboBuildsCustomer, `customer build reach mismatch for ${dir}`);
  }
});

// Catches: coarse package-level cross-reads dragging all 5 svc-trade shards or unrelated ui dependents on customer UI edits, or missing svc-trade when apps/customer/Dockerfile changes, or losing manual test-read-edges.json entries like packages/i18n.
test('file-exact cross-package reads skip svc-trade on customer UI edits, include it on Dockerfile, and keep manual edges', () => {
  const uiEdit = affectedPackagesForTask(['apps/customer/src/app/shell.css'], { root: ROOT, ws, task: 'test', crossReads });
  assert.deepEqual(uiEdit.packages, ['@intafaced/customer', '@intafaced/ui'], 'customer CSS edit runs only customer + ui token tests');
  assert.equal(uiEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), false);

  const dockerEdit = affectedPackagesForTask(['apps/customer/Dockerfile'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(dockerEdit.packages.includes('@intafaced/svc-trade'), true, 'customer Dockerfile edit MUST run @intafaced/svc-trade');
  assert.equal(dockerEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), true);
  assert.deepEqual(exactCrossReadEdgesForFiles(['apps/customer/Dockerfile'], crossReads)['services/svc-trade'], [
    'apps/customer/Dockerfile',
  ]);

  const payEdit = affectedPackagesForTask(['services/svc-pay/src/index.ts'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(payEdit.packages.includes('@intafaced/i18n'), true, 'manual test-read-edges.json entry for @intafaced/i18n stays intact');
});

// Catches: shardMatrix re-introducing the unconditional svc-protocol Foundry shard on unrelated customer PRs, or dropping it when svc-protocol or one of its dependencies changes.
test('shardMatrix skips svc-protocol shard when unaffected and keeps it when svc-protocol or its dependency changes', () => {
  const custOnly = shardMatrix({ full: false, affected: true }, ['@intafaced/customer']);
  assert.equal(custOnly.includes('3/34'), false, 'customer-only change must not run svc-protocol shard 3/34');

  const withProto = shardMatrix({ full: false, affected: true }, ['@intafaced/customer', '@intafaced/svc-protocol']);
  assert.equal(withProto.includes('3/34'), true, 'svc-protocol change MUST run shard 3/34');

  const dbDep = affectedPackagesForTask(['packages/db/src/index.ts'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(dbDep.packages.includes('@intafaced/svc-protocol'), true, 'packages/db change reaches @intafaced/svc-protocol');
  assert.equal(shardMatrix({ full: false, affected: true }, dbDep.packages).includes('3/34'), true);
});

// Catches: CI data files (proven-steps.json, ceilings.json), look-baselines, or non-real-app .pw.mjs exploding into full/affected Vitest runs, while keeping real-app .pw.mjs covered for cited-paths.test.mjs.
test('classify narrows CI-data, look-baselines, and non-real-app .pw.mjs without skipping real-app journey Vitest readers', () => {
  assert.deepEqual(classify(['tooling/ci/proven-steps.json']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['tooling/ci/ceilings.json']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/src/app/shell.css', 'tooling/ci/ceilings.json']), {
    full: false,
    affected: true,
    rust: false,
  });
  assert.deepEqual(classify(['apps/customer/look-baselines/home/phone.png']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/src/app/boot-frame.pw.mjs']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/tests/real-app/J-home-ia-01.pw.mjs']), { full: false, affected: true, rust: false });
});
