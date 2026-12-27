import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compilerArgsOf, compilerEnvOf, planOf, run, shouldEnsureBuilt, threadsOf } from './tsc.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = fileURLToPath(new URL('./tsc.mjs', import.meta.url));
const TSRS = join(REPO, 'node_modules', 'tsrs', 'bin', 'tsrs');

/** Runs the wrapper as a program beside this file, so that checks that don't need each other go side by side. */
function wrapper(args, { cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (text) => (out[name] += text));
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, ...out }));
  });
}

const PACKAGES = mkdtempSync(join(tmpdir(), 'tsc-wrapper-'));
after(() => rmSync(PACKAGES, { recursive: true, force: true }));

/** A package of one file. It uses `number` and `string` alone, so it loads the smallest library: TypeScript's own files were most of the work. */
function onePackage(name, compilerOptions = {}, text = 'export const a: number = 1;\n') {
  const pkg = join(PACKAGES, name);
  mkdirSync(join(pkg, 'src'), { recursive: true });
  const options = { strict: true, skipLibCheck: true, lib: ['ES5'], module: 'nodenext', ...compilerOptions };
  writeFileSync(join(pkg, 'tsconfig.json'), JSON.stringify({ compilerOptions: options, include: ['src'] }));
  writeFileSync(join(pkg, 'src', 'a.ts'), text);
  return pkg;
}
const EMITS = { rootDir: 'src', outDir: 'dist' };
const envWithout = (...names) => Object.fromEntries(Object.entries(process.env).filter(([k]) => !names.includes(k)));

// The compiler runs below don't need each other, and each has a package of its own. So all start now, and each test awaits its own.

/** One check that passes, then a type error in a file that another one uses, checked twice. */
const broken = (async () => {
  const pkg = onePackage('broken');
  const write = (name, text) => writeFileSync(join(pkg, name), text);
  write('src/b.ts', "import { a } from './a.js';\nexport const b: number = a + 1;\n");
  const check = () => wrapper(['--noEmit'], { cwd: pkg, env: envWithout('CI') });
  const before = await check();
  write('src/a.ts', "export const a: string = 'one';\n");
  return { before, rounds: [await check(), await check()] };
})();

const single = onePackage('single', EMITS);
const singleRuns = Promise.all(
  [['--noEmit'], ['-p', 'tsconfig.json']].map((args) => wrapper(args, { cwd: single, env: envWithout('CI') })),
);

const onCi = onePackage('on-ci');
const onCiRuns = Promise.all(
  [onCi, onePackage('on-ci-wrong', {}, "export const a: number = 'bad';\n")].map((cwd) =>
    wrapper(['--noEmit'], { cwd, env: { ...process.env, CI: 'true', TURBO_HASH: 'test-hash', GOMAXPROCS: '1' } }),
  ),
);

/** An emit build in this process, with what it asked `ensureBuilt` for. */
const emitWith = async (name, env) => {
  const pkg = onePackage(name, EMITS);
  const calls = [];
  const ensure = async (dir, tasksFor) => {
    calls.push({ own: dir === pkg, tasksFor });
  };
  return { code: await run(['-p', 'tsconfig.json'], { cwd: pkg, env: { ...envWithout('CI', 'TURBO_HASH'), ...env }, ensure }), calls };
};
const emitRuns = Promise.all([
  emitWith('emit-local', {}),
  emitWith('emit-ci', { CI: 'true' }),
  emitWith('emit-local-turbo', { TURBO_HASH: 'turbo-local' }),
  emitWith('emit-ci-turbo', { CI: 'true', TURBO_HASH: 'turbo-ci' }),
]);

