// Every package whose tests run on vitest takes the one shared budget (tooling/vitest/budget.mjs), so a new package or a
// new config can't fall back to vitest's 5 s / 10 s defaults and go red on a loaded runner (#7659, #8213, #8217, #8218,
// #8309, #8605). It reads each package's `test` script and its vitest config as text; it runs nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_BUDGET, nodeStorageOff, workerPool } from './budget.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const AREAS = ['apps', 'packages', 'services', 'tooling'];
// As vitest picks them: a package with no vitest config runs its tests on its vite.config.ts (apps/customer).
const CONFIGS = ['vitest.config.ts', 'vitest.config.mts', 'vitest.config.mjs', 'vitest.config.js', 'vite.config.ts'];

/** Each package (`<area>/<name>`) whose `test` script runs vitest. */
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

/** Why this package's vitest runs without the shared budget, or null when it takes it. */
export function missingBudget(pkg, root = ROOT) {
  const file = CONFIGS.map((c) => join(root, pkg, c)).find((p) => existsSync(p));
  if (!file) return 'no vitest config, so vitest runs on its 5 s / 10 s defaults';
  const text = readFileSync(file, 'utf8');
  if (!/from ['"][./]*(?:tooling\/)?vitest\/budget\.mjs['"]/u.test(text))
    return `${file.slice(root.length + 1)} does not import tooling/vitest/budget.mjs`;
  const rel = file.slice(root.length + 1);
  const spread = text.search(/\.\.\.TEST_BUDGET\b/u);
  if (spread < 0) return `${rel} does not spread TEST_BUDGET into test`;
  // A package may wait longer (tooling/pay-sim), never shorter, and only after the spread: a key before it is
  // silently replaced by the budget.
  for (const m of text.matchAll(/\b(testTimeout|hookTimeout)\s*:\s*([\d_]+)/gu)) {
    const [, key, raw] = m;
    if (m.index < spread) return `${rel} sets ${key} before ...TEST_BUDGET, which replaces it`;
    if (Number(raw.replaceAll('_', '')) < TEST_BUDGET[key]) return `${rel} shortens ${key} below the budget (${raw})`;
  }
  return null;
}

test('every package whose tests run on vitest takes the shared budget', () => {
  const pkgs = vitestPackages();
  assert.ok(pkgs.length > 40, `found only ${pkgs.length} vitest packages: the walk is broken`);
  const missing = pkgs.map((p) => [p, missingBudget(p)]).filter(([, why]) => why);
  assert.deepEqual(
    missing.map(([p, why]) => `${p}: ${why}`),
    [],
    "add `import { TEST_BUDGET } from '<relative path>/tooling/vitest/budget.mjs'` and `test: { ...TEST_BUDGET, ... }` to its vitest config",
  );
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

// #14481: Node refuses a worker thread these flags, so a config preferring threads runs processes when the budget sets any.
test('a config that prefers threads runs processes when the workers take node flags', async () => {
  assert.equal(workerPool({}), 'threads');
  assert.equal(workerPool({ execArgv: [] }), 'threads');
  assert.equal(workerPool({ execArgv: ['--max-old-space-size=1024'] }), 'forks');
  assert.equal(workerPool({ execArgv: ['--no-experimental-webstorage'] }), 'forks');
  // The reason, from Node itself: a worker thread started with the heap flag is refused.
  const { Worker } = await import('node:worker_threads');
  assert.throws(() => new Worker('0', { eval: true, execArgv: ['--max-old-space-size=1024'] }), { code: 'ERR_WORKER_INVALID_EXEC_ARGV' });
});
