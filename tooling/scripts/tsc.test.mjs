import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compilerArgsOf, planOf, run, shouldEnsureBuilt, threadsOf } from './tsc.mjs';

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

/** A package of one file, with `skipLibCheck` and `lib` as in tsconfig.base.json: TypeScript's own files were most of the work. */
function onePackage(t, name, compilerOptions = {}, text = 'export const a: number = 1;\n') {
  const pkg = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  const options = { strict: true, skipLibCheck: true, lib: ['ES2023'], module: 'nodenext', ...compilerOptions };
  writeFileSync(join(pkg, 'tsconfig.json'), JSON.stringify({ compilerOptions: options, include: ['src'] }));
  writeFileSync(join(pkg, 'src', 'a.ts'), text);
  return pkg;
}
const EMITS = { rootDir: 'src', outDir: 'dist' };

test('a type error fails the check every time, in the file that has it and in the ones that use it', async (t) => {
  const pkg = onePackage(t, 'tsc-wrapper-');
  const write = (name, text) => writeFileSync(join(pkg, name), text);
  write('src/b.ts', "import { a } from './a.js';\nexport const b: number = a + 1;\n");
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI'));
  const check = () => wrapper(['--noEmit'], { cwd: pkg, env: localEnv });
  assert.equal((await check()).status, 0);
  write('src/a.ts', "export const a: string = 'one';\n");
  for (const round of [1, 2]) {
    const bad = await check();
    assert.notEqual(bad.status, 0, `round ${round}`);
    assert.match(bad.stdout, /src\/b\.ts\(2,14\): error TS2322/, `round ${round}`);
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

test('off CI the wrapper succeeds with tsrs and --singleThreaded in both --noEmit and emit modes', async (t) => {
  const pkg = onePackage(t, 'tsc-tsrs-single-', EMITS);
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI'));

  const [noEmit, emit] = await Promise.all(
    [['--noEmit'], ['-p', 'tsconfig.json']].map((args) => wrapper(args, { cwd: pkg, env: localEnv })),
  );
  assert.equal(noEmit.status, 0, `${noEmit.stdout}${noEmit.stderr}`);
  if (existsSync(TSRS)) {
    assert.equal(existsSync(join(pkg, 'node_modules', '.cache', 'tsc', 'tsconfig.tsrs.tsbuildinfo')), true);
  }

  assert.equal(emit.status, 0, `${emit.stdout}${emit.stderr}`);
  assert.equal(existsSync(join(pkg, 'dist', 'a.js')), true);
});

test('on CI planOf skips incremental buildinfo and shouldEnsureBuilt skips under TURBO_HASH; tsconfig.base.json keeps checkers: 1 OOM guard', async (t) => {
  const pkg = onePackage(t, 'tsc-ci-fast-');
  const wrong = onePackage(t, 'tsc-ci-fast-wrong-', {}, "export const a: number = 'bad';\n");

  const ciPlan = planOf(['--noEmit'], pkg, 'tsc', { CI: 'true' });
  assert.deepEqual(ciPlan.args, ['--noEmit']);
  assert.equal(ciPlan.buildInfo, undefined);
  assert.equal(ciPlan.project, join(pkg, 'tsconfig.json'));

  const localPlan = planOf(['--noEmit'], pkg, 'tsc', {});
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

  const ciEnv = { ...process.env, CI: 'true', TURBO_HASH: 'test-hash', GOMAXPROCS: '1' };
  const [ok, bad] = await Promise.all([pkg, wrong].map((cwd) => wrapper(['--noEmit'], { cwd, env: ciEnv })));
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.equal(existsSync(join(pkg, 'node_modules', '.cache', 'tsc')), false, 'CI --noEmit must not write .tsbuildinfo or lockfiles');

  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /error TS2322/);
});

test('standalone emit builds call ensureBuilt outside Turbo and skip it under TURBO_HASH', async (t) => {
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'TURBO_HASH'));
  const ciStandaloneEnv = { ...localEnv, CI: 'true' };
  const localTurboEnv = { ...localEnv, TURBO_HASH: 'turbo-local' };
  const ciTurboEnv = { ...localEnv, CI: 'true', TURBO_HASH: 'turbo-ci' };

  const emits = async (env) => {
    const pkg = onePackage(t, 'tsc-emit-ensure-', EMITS);
    const calls = [];
    const ensure = async (dir, tasksFor) => {
      calls.push({ own: dir === pkg, tasksFor });
    };
    return { code: await run(['-p', 'tsconfig.json'], { cwd: pkg, env, ensure }), calls };
  };
  const [local, ciStandalone, localTurbo, ciTurbo] = await Promise.all([localEnv, ciStandaloneEnv, localTurboEnv, ciTurboEnv].map(emits));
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
