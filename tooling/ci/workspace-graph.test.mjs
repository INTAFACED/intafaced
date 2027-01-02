import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { classify, SHARD_COUNT, shardMatrix } from './ci-affected.mjs';
import { shardList, testPackages } from './test-shards.mjs';
import { affectedPackagesForTask, exactCrossReadEdgesForFiles, loadWorkspace, scanFileExactCrossReads } from './workspace-graph.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
/** turbo's own program. `.bin/turbo` starts a shell and a Node first, only to find it. */
const turboProgram = () => {
  const bin = join(ROOT, 'node_modules', '.bin', 'turbo');
  try {
    const ofTurbo = createRequire(createRequire(join(ROOT, 'package.json')).resolve('turbo/package.json'));
    return ofTurbo.resolve(`@turbo/${process.platform}-${process.arch === 'x64' ? '64' : process.arch}/bin/turbo`);
  } catch {
    return bin;
  }
};
const TURBO_BIN = turboProgram();

/**
 * The workspace as turbo's graph sees it: every manifest, turbo.json and the lockfile, and no source. In the checkout itself, two
 * thirds of turbo's time went into hashing files, which no answer below holds.
 */
const GRAPH = mkdtempSync(join(tmpdir(), 'workspace-graph-'));
after(() => rmSync(GRAPH, { recursive: true, force: true }));
const graphFiles = ['package.json', '**/package.json', 'turbo.json', '**/turbo.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'];
const listed = execFileSync('git', ['ls-files', '-z', '--', ...graphFiles.map((f) => `:(glob)${f}`)], { cwd: ROOT, encoding: 'utf8' });
for (const f of listed.split('\0').filter((f) => f && existsSync(join(ROOT, f)))) cpSync(join(ROOT, f), join(GRAPH, f));

const run = promisify(execFile);
const runTurbo = async (args) => {
  const [bin, all] = existsSync(TURBO_BIN) ? [TURBO_BIN, args] : ['pnpm', ['-s', 'turbo', ...args]];
  return (await run(bin, all, { cwd: GRAPH, encoding: 'utf8', maxBuffer: 64 << 20 })).stdout;
};
const dryRun = async (task, dir) => JSON.parse(await runTurbo(['run', task, '--dry-run=json', `--filter=...{./${dir}}`]));
const ASKED = ['packages/ui', 'packages/money-math', 'apps/customer', 'services/svc-protocol', 'packages/db'];
/** None of these questions needs another's answer, so turbo works on all of them while this file reads the workspace itself. */
const turboAnswers = Promise.all(ASKED.map((dir) => Promise.all([dryRun('test', dir), dryRun('build', dir)])));

const ws = loadWorkspace(ROOT);
const crossReads = scanFileExactCrossReads(ROOT, ws);

// Catches: pure-Node workspace-graph.mjs diverging from turbo's reverse-dependency graph and dropping a dependent package from CI.
test('workspace-graph matches turbo --dry-run=json 1:1 on test tasks and customer build reach', async () => {
  const answers = await turboAnswers;
  for (const [i, dir] of ASKED.entries()) {
    const [dry, dryBuild] = answers[i];
    const ours = affectedPackagesForTask([`${dir}/src/index.ts`], { root: ROOT, ws, task: 'test', crossReads: [] }).packages;
    const turboPkgs = [
      ...new Set((dry.tasks || []).filter((t) => t.task === 'test' && t.command && t.command !== '<NONEXISTENT>').map((t) => t.package)),
    ].sort();
    assert.deepEqual(ours, turboPkgs, `test mismatch for ${dir}`);

    const oursBuild = affectedPackagesForTask([`${dir}/src/index.ts`], { root: ROOT, ws, task: 'build', crossReads: [] }).packages;
    const turboBuildsCustomer = (dryBuild.tasks || []).some((t) => t.task === 'build' && t.package === '@intafaced/customer');
    assert.equal(oursBuild.includes('@intafaced/customer'), turboBuildsCustomer, `customer build reach mismatch for ${dir}`);
  }
});

