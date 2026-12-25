import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PROVE_ON_MAIN_FLAG,
  PROVE_ON_MAIN_HINT,
  TYPECHECK_ARGS,
  oldCodeTargets,
  packageConcurrency,
  parseCheckArgs,
  runBounded,
  scheduleOldCode,
} from './check.mjs';

const CHECK_SOURCE = readFileSync(fileURLToPath(new URL('./check.mjs', import.meta.url)), 'utf8');

test('parseCheckArgs keeps --prove-on-main opt-in by default', () => {
  assert.deepEqual(parseCheckArgs([]), { proveOnMain: false });
  assert.deepEqual(parseCheckArgs(['--other']), { proveOnMain: false });
  assert.deepEqual(parseCheckArgs([PROVE_ON_MAIN_FLAG]), { proveOnMain: true });
  assert.deepEqual(parseCheckArgs(['--', '--prove-on-main']), { proveOnMain: true });
  assert.equal(PROVE_ON_MAIN_HINT, '(pass --prove-on-main to also run changed tests against main)');
});

test('packageConcurrency defaults to 2 and respects INTAFACED_LOCAL_JOBS', () => {
  assert.equal(packageConcurrency({}), 2);
  assert.equal(packageConcurrency({ INTAFACED_LOCAL_JOBS: '' }), 2);
  assert.equal(packageConcurrency({ INTAFACED_LOCAL_JOBS: '1' }), 1);
  assert.equal(packageConcurrency({ INTAFACED_LOCAL_JOBS: '4' }), 4);
  assert.throws(() => packageConcurrency({ INTAFACED_LOCAL_JOBS: '0' }), /INTAFACED_LOCAL_JOBS/);
});

test('oldCodeTargets picks changed tests only when a source file in the same package also changed', () => {
  assert.deepEqual(
    oldCodeTargets(
      'packages/db',
      ['packages/db/src/a.test.ts', 'packages/db/src/nearby.test.ts'],
      ['packages/db/src/a.ts', 'packages/db/src/a.test.ts'],
    ),
    ['packages/db/src/a.test.ts'],
  );
  assert.deepEqual(
    oldCodeTargets('packages/db', ['packages/db/src/a.test.ts'], ['packages/db/src/a.test.ts', 'services/svc-ws/src/b.ts']),
    [],
  );
  assert.deepEqual(oldCodeTargets('packages/db', ['packages/db/src/nearby.test.ts'], ['packages/db/src/a.ts']), []);
  assert.deepEqual(
    oldCodeTargets('packages/db', ['packages/db/src/a.test.ts'], ['packages/db/README.md', 'packages/db/src/a.test.ts']),
    [],
  );
  assert.deepEqual(oldCodeTargets('tooling', ['tooling/check.test.mjs'], ['tooling/check.mjs', 'tooling/check.test.mjs']), [
    'tooling/check.test.mjs',
  ]);
});

test('scheduleOldCode skips without running unless --prove-on-main is passed', async () => {
  const touched = ['apps/customer/src/app.ts', 'apps/customer/src/app.test.ts'];
  let skipped = 0;
  const ran = [];

  const optOut = scheduleOldCode({
    dir: 'apps/customer',
    tests: ['apps/customer/src/app.test.ts'],
    touched,
    proveOnMain: false,
    onSkip: () => {
      skipped += 1;
    },
    onRun: (changed) => ran.push(changed),
  });
  assert.equal(optOut, null);
  assert.equal(skipped, 1);
  assert.deepEqual(ran, []);

  const unrelated = scheduleOldCode({
    dir: 'apps/customer',
    tests: ['apps/customer/src/app.test.ts'],
    touched: ['apps/customer/src/app.test.ts'],
    proveOnMain: false,
    onSkip: () => {
      skipped += 1;
    },
    onRun: (changed) => ran.push(changed),
  });
  assert.equal(unrelated, null);
  assert.equal(skipped, 1);

  const optIn = scheduleOldCode({
    dir: 'apps/customer',
    tests: ['apps/customer/src/app.test.ts'],
    touched,
    proveOnMain: true,
    onSkip: () => {
      skipped += 1;
    },
    onRun: async (changed) => {
      ran.push(changed);
    },
  });
  assert.equal(typeof optIn, 'function');
  assert.equal(skipped, 1);
  await optIn();
  assert.deepEqual(ran, [['apps/customer/src/app.test.ts']]);
});