/** A type error, built while its package's typecheck runs apart (on CI), the same without, and what only the writing-out can find wrong. */
const APART = { CI: 'true', TURBO_HASH: 'turbo-ci', TYPES_CHECKED_APART: '1' };
const WRONG = "export const a: number = 'bad';\n";
const UNNAMED = "class Hidden {\n  private x = 1;\n}\nexport const a = class extends Hidden {\n  private y = 1;\n};\n";
const apartRuns = Promise.all(
  [
    ['apart', EMITS, WRONG, ['-p', 'tsconfig.json'], APART],
    ['apart-check', EMITS, WRONG, ['-p', 'tsconfig.json', '--noEmit'], APART],
    ['not-apart', EMITS, WRONG, ['-p', 'tsconfig.json'], { ...APART, TYPES_CHECKED_APART: '' }],
    ['off-ci', EMITS, WRONG, ['-p', 'tsconfig.json'], { TURBO_HASH: 'local', TYPES_CHECKED_APART: '1' }],
    ['unwritable', { ...EMITS, declaration: true }, UNNAMED, ['-p', 'tsconfig.json'], APART],
  ].map(([name, options, text, args, env]) =>
    wrapper(args, { cwd: onePackage(name, options, text), env: { ...envWithout('CI', 'TURBO_HASH', 'TYPES_CHECKED_APART'), ...env } }),
  ),
);

test('a build leaves the type check to the typecheck task only on CI and only when told so; what it cannot write out still fails it', async () => {
  const [apart, check, notApart, offCi, unwritable] = await apartRuns;
  assert.equal(apart.status, 0, apart.stdout);
  assert.equal(readFileSync(join(PACKAGES, 'apart', 'dist', 'a.js'), 'utf8').includes("a = 'bad'"), true);
  for (const [name, bad] of Object.entries({ check, notApart, offCi })) {
    assert.notEqual(bad.status, 0, name);
    assert.match(bad.stdout, /src\/a\.ts\(1,14\): error TS2322/, name);
  }
  assert.notEqual(unwritable.status, 0);
  assert.match(unwritable.stdout, /error TS4\d+/);
});

test('the compiler tidies its memory less often on CI, and never against what the caller asks', () => {
  assert.deepEqual(compilerEnvOf({}), {});
  assert.deepEqual(compilerEnvOf({ CI: 'true', GOGC: '50' }), { CI: 'true', GOGC: '50', GOMEMLIMIT: '3GiB' });
});

test('a type error fails the check every time, in the file that has it and in the ones that use it', async () => {
  const { before, rounds } = await broken;
  assert.equal(before.status, 0);
  for (const [i, bad] of rounds.entries()) {
    assert.notEqual(bad.status, 0, `round ${i + 1}`);
    assert.match(bad.stdout, /src\/b\.ts\(2,14\): error TS2322/, `round ${i + 1}`);
  }
});

test('off CI both tsrs and tsc run single-threaded in check and emit modes; CI and caller flags stay untouched', () => {
  for (const checker of ['tsrs', 'tsc']) {
    const checkArgs = compilerArgsOf(['--noEmit'], { checker, env: {} });
    assert.deepEqual(checkArgs.slice(1), ['--noEmit', '--singleThreaded'], `${checker} --noEmit off CI`);
    const emitArgs = compilerArgsOf(['-p', 'tsconfig.build.json'], { checker, env: {} });
    assert.deepEqual(emitArgs.slice(1), ['-p', 'tsconfig.build.json', '--singleThreaded'], `${checker} emit off CI`);
    const ciArgs = compilerArgsOf(['--noEmit'], { checker, env: { CI: 'true' } });
    assert.deepEqual(ciArgs.slice(1), ['--noEmit'], `${checker} on CI`);
    assert.deepEqual(compilerArgsOf(['--checkers=4', '--noEmit'], { checker, env: {} }).slice(1), ['--checkers=4', '--noEmit']);
    assert.deepEqual(compilerArgsOf(['-b', '--builders', '2'], { checker, env: {} }).slice(1), ['-b', '--builders', '2']);
    assert.deepEqual(compilerArgsOf(['--noEmit', '--singleThreaded'], { checker, env: {} }).slice(1), ['--noEmit', '--singleThreaded']);
  }
  assert.match(compilerArgsOf(['--noEmit'], { checker: 'tsrs', env: {} })[0], /tsrs[/\\]bin[/\\]tsrs$/);
  assert.match(compilerArgsOf(['--noEmit'], { checker: 'tsc', env: {} })[0], /typescript[/\\]lib[/\\]tsc\.js$/);
  assert.deepEqual(threadsOf(['--noEmit'], {}), ['--noEmit', '--singleThreaded']);
  assert.deepEqual(threadsOf(['--noEmit'], { CI: 'true' }), ['--noEmit']);
});

