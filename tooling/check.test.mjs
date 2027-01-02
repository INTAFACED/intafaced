import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PROVE_ON_MAIN_FLAG,
  PROVE_ON_MAIN_HINT,
  TYPECHECK_ARGS,
  bombadilHint,
  commandResult,
  executeTypecheck,
  isRootBuildConfig,
  neededBuilds,
  oldCodeTargets,
  packageConcurrency,
  parseCheckArgs,
  runBounded,
  scheduleOldCode,
  testsFor,
  typecheckCommands,
} from './check.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const CHECK_SOURCE = readFileSync(fileURLToPath(new URL('./check.mjs', import.meta.url)), 'utf8');

test('whoever changes how orders or money go hears of Bombadil, and nobody else', () => {
  const app = 'apps/customer/src/next';
  assert.match(bombadilHint([`${app}/live/orders/engine.ts`, 'docs/x.md']), /bombadil\.mjs --branch <branch>\)$/);
  assert.match(bombadilHint([`${app}/live/money/index.ts`]), /--mood money\)$/);
  assert.match(bombadilHint([`${app}/ui/phone/sure.tsx`]), /--phone\)$/);
  assert.equal(bombadilHint([`${app}/live/orders/engine.test.ts`, `${app}/ui/desk/desk.css`, `${app}/ui/glass/home.tsx`]), null);
});
test('an interrupted or silent failing command still gives the step a failure to report', () => {
  const killed = commandResult(null, 'SIGTERM', '');
  assert.equal(killed.code, 1);
  assert.match(killed.out, /SIGTERM/);
  for (const output of ['', '\n', '  ']) {
    const failed = commandResult(2, null, output);
    assert.equal(failed.code, 2);
    assert.match(failed.out, /code 2/);
  }
  assert.deepEqual(commandResult(1, null, 'original error'), { code: 1, out: 'original error' });
  assert.deepEqual(commandResult(0, null, ''), { code: 0, out: '' });
});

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
  assert.match(CHECK_SOURCE, /ENSURE_BUILT_DONE_ENV/);
});

test('neededBuilds skips unchanged built deps and rebuilds missing dist, touched transitive deps, and root build config', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'check-needed-builds-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const writePkg = (relDir, pkg, { built = true } = {}) => {
    const abs = join(root, relDir);
    mkdirSync(abs, { recursive: true });
    writeFileSync(join(abs, 'package.json'), JSON.stringify(pkg));
    if (built && pkg.exports?.['.']?.types) {
      mkdirSync(join(abs, 'dist'), { recursive: true });
      writeFileSync(join(abs, pkg.exports['.'].types), 'export {};\n');
    }
    return abs;
  };
  const linkDep = (fromAbs, depName, depAbs) => {
    const scopeDir = join(fromAbs, 'node_modules', '@intafaced');
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(depAbs, join(scopeDir, depName.slice('@intafaced/'.length)));
  };

  writeFileSync(
    join(root, 'turbo.json'),
    JSON.stringify({
      tasks: {
        '@intafaced/solo#test': { dependsOn: ['^build', 'build'] },
      },
    }),
  );

  const coreDir = writePkg('packages/core', {
    name: '@intafaced/core',
    exports: { '.': { types: './dist/index.d.ts' } },
  });
  const midDir = writePkg('packages/mid', {
    name: '@intafaced/mid',
    exports: { '.': { types: './dist/index.d.ts' } },
    dependencies: { '@intafaced/core': 'workspace:*' },
  });
  const soloDir = writePkg('packages/solo', {
    name: '@intafaced/solo',
    exports: { '.': { types: './dist/index.d.ts' } },
  });
  const appDir = writePkg('apps/web', {
    name: '@intafaced/web',
    dependencies: { '@intafaced/mid': 'workspace:*', '@intafaced/solo': 'workspace:*' },
  });

  linkDep(midDir, '@intafaced/core', coreDir);
  linkDep(appDir, '@intafaced/mid', midDir);
  linkDep(appDir, '@intafaced/solo', soloDir);

  // Unchanged deps whose dist/ exists are skipped completely.
  assert.deepEqual(neededBuilds({ packages: ['apps/web'], touched: ['apps/web/src/page.tsx'], root }), []);

  // Missing dist/ on a direct dep rebuilds only that missing dep.
  rmSync(join(soloDir, 'dist', 'index.d.ts'));
  assert.deepEqual(neededBuilds({ packages: ['apps/web'], touched: ['apps/web/src/page.tsx'], root }), ['@intafaced/solo']);
  writeFileSync(join(soloDir, 'dist', 'index.d.ts'), 'export {};\n');

  // Missing dist/ on a transitive dep rebuilds the transitive chain while still skipping unrelated deps.
  rmSync(join(coreDir, 'dist', 'index.d.ts'));
  assert.deepEqual(neededBuilds({ packages: ['apps/web'], touched: ['apps/web/src/page.tsx'], root }).sort(), [
    '@intafaced/core',
    '@intafaced/mid',
  ]);
  writeFileSync(join(coreDir, 'dist', 'index.d.ts'), 'export {};\n');

  // Touching a transitive dep rebuilds that dep and dependents, while skipping unrelated built deps.
  assert.deepEqual(
    neededBuilds({
      packages: ['apps/web', 'packages/core'],
      touched: ['apps/web/src/page.tsx', 'packages/core/src/math.ts'],
      root,
    }).sort(),
    ['@intafaced/core', '@intafaced/mid'],
  );

  // Touching a root build config file forces rebuilding all workspace deps.
  for (const configFile of ['tsconfig.base.json', 'pnpm-lock.yaml', 'turbo.json', 'patches/typescript@7.0.2.patch']) {
    assert.equal(isRootBuildConfig(configFile), true);
    assert.deepEqual(neededBuilds({ packages: ['apps/web'], touched: ['apps/web/src/page.tsx', configFile], root }).sort(), [
      '@intafaced/core',
      '@intafaced/mid',
      '@intafaced/solo',
    ]);
  }
  assert.equal(isRootBuildConfig('README.md'), false);

  // Packages whose turbo.json #test dependsOn includes own "build" rebuild when touched.
  assert.deepEqual(neededBuilds({ packages: ['packages/solo'], touched: ['packages/solo/src/index.ts'], root }), ['@intafaced/solo']);
});