test('runBounded caps concurrent tasks and preserves result order', async () => {
  assert.deepEqual(await runBounded([], 2), []);

  const gates = Array.from({ length: 5 }, () => {
    let release;
    const ready = new Promise((resolve) => {
      release = resolve;
    });
    return { ready, release };
  });

  let active = 0;
  let maxActive = 0;
  const started = [];
  const tasks = gates.map((gate, index) => async () => {
    started.push(index);
    active += 1;
    maxActive = Math.max(maxActive, active);
    await gate.ready;
    active -= 1;
    return index * 10;
  });

  const pending = runBounded(tasks, 2);
  await Promise.resolve();
  assert.equal(active, 2);
  assert.deepEqual(started, [0, 1]);

  gates[0].release();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(maxActive, 2);
  assert.deepEqual(started, [0, 1, 2]);

  for (const gate of gates.slice(1)) gate.release();
  const results = await pending;
  assert.equal(maxActive, 2);
  assert.deepEqual(results, [0, 10, 20, 30, 40]);
});

test('runBounded with limit 1 runs strictly sequentially', async () => {
  const trace = [];
  const tasks = [0, 1, 2].map((i) => async () => {
    trace.push(`start-${i}`);
    await Promise.resolve();
    trace.push(`end-${i}`);
    return i;
  });
  const results = await runBounded(tasks, 1);
  assert.deepEqual(results, [0, 1, 2]);
  assert.deepEqual(trace, ['start-0', 'end-0', 'start-1', 'end-1', 'start-2', 'end-2']);
});

test('TYPECHECK_ARGS executes package typecheck via node --run with workspace node_modules/.bin on PATH', (t) => {
  assert.deepEqual(TYPECHECK_ARGS, ['--run', 'typecheck']);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'check-node-run-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const rootBin = join(root, 'node_modules', '.bin');
  const pkgDir = join(root, 'packages', 'sample');
  const pkgBin = join(pkgDir, 'node_modules', '.bin');
  mkdirSync(rootBin, { recursive: true });
  mkdirSync(pkgBin, { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: '@intafaced/sample',
      scripts: {
        typecheck: `node -e "process.stdout.write(process.env.PATH)" && node -e "process.stdout.write('\\nchained')"`,
      },
    }),
  );

  const ok = spawnSync(process.execPath, TYPECHECK_ARGS, { cwd: pkgDir, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  const [pathLine, chained] = ok.stdout.trim().split('\n');
  const pathEntries = pathLine.split(delimiter);
  assert.equal(pathEntries[0], pkgBin);
  assert.equal(pathEntries[1], rootBin);
  assert.equal(chained, 'chained');

  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({
      name: '@intafaced/sample',
      scripts: {
        typecheck: `node -e "console.error('error TS2322: sample failure'); process.exit(2)"`,
      },
    }),
  );
  const fail = spawnSync(process.execPath, TYPECHECK_ARGS, { cwd: pkgDir, encoding: 'utf8' });
  assert.notEqual(fail.status, 0);
  assert.match(fail.stderr, /error TS2322: sample failure/);
});

test('check.mjs preserves lint-ratchet and cargo clippy --all-targets while avoiding pnpm typecheck startup', () => {
  assert.match(CHECK_SOURCE, /tooling\/ci\/lint-ratchet\.mjs/);
  assert.match(CHECK_SOURCE, /'clippy',\s*\.\.\.crates,\s*'--all-targets'/);
  assert.doesNotMatch(CHECK_SOURCE, /run\(\s*'pnpm',\s*\['run',\s*'--silent',\s*'typecheck'\]/);
});