test('off CI the wrapper succeeds with tsrs and --singleThreaded in both --noEmit and emit modes', async () => {
  const [noEmit, emit] = await singleRuns;
  assert.equal(noEmit.status, 0, `${noEmit.stdout}${noEmit.stderr}`);
  if (existsSync(TSRS)) {
    assert.equal(existsSync(join(single, 'node_modules', '.cache', 'tsc', 'tsconfig.tsrs.tsbuildinfo')), true);
  }

  assert.equal(emit.status, 0, `${emit.stdout}${emit.stderr}`);
  assert.equal(existsSync(join(single, 'dist', 'a.js')), true);
});

test('on CI planOf skips incremental buildinfo and shouldEnsureBuilt skips under TURBO_HASH; tsconfig.base.json keeps checkers: 1 OOM guard', async () => {
  const ciPlan = planOf(['--noEmit'], onCi, 'tsc', { CI: 'true' });
  assert.deepEqual(ciPlan.args, ['--noEmit']);
  assert.equal(ciPlan.buildInfo, undefined);
  assert.equal(ciPlan.project, join(onCi, 'tsconfig.json'));

  const localPlan = planOf(['--noEmit'], onCi, 'tsc', {});
  assert.ok(localPlan.args.includes('--incremental'));
  assert.ok(localPlan.buildInfo?.endsWith('tsconfig.tsbuildinfo'));

  assert.equal(shouldEnsureBuilt({}), true);
  assert.equal(shouldEnsureBuilt({ CI: 'true' }), true);
  assert.equal(shouldEnsureBuilt({ CI: 'true', TURBO_HASH: 'abc123' }), false);
  assert.equal(shouldEnsureBuilt({ TURBO_HASH: 'abc123' }), false);

  const baseTsconfig = JSON.parse(readFileSync(join(REPO, 'tsconfig.base.json'), 'utf8'));
  assert.equal(
    baseTsconfig.compilerOptions.checkers,
    1,
    'tsconfig.base.json must keep checkers: 1 (#9366 OOM guard for bare tsc calls that bypass tsc.mjs)',
  );

  const [ok, bad] = await onCiRuns;
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.equal(existsSync(join(onCi, 'node_modules', '.cache', 'tsc')), false, 'CI --noEmit must not write .tsbuildinfo or lockfiles');

  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /error TS2322/);
});

test('standalone emit builds call ensureBuilt outside Turbo and skip it under TURBO_HASH', async () => {
  const [local, ciStandalone, localTurbo, ciTurbo] = await emitRuns;
  const built = [{ own: true, tasksFor: ['build'] }];

  assert.equal(local.code, 0);
  assert.deepEqual(local.calls, built, 'local standalone emit build calls ensureBuilt with build tasks');
  assert.equal(ciStandalone.code, 0);
  assert.deepEqual(ciStandalone.calls, built, 'CI standalone emit build outside Turbo calls ensureBuilt with build tasks');
  assert.equal(localTurbo.code, 0);
  assert.deepEqual(localTurbo.calls, [], 'local emit build under TURBO_HASH skips ensureBuilt');
  assert.equal(ciTurbo.code, 0);
  assert.deepEqual(ciTurbo.calls, [], 'CI emit build under TURBO_HASH skips ensureBuilt');
});