test('typecheckCommands parses standard tsc.mjs and test-typecheck.mjs scripts directly and falls back otherwise', () => {
  const tsc = join(REPO, 'tooling', 'scripts', 'tsc.mjs');
  const testTc = join(REPO, 'tooling', 'ci', 'test-typecheck.mjs');

  assert.deepEqual(typecheckCommands('node ../../tooling/scripts/tsc.mjs --noEmit', 'apps/customer', REPO), [[tsc, '--noEmit']]);
  assert.deepEqual(typecheckCommands('node ../../tooling/scripts/tsc.mjs -p tsconfig.test.json --noEmit', 'packages/money-math', REPO), [
    [tsc, '-p', 'tsconfig.test.json', '--noEmit'],
  ]);
  assert.deepEqual(
    typecheckCommands(
      'node ../../tooling/scripts/tsc.mjs -p tsconfig.json --noEmit && node ../../tooling/ci/test-typecheck.mjs',
      'packages/db',
      REPO,
    ),
    [[tsc, '-p', 'tsconfig.json', '--noEmit'], [testTc]],
  );

  // Non-standard scripts return null so executeTypecheck falls back to TYPECHECK_ARGS.
  for (const bad of [
    '',
    undefined,
    'tsc --noEmit',
    'NODE_OPTIONS=--max-old-space-size=4096 node ../../tooling/scripts/tsc.mjs --noEmit',
    'node ../../tooling/scripts/tsc.mjs --noEmit || echo ok',
    'node ../../tooling/scripts/other.mjs --noEmit',
    'node -e "process.exit(0)"',
    'node ../../tooling/scripts/tsc.mjs --noEmit & node ../../tooling/ci/test-typecheck.mjs',
  ]) {
    assert.equal(typecheckCommands(bad, 'packages/db', REPO), null, `expected fallback for ${JSON.stringify(bad)}`);
  }

  // Every workspace package typecheck script in this repo dispatches directly.
  let checked = 0;
  for (const area of ['apps', 'packages', 'services']) {
    const areaDir = join(REPO, area);
    if (!existsSync(areaDir)) continue;
    for (const name of readdirSync(areaDir)) {
      const pkgPath = join(areaDir, name, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const script = JSON.parse(readFileSync(pkgPath, 'utf8')).scripts?.typecheck;
      if (!script) continue;
      checked += 1;
      assert.ok(typecheckCommands(script, `${area}/${name}`, REPO), `expected direct dispatch for ${area}/${name}: ${script}`);
    }
  }
  assert.ok(checked >= 30, `expected at least 30 workspace typecheck scripts, saw ${checked}`);
});

test('executeTypecheck runs direct commands with short-circuit on failure and falls back to TYPECHECK_ARGS', async () => {
  const tsc = join(REPO, 'tooling', 'scripts', 'tsc.mjs');
  const testTc = join(REPO, 'tooling', 'ci', 'test-typecheck.mjs');
  const env = { INTAFACED_ENSURE_BUILT_DONE: '1' };

  // Chained direct dispatch runs both commands when the first succeeds.
  const calls = [];
  const ok = await executeTypecheck({
    script: 'node ../../tooling/scripts/tsc.mjs -p tsconfig.json --noEmit && node ../../tooling/ci/test-typecheck.mjs',
    dir: 'packages/db',
    root: REPO,
    extraEnv: env,
    run: async (cmd, args, cwd, extraEnv) => {
      calls.push({ cmd, args, cwd, extraEnv });
      return { code: 0, out: `ran ${args[0]}\n` };
    },
  });
  assert.equal(ok.code, 0);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    cmd: process.execPath,
    args: [tsc, '-p', 'tsconfig.json', '--noEmit'],
    cwd: join(REPO, 'packages/db'),
    extraEnv: env,
  });
  assert.deepEqual(calls[1], {
    cmd: process.execPath,
    args: [testTc],
    cwd: join(REPO, 'packages/db'),
    extraEnv: env,
  });

  // Short-circuits when the first command fails.
  const failCalls = [];
  const fail = await executeTypecheck({
    script: 'node ../../tooling/scripts/tsc.mjs -p tsconfig.json --noEmit && node ../../tooling/ci/test-typecheck.mjs',
    dir: 'packages/db',
    root: REPO,
    extraEnv: env,
    run: async (cmd, args) => {
      failCalls.push({ cmd, args });
      return { code: 2, out: 'error TS2322: fail\n' };
    },
  });
  assert.equal(fail.code, 2);
  assert.equal(failCalls.length, 1);
  assert.match(fail.out, /error TS2322/);

  // Non-standard script falls back to node --run typecheck (TYPECHECK_ARGS).
  const fallbackCalls = [];
  const fb = await executeTypecheck({
    script: 'tsc --noEmit',
    dir: 'packages/db',
    root: REPO,
    extraEnv: env,
    run: async (cmd, args, cwd, extraEnv) => {
      fallbackCalls.push({ cmd, args, cwd, extraEnv });
      return { code: 0, out: '' };
    },
  });
  assert.equal(fb.code, 0);
  assert.deepEqual(fallbackCalls, [{ cmd: process.execPath, args: TYPECHECK_ARGS, cwd: join(REPO, 'packages/db'), extraEnv: env }]);
});

