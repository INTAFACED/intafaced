import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { compilerArgsOf, planOf, run, shouldEnsureBuilt, threadsOf } from './tsc.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TSRS = join(REPO, 'node_modules', 'tsrs', 'bin', 'tsrs');

test('a type error fails the check every time, in the file that has it and in the ones that use it', (t) => {
  const pkg = mkdtempSync(join(tmpdir(), 'tsc-wrapper-'));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  const write = (name, text) => writeFileSync(join(pkg, name), text);
  write('tsconfig.json', JSON.stringify({ compilerOptions: { strict: true, module: 'nodenext' }, include: ['src'] }));
  write('src/a.ts', 'export const a: number = 1;\n');
  write('src/b.ts', "import { a } from './a.js';\nexport const b: number = a + 1;\n");
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI'));
  const check = () =>
    spawnSync(process.execPath, [fileURLToPath(new URL('./tsc.mjs', import.meta.url)), '--noEmit'], {
      cwd: pkg,
      env: localEnv,
      encoding: 'utf8',
    });
  assert.equal(check().status, 0);
  write('src/a.ts', "export const a: string = 'one';\n");
  for (const round of [1, 2]) {
    const bad = check();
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

test('off CI the wrapper succeeds with tsrs and --singleThreaded in both --noEmit and emit modes', (t) => {
  const pkg = mkdtempSync(join(tmpdir(), 'tsc-tsrs-single-'));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  writeFileSync(
    join(pkg, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, module: 'nodenext', rootDir: 'src', outDir: 'dist' }, include: ['src'] }),
  );
  writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a: number = 1;\n');
  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI'));
  const script = fileURLToPath(new URL('./tsc.mjs', import.meta.url));

  const noEmit = spawnSync(process.execPath, [script, '--noEmit'], { cwd: pkg, env: localEnv, encoding: 'utf8' });
  assert.equal(noEmit.status, 0, `${noEmit.stdout}${noEmit.stderr}`);
  if (existsSync(TSRS)) {
    assert.equal(existsSync(join(pkg, 'node_modules', '.cache', 'tsc', 'tsconfig.tsrs.tsbuildinfo')), true);
  }

  const emit = spawnSync(process.execPath, [script, '-p', 'tsconfig.json'], { cwd: pkg, env: localEnv, encoding: 'utf8' });
  assert.equal(emit.status, 0, `${emit.stdout}${emit.stderr}`);
  assert.equal(existsSync(join(pkg, 'dist', 'a.js')), true);
});

test('on CI planOf skips incremental buildinfo and shouldEnsureBuilt skips under TURBO_HASH; tsconfig.base.json keeps checkers: 1 OOM guard', (t) => {
  const pkg = mkdtempSync(join(tmpdir(), 'tsc-ci-fast-'));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  writeFileSync(join(pkg, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, module: 'nodenext' }, include: ['src'] }));
  writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a: number = 1;\n');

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

  const script = fileURLToPath(new URL('./tsc.mjs', import.meta.url));
  const ciEnv = { ...process.env, CI: 'true', TURBO_HASH: 'test-hash', GOMAXPROCS: '1' };
  const ok = spawnSync(process.execPath, [script, '--noEmit'], { cwd: pkg, env: ciEnv, encoding: 'utf8' });
  assert.equal(ok.status, 0, `${ok.stdout}${ok.stderr}`);
  assert.equal(existsSync(join(pkg, 'node_modules', '.cache', 'tsc')), false, 'CI --noEmit must not write .tsbuildinfo or lockfiles');

  writeFileSync(join(pkg, 'src', 'a.ts'), "export const a: number = 'bad';\n");
  const bad = spawnSync(process.execPath, [script, '--noEmit'], { cwd: pkg, env: ciEnv, encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stdout + bad.stderr, /error TS2322/);
});

test('standalone emit builds call ensureBuilt outside Turbo and skip it under TURBO_HASH', async (t) => {
  const pkg = mkdtempSync(join(tmpdir(), 'tsc-emit-ensure-'));
  t.after(() => rmSync(pkg, { recursive: true, force: true }));
  mkdirSync(join(pkg, 'src'));
  writeFileSync(
    join(pkg, 'tsconfig.json'),
    JSON.stringify({ compilerOptions: { strict: true, module: 'nodenext', rootDir: 'src', outDir: 'dist' }, include: ['src'] }),
  );
  writeFileSync(join(pkg, 'src', 'a.ts'), 'export const a: number = 1;\n');

  const localEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'CI' && k !== 'TURBO_HASH'));
  const ciStandaloneEnv = { ...localEnv, CI: 'true' };
  const localTurboEnv = { ...localEnv, TURBO_HASH: 'turbo-local' };
  const ciTurboEnv = { ...localEnv, CI: 'true', TURBO_HASH: 'turbo-ci' };

  const calls = [];
  const ensure = async (dir, tasksFor) => {
    calls.push({ dir, tasksFor });
  };

  assert.equal(await run(['-p', 'tsconfig.json'], { cwd: pkg, env: localEnv, ensure }), 0);
  assert.deepEqual(calls, [{ dir: pkg, tasksFor: ['build'] }], 'local standalone emit build calls ensureBuilt with build tasks');

  calls.length = 0;
  assert.equal(await run(['-p', 'tsconfig.json'], { cwd: pkg, env: ciStandaloneEnv, ensure }), 0);
  assert.deepEqual(calls, [{ dir: pkg, tasksFor: ['build'] }], 'CI standalone emit build outside Turbo calls ensureBuilt with build tasks');

  calls.length = 0;
  assert.equal(await run(['-p', 'tsconfig.json'], { cwd: pkg, env: localTurboEnv, ensure }), 0);
  assert.deepEqual(calls, [], 'local emit build under TURBO_HASH skips ensureBuilt');

  calls.length = 0;
  assert.equal(await run(['-p', 'tsconfig.json'], { cwd: pkg, env: ciTurboEnv, ensure }), 0);
  assert.deepEqual(calls, [], 'CI emit build under TURBO_HASH skips ensureBuilt');
});