// Catches: coarse package-level cross-reads dragging all 5 svc-trade shards or unrelated packages on customer UI edits, or missing svc-trade when apps/customer/Dockerfile changes, or losing manual test-read-edges.json entries like packages/i18n.
test('file-exact cross-package reads skip svc-trade on customer UI edits, include it on Dockerfile, and keep manual edges', () => {
  const uiEdit = affectedPackagesForTask(['apps/customer/src/app/shell.css'], { root: ROOT, ws, task: 'test', crossReads });
  assert.deepEqual(uiEdit.packages, ['@intafaced/customer'], 'customer CSS edit runs only the customer tests');
  assert.equal(uiEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), false);

  const dockerEdit = affectedPackagesForTask(['apps/customer/Dockerfile'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(dockerEdit.packages.includes('@intafaced/svc-trade'), true, 'customer Dockerfile edit MUST run @intafaced/svc-trade');
  assert.equal(dockerEdit.exactReaderFiles.includes('services/svc-trade/src/venue/pq-tls.test.ts'), true);
  assert.deepEqual(exactCrossReadEdgesForFiles(['apps/customer/Dockerfile'], crossReads)['services/svc-trade'], [
    'apps/customer/Dockerfile',
  ]);

  const supportEdit = affectedPackagesForTask(['services/svc-support/src/index.ts'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(
    supportEdit.packages.includes('@intafaced/i18n'),
    true,
    'manual test-read-edges.json entry for @intafaced/i18n stays intact',
  );
});

// Catches: a change in the app that breaks Raycast's answers, their types or their guard, while every check of it is green (#19665, #19087).
test("an edit of the app reaches Raycast's answers when they are made of that file, near or far, and only then", () => {
  const reached = (file) => affectedPackagesForTask([file], { root: ROOT, ws, task: 'typecheck', crossReads }).packages;
  assert.equal(reached('apps/customer/src/next/base/dec.ts').includes('intafaced-answers'), true, 'a file they import');
  assert.equal(reached('apps/customer/src/features/session/page-session.ts').includes('intafaced-answers'), true, 'one behind it');
  assert.equal(reached('apps/customer/src/app/boot.ts').includes('intafaced-answers'), false, 'one that only the app loads');
  assert.deepEqual(Object.keys(exactCrossReadEdgesForFiles(['apps/customer/src/next/base/dec.ts'], crossReads)), ['apps/raycast']);
});

// Catches: shardMatrix re-introducing the unconditional svc-protocol Foundry shard on unrelated customer PRs, or dropping it when svc-protocol or one of its dependencies changes.
test('shardMatrix skips svc-protocol shard when unaffected and keeps it when svc-protocol or its dependency changes', () => {
  const protoShards = shardList(testPackages(ROOT), SHARD_COUNT)
    .map((s, i) => (s.names.includes('@intafaced/svc-protocol') ? `${i + 1}/${SHARD_COUNT}` : null))
    .filter(Boolean);
  assert.ok(protoShards.length > 0, 'workspace has at least one svc-protocol shard');

  const custOnly = shardMatrix({ full: false, affected: true }, ['@intafaced/customer']);
  for (const sh of protoShards) assert.equal(custOnly.includes(sh), false, `customer-only change must not run svc-protocol shard ${sh}`);

  const withProto = shardMatrix({ full: false, affected: true }, ['@intafaced/customer', '@intafaced/svc-protocol']);
  for (const sh of protoShards) assert.equal(withProto.includes(sh), true, `svc-protocol change MUST run shard ${sh}`);

  const dbDep = affectedPackagesForTask(['packages/db/src/index.ts'], { root: ROOT, ws, task: 'test', crossReads });
  assert.equal(dbDep.packages.includes('@intafaced/svc-protocol'), true, 'packages/db change reaches @intafaced/svc-protocol');
  const dbShards = shardMatrix({ full: false, affected: true }, dbDep.packages);
  for (const sh of protoShards) assert.equal(dbShards.includes(sh), true, `packages/db change MUST run svc-protocol shard ${sh}`);
});

// Catches: CI data files (test-seconds.json), look-baselines, or non-real-app .pw.mjs exploding into full/affected Vitest runs, while keeping real-app .pw.mjs covered for cited-paths.test.mjs.
test('classify narrows CI-data, look-baselines, and non-real-app .pw.mjs without skipping real-app journey Vitest readers', () => {
  assert.deepEqual(classify(['tooling/ci/test-seconds.json']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/src/app/shell.css', 'tooling/ci/test-seconds.json']), {
    full: false,
    affected: true,
    rust: false,
  });
  assert.deepEqual(classify(['apps/customer/look-baselines/home/phone.png']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/src/app/boot-frame.pw.mjs']), { full: false, affected: false, rust: false });
  assert.deepEqual(classify(['apps/customer/tests/real-app/J-home-ia-01.pw.mjs']), { full: false, affected: true, rust: false });
});