test('testsFor batches multiple stems per package into one git grep and falls back for single or unsafe stems', () => {
  const paths = (pkg) => [`:(glob)packages/${pkg}/**/*.test.*`, `:(glob)packages/${pkg}/**/*.spec.*`];
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[1] === '-zE' && args.at(-1) === paths('demo')[1]) {
      return [
        "packages/demo/src/alpha.test.ts\0import { a } from './alpha';",
        "packages/demo/src/sub/use.test.ts\0import { a } from '../alpha';",
        "packages/demo/src/beta.test.ts\0import { b } from './beta.js';",
        "packages/demo/src/not-a-test.ts\0import { a } from './alpha';",
      ].join('\n');
    }
    if (args[1] === '-lE' && args.at(-1) === paths('other')[1]) {
      return 'packages/other/src/solo.test.ts\n';
    }
    throw Object.assign(new Error('no matches'), { status: 1, stdout: '' });
  };

  const result = testsFor(
    ['packages/demo/src/changed.test.ts', 'packages/demo/src/alpha.ts', 'packages/demo/src/beta.ts', 'packages/other/src/solo.ts'],
    git,
  );
  assert.equal(calls.length, 2, 'expected 1 batched grep for packages/demo + 1 single grep for packages/other');
  assert.equal(calls[0][1], '-zE');
  assert.deepEqual(calls[0].slice(calls[0].indexOf('--') + 1), paths('demo'));
  assert.equal(calls[1][1], '-lE');
  assert.deepEqual(calls[1].slice(calls[1].indexOf('--') + 1), paths('other'));
  assert.ok(calls.every((args) => args.includes('--threads=1')));
  assert.deepEqual(result, {
    chosen: [
      'packages/demo/src/changed.test.ts',
      'packages/demo/src/alpha.test.ts',
      'packages/demo/src/sub/use.test.ts',
      'packages/demo/src/beta.test.ts',
      'packages/other/src/solo.test.ts',
    ],
    left: 0,
  });

  // Regex-unsafe stem falls back to per-stem -lE queries.
  const fallbackCalls = [];
  const fallback = testsFor(['packages/demo/src/[id].ts', 'packages/demo/src/alpha.ts'], (args) => {
    fallbackCalls.push(args);
    return 'packages/demo/src/alpha.test.ts\n';
  });
  assert.equal(fallbackCalls.length, 2);
  assert.ok(fallbackCalls.every((c) => c[1] === '-lE'));
  assert.deepEqual(fallback.chosen, ['packages/demo/src/alpha.test.ts']);
});

test('testsFor finds root and nested imports with real Git in both search modes', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'check-imports-'));
  const git = (args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
  try {
    git(['init', '-q']);
    mkdirSync(join(cwd, 'packages/demo/src/deep'), { recursive: true });
    const tests = ['packages/demo/amount.test.mts', 'packages/demo/src/deep/receipt.spec.tsx'];
    for (const path of [...tests, 'packages/demo/src/index.ts', 'packages/demo/src/help.test.md'])
      writeFileSync(join(cwd, path), "import { amount } from './amount.js';\n");
    git(['add', 'packages']);
    const source = 'packages/demo/amount.ts';
    for (const changed of [[source], [source, 'packages/demo/receipt.ts']]) {
      assert.deepEqual(testsFor(changed, git), { chosen: tests, left: 0 });
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
