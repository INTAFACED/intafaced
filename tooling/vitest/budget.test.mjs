import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_BUDGET, nodeStorageOff, workerExecArgv, workerPool, workspaceExternalDeps } from './budget.mjs';
import { localWorkerHeap, localWorkers } from '../scripts/local-jobs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AREAS = ['apps', 'packages', 'services', 'tooling'];
const CONFIGS = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.mjs', 'vitest.config.js', 'vite.config.ts'];

export function vitestPackages(root = ROOT) {
  const found = [];
  for (const area of AREAS) {
    const dir = join(root, area);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const pj = join(dir, name, 'package.json');
      if (!existsSync(pj)) continue;
      const script = JSON.parse(readFileSync(pj, 'utf8')).scripts?.test ?? '';
      if (/\bvitest\b/u.test(script)) found.push(`${area}/${name}`);
    }
  }
  return found.sort();
}

export function missingBudget(pkg, root = ROOT) {
  const file = CONFIGS.map((c) => join(root, pkg, c)).find((p) => existsSync(p));
  if (!file) return 'no vitest config, so vitest runs on its 5 s / 10 s defaults';
  const text = readFileSync(file, 'utf8');
  if (!/from ['"][./]*(?:tooling\/)?vitest\/budget\.mjs['"]/u.test(text))
    return `${file.slice(root.length + 1)} does not import tooling/vitest/budget.mjs`;
  const rel = file.slice(root.length + 1);
  const spread = text.search(/\.\.\.TEST_BUDGET\b/u);
  if (spread < 0) return `${rel} does not spread TEST_BUDGET into test`;
  for (const m of text.matchAll(/\b(testTimeout|hookTimeout)\s*:\s*([\d_]+)/gu)) {
    const [, key, raw] = m;
    if (m.index < spread) return `${rel} sets ${key} before ...TEST_BUDGET, which replaces it`;
    if (Number(raw.replaceAll('_', '')) < TEST_BUDGET[key]) return `${rel} shortens ${key} below the budget (${raw})`;
  }
  return null;
}

test('every package whose tests run on vitest takes the shared budget', () => {
  const pkgs = vitestPackages();
  assert.ok(pkgs.length > 20, `found only ${pkgs.length} vitest packages: the walk is broken`);
  const missing = pkgs.map((p) => [p, missingBudget(p)]).filter(([, why]) => why);
  assert.deepEqual(
    missing.map(([p, why]) => `${p}: ${why}`),
    [],
    "add `import { TEST_BUDGET } from '<relative path>/tooling/vitest/budget.mjs'` and `test: { ...TEST_BUDGET, ... }` to its vitest config",
  );
  const mockLines = execFileSync('git', ['grep', '-n', '-E', 'vi\\.(do)?mock\\([\'"]@intafaced/', '--', 'apps', 'packages', 'services'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  })
    .trim()
    .split('\n')
    .filter(Boolean);
  const unguarded = [];
  for (const line of mockLines) {
    const m = /^((?:apps|packages|services)\/[^/]+)\/([^:]+):\d+:.*vi\.(?:do)?mock\(['"]@intafaced\/([^'"/]+)(?:\/([^'"]+))?['"]/.exec(
      line,
    );
    if (!m) continue;
    const [, pkg, file, dep, sub] = m;
    const pat = workspaceExternalDeps(join(ROOT, pkg)).server.deps.external[0];
    const probe = `/repo/packages/${dep}/dist/${sub ?? 'index'}.js`;
    if (pat.test(probe))
      unguarded.push(`${pkg}/${file} mocks @intafaced/${dep}${sub ? `/${sub}` : ''} — add to MOCKED_DIST_BY_PKG['${pkg}']`);
  }
  assert.deepEqual(unguarded, []);
});

test('the check refuses each way a config can lose the budget, and passes one that keeps it', () => {
  const root = mkdtempSync(join(tmpdir(), 'vitest-budget-'));
  try {
    const plant = (name, config, file = 'vitest.config.ts') => {
      const dir = join(root, 'services', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
      if (config !== null) writeFileSync(join(dir, file), config);
    };
    const imp = "import { TEST_BUDGET } from '../../tooling/vitest/budget.mjs';\n";
    plant('no-config', null);
    plant('no-import', 'export default { test: { testTimeout: 30_000 } };');
    plant('no-spread', `${imp}export default { test: {} };`);
    plant('shorter', `${imp}export default { test: { ...TEST_BUDGET, hookTimeout: 10_000 } };`);
    plant('before', `${imp}export default { test: { testTimeout: 60_000, ...TEST_BUDGET } };`);
    plant('longer', `${imp}export default { test: { ...TEST_BUDGET, testTimeout: 60_000 } };`);
    plant('kept', `${imp}export default { test: { ...TEST_BUDGET } };`);
    plant('vite-without', 'export default { test: {} };', 'vite.config.ts');
    plant('vite-kept', `${imp}export default { test: { ...TEST_BUDGET } };`, 'vite.config.ts');
    const why = Object.fromEntries(vitestPackages(root).map((p) => [p.split('/')[1], missingBudget(p, root)]));
    assert.match(why['no-config'], /no vitest config/u);
    assert.match(why['no-import'], /does not import/u);
    assert.match(why['no-spread'], /does not spread/u);
    assert.match(why.shorter, /shortens hookTimeout/u);
    assert.match(why.before, /sets testTimeout before/u);
    assert.equal(why.longer, null);
    assert.equal(why.kept, null);
    assert.match(why['vite-without'], /vite\.config\.ts does not import/u);
    assert.equal(why['vite-kept'], null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Node's own localStorage is off in the test workers from Node 25, and CI's Node 22 runs as it did", () => {
  assert.deepEqual(nodeStorageOff('22.21.1'), {});
  assert.deepEqual(nodeStorageOff('24.11.0'), {});
  assert.deepEqual(nodeStorageOff('25.0.0'), { execArgv: ['--no-experimental-webstorage'] });
  assert.deepEqual(nodeStorageOff('26.3.1'), { execArgv: ['--no-experimental-webstorage'] });
});

test('a config that prefers threads runs processes when the workers take node flags', async () => {
  assert.equal(workerPool({}), 'threads');
  assert.equal(TEST_BUDGET.pool, workerPool(TEST_BUDGET));
  assert.equal(workerPool({ execArgv: [] }), 'threads');
  assert.equal(workerPool({ execArgv: ['--max-old-space-size=1024'] }), 'forks');
  assert.equal(workerPool({ execArgv: ['--no-experimental-webstorage'] }), 'forks');
  assert.deepEqual(workerExecArgv('22.24.0', { INTAFACED_LOCAL_JOBS: '2' }), []);
  assert.deepEqual(workerExecArgv('24.11.0', { INTAFACED_LOCAL_JOBS: '2' }), []);
  assert.equal(workerPool({ execArgv: workerExecArgv('22.24.0', { INTAFACED_LOCAL_JOBS: '2' }) }), 'threads');
  assert.equal(workerPool({ execArgv: workerExecArgv('24.11.0', { INTAFACED_LOCAL_JOBS: '2' }) }), 'threads');
  assert.deepEqual(workerExecArgv('25.0.0', {}), ['--no-experimental-webstorage']);
  assert.deepEqual(workerExecArgv('25.0.0', { INTAFACED_LOCAL_JOBS: '2' }), ['--no-experimental-webstorage', '--max-old-space-size=1024']);
  assert.deepEqual(workerExecArgv('25.0.0', { INTAFACED_LOCAL_JOBS: '2', NODE_OPTIONS: '--max-old-space-size=1024' }), [
    '--no-experimental-webstorage',
  ]);
  assert.equal(workerPool({ execArgv: workerExecArgv('25.0.0', { INTAFACED_LOCAL_JOBS: '2' }) }), 'forks');
  assert.deepEqual(localWorkerHeap({}), []);
  assert.deepEqual(localWorkerHeap({ INTAFACED_LOCAL_JOBS: '2' }), ['--max-old-space-size=1024']);
  assert.deepEqual(localWorkerHeap({ INTAFACED_LOCAL_JOBS: '2', NODE_OPTIONS: '--max-old-space-size=1024' }), []);
  assert.deepEqual(localWorkers({}), {});
  assert.deepEqual(localWorkers({ INTAFACED_LOCAL_JOBS: '2' }), { maxWorkers: 1 });
  assert.deepEqual(localWorkers({ INTAFACED_LOCAL_JOBS: '2', VITEST_MAX_WORKERS: '2' }), { maxWorkers: 2 });
  assert.deepEqual(localWorkers({ INTAFACED_LOCAL_JOBS: '2', CI: 'true' }), { maxWorkers: 2 });
  const { Worker } = await import('node:worker_threads');
  assert.throws(() => new Worker('0', { eval: true, execArgv: ['--max-old-space-size=1024'] }), { code: 'ERR_WORKER_INVALID_EXEC_ARGV' });
});
