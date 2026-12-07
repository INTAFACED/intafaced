// The one setting that bounds local checks on a shared machine (local-jobs.mjs, project-state#3420), and vitest's part
// of it reaching every package through TEST_BUDGET.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { localNextBuild } from './local-jobs.mjs';

const BUDGET = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', 'vitest', 'budget.mjs')).href;

test("on a shared machine each vitest worker's heap is bounded, so one heavy file can't hold the box's memory (project-state#4417)", () => {
  const { INTAFACED_LOCAL_JOBS: _unset, ...env } = process.env;
  const argv = (extra) =>
    JSON.parse(
      spawnSync(
        'node',
        [
          '--input-type=module',
          '-e',
          `import { TEST_BUDGET } from ${JSON.stringify(BUDGET)}; console.log(JSON.stringify(TEST_BUDGET.execArgv ?? []));`,
        ],
        { encoding: 'utf8', env: { ...env, ...extra } },
      ).stdout,
    );
  const bound = argv({ INTAFACED_LOCAL_JOBS: '2' }).find((a) => a.startsWith('--max-old-space-size='));
  assert.ok(bound, 'TEST_BUDGET gives the workers no heap bound under INTAFACED_LOCAL_JOBS');
  // Under the 1.5 GB bar with room for the worker's code and native memory (about 0.3 GB measured).
  assert.ok(Number(bound.split('=')[1]) <= 1024, bound);
  // Node 25+'s storage flag survives beside it: one spread of execArgv must not replace the other.
  if (Number(process.versions.node.split('.')[0]) >= 25)
    assert.ok(argv({ INTAFACED_LOCAL_JOBS: '2' }).includes('--no-experimental-webstorage'));
  assert.ok(!argv({}).some((a) => a.startsWith('--max-old-space-size')), "CI and one person's machine keep V8's own heap size");
});

test("the console's next build takes the bound only when it is set, keeping a thread count already given", () => {
  assert.deepEqual(localNextBuild({}), { env: {}, experimental: {} });
  assert.deepEqual(localNextBuild({ INTAFACED_LOCAL_JOBS: '2' }), {
    env: { TURBO_TASKS_AVAILABLE_PARALLELISM: '2' },
    experimental: { turbopackFileSystemCacheForBuild: false, turbopackSourceMaps: false },
  });
  assert.equal(
    localNextBuild({ INTAFACED_LOCAL_JOBS: '2', TURBO_TASKS_AVAILABLE_PARALLELISM: '6' }).env.TURBO_TASKS_AVAILABLE_PARALLELISM,
    '6',
  );
});
