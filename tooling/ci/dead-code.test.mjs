// dead-code.mjs: no change adds a file or an export that nothing uses (project-state#2848).
// Run: node --test tooling/ci/dead-code.test.mjs (also by the tooling-tests gate).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { KEEPERS, compare, explain, findingsOf, keptOutside, moduleName, readBy, refersTo, workspaceOf } from './dead-code.mjs';

const ROOT = resolve(fileURLToPath(import.meta.url), '../../..');
const GATE = join(ROOT, 'tooling/ci/dead-code.mjs');

test('a finding the baseline lacks fails; a baseline row knip no longer finds is only printed', () => {
  const report = {
    issues: [
      { file: 'a.mjs', files: [{ name: 'a.mjs' }], exports: [] },
      { file: 'b.mjs', files: [], exports: [{ name: 'B' }, { name: 'C' }] },
    ],
  };
  const found = findingsOf(report);
  assert.deepEqual(found, ['a.mjs', 'b.mjs#B', 'b.mjs#C']);
  assert.deepEqual(compare(found, ['a.mjs', 'b.mjs#B', 'gone.mjs#D']), { added: ['b.mjs#C'], gone: ['gone.mjs#D'] });
  assert.match(explain('b.mjs#C'), /^b\.mjs: export C is imported by no other file/);
  assert.match(explain('a.mjs'), /^a\.mjs: no entry reaches this file/);
});

/** A tiny repo with knip installed from this checkout: an entry, a used module, and the KEEPERS the gate checks first. */
function fixture({ extraExport = false, extraFile = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dead-code-'));
  const put = (path, text) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put('package.json', JSON.stringify({ name: 'fixture', private: true, type: 'module' }));
  put('knip.jsonc', JSON.stringify({ entry: ['src/main.mjs'], project: ['src/**/*.mjs'] }));
  put('src/main.mjs', "import { used } from './lib.mjs';\nused();\n");
  put('src/lib.mjs', `export function used() { return 1; }\n${extraExport ? 'export const LEFT_OVER = 2;\n' : ''}`);
  if (extraFile) put('src/orphan.mjs', 'export const nobody = 1;\n');
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  spawnSync('ln', ['-s', join(ROOT, 'node_modules/knip'), join(dir, 'node_modules/knip')]);
  for (const k of KEEPERS) put(k, '');
  put('tooling/ci/dead-code-baseline.json', '[]\n');
  return dir;
}

const run = (dir) => spawnSync(process.execPath, [GATE], { cwd: dir, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: '' } });

test('the faults it was written for, planted: a new unused export and a new unused file each fail by name', () => {
  const clean = fixture();
  const dirty = fixture({ extraExport: true, extraFile: true });
  try {
    const ok = run(clean);
    assert.equal(ok.status, 0, ok.stderr);
    const bad = run(dirty);
    assert.equal(bad.status, 1, bad.stdout);
    assert.match(bad.stderr, /src\/lib\.mjs: export LEFT_OVER is imported by no other file/);
    assert.match(bad.stderr, /src\/orphan\.mjs: no entry reaches this file/);
  } finally {
    rmSync(clean, { recursive: true, force: true });
    rmSync(dirty, { recursive: true, force: true });
  }
});

test('a deleted keeper fails before knip runs', () => {
  const dir = fixture();
  try {
    rmSync(join(dir, 'services/svc-notify/src/channels/refusal-code-honesty.ts'));
    const r = run(dir);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /DEAD CODE - 1 protected module\(s\) were deleted/);
    assert.match(r.stderr, /channels\/refusal-code-honesty\.ts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A git repo of three workspaces whose base commit is clean; `change` edits it in a second commit. Returns dir and base. */
function workspaces(change) {
  const dir = mkdtempSync(join(tmpdir(), 'dead-code-ws-'));
  const put = (path, text) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const git = (...a) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: dir, encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  put('package.json', JSON.stringify({ name: 'fixture', private: true, type: 'module', workspaces: ['packages/*'] }));
  put(
    'knip.jsonc',
    JSON.stringify({
      workspaces: { '.': { entry: [], project: [] }, 'packages/*': { entry: ['src/main.mjs'], project: ['src/**/*.mjs'] } },
    }),
  );
  for (const w of ['a', 'b', 'c']) put(`packages/${w}/package.json`, JSON.stringify({ name: `@f/${w}`, private: true, type: 'module' }));
  put('packages/a/src/main.mjs', "import { own } from './lib.mjs';\nown();\n");
  // KEPT_BY_B's one importer is packages/b, by a relative path: no package link, so knip's --workspace a never reads b.
  put('packages/a/src/lib.mjs', 'export function own() { return 1; }\nexport const KEPT_BY_B = 2;\n');
  put('packages/b/src/main.mjs', "import { KEPT_BY_B } from '../../a/src/lib.mjs';\nconsole.log(KEPT_BY_B);\n");
  put('packages/c/src/main.mjs', 'console.log(3);\n');
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  spawnSync('ln', ['-s', join(ROOT, 'node_modules/knip'), join(dir, 'node_modules/knip')]);
  for (const k of KEEPERS) put(k, '');
  put('tooling/ci/dead-code-baseline.json', '[]\n');
  put('.gitignore', 'node_modules\n');
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  change(put);
  git('add', '-A');
  git('commit', '-qm', 'change');
  return { dir, base };
}

const changedRun = ({ dir, base }) =>
  spawnSync(process.execPath, [GATE, '--changed', '--base', base], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GITHUB_ACTIONS: '' },
  });

test('--changed reads the changed workspaces: a planted new export there fails by name; one kept by another workspace does not', () => {
  const bad = workspaces((put) =>
    put('packages/a/src/lib.mjs', 'export function own() { return 1; }\nexport const KEPT_BY_B = 2;\nexport const LEFT_OVER = 3;\n'),
  );
  const fine = workspaces((put) => put('packages/a/src/main.mjs', "import { own } from './lib.mjs';\nown();\nown();\n"));
  try {
    const r = changedRun(bad);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /reading the changed workspaces: packages\/a\n/);
    assert.match(r.stderr, /packages\/a\/src\/lib\.mjs: export LEFT_OVER is imported by no other file/);
    // KEPT_BY_B reads as dead on packages/a alone; packages/b, which knip did not read, imports it by path: left to CI.
    assert.match(r.stdout, /packages\/a\/src\/lib\.mjs#KEPT_BY_B left to CI: packages\/b\/src\/main\.mjs/);
    assert.doesNotMatch(r.stderr, /KEPT_BY_B/);
    const ok = changedRun(fine);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.match(ok.stdout, /no new finding in the changed workspaces/);
  } finally {
    rmSync(bad.dir, { recursive: true, force: true });
    rmSync(fine.dir, { recursive: true, force: true });
  }
});

test('--changed reads every workspace the change touches, and the whole repo when knip.jsonc changes', () => {
  const plant = (put) => put('packages/c/src/orphan.mjs', 'export const nobody = 1;\n');
  const other = workspaces((put) => {
    plant(put);
    put('packages/a/src/main.mjs', "import { own } from './lib.mjs';\nown();\nown();\n");
  });
  try {
    // The push touches packages/a and adds packages/c's orphan: c changed too, so it is read and refused.
    const r = changedRun(other);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /reading the changed workspaces: packages\/a, packages\/c\n/);
    assert.match(r.stderr, /packages\/c\/src\/orphan\.mjs: no entry reaches this file/);
  } finally {
    rmSync(other.dir, { recursive: true, force: true });
  }
  const config = workspaces((put) => {
    plant(put);
    put(
      'knip.jsonc',
      JSON.stringify({
        workspaces: { '.': { entry: [], project: [] }, 'packages/*': { entry: ['src/main.mjs'], project: ['src/**/*.mjs', '!src/x.mjs'] } },
      }),
    );
  });
  try {
    const r = changedRun(config);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stdout, /the change touches knip\.jsonc: the whole repo is read/);
    assert.match(r.stderr, /packages\/c\/src\/orphan\.mjs: no entry reaches this file/);
  } finally {
    rmSync(config.dir, { recursive: true, force: true });
  }
});

test('the names it reads: a workspace by its folder, a module by its file, and who may keep a finding by a path to its file', () => {
  const dirs = new Set(['services/svc-a', 'services/svc-b', 'apps/admin', 'apps/customer']);
  assert.equal(workspaceOf('services/svc-a/src/x.ts', dirs), 'services/svc-a');
  assert.equal(workspaceOf('tooling/beta/beta-host.mjs', dirs), '.');
  assert.equal(moduleName('services/svc-a/src/auth/key-ring.ts'), 'key-ring');
  assert.equal(moduleName('services/svc-a/src/boot.testkit.ts'), 'boot.testkit');
  assert.equal(moduleName('services/svc-a/src/auth/index.ts'), 'auth');
  assert.ok(refersTo('apps/c/src/x.ts', "from '../../../services/svc-a/src/auth/index.js'", 'services/svc-a/src/auth/index.ts'));
  assert.ok(refersTo('apps/c/package.json', '"t": "node ../../tooling/x.mjs && tsc"', 'tooling/x.mjs'));
  const files = {
    'apps/admin/src/a.test.ts': "import { ROTATE } from '../../../services/svc-a/src/auth/key-ring';",
    // A dynamic import of the module's URL names no export, yet makes every export used.
    'apps/customer/src/b.test.ts': "await import(new URL('../../../services/svc-a/src/auth/key-ring.ts', import.meta.url).href);",
    // Another workspace's own module of the same name, with an export of the same name: no importer of svc-a's.
    'services/svc-b/src/c.test.ts': "import { ROTATE, OTHER } from './auth/key-ring.js';",
    'apps/customer/package.json': '{ "scripts": { "test": "node ../../tooling/run.mjs" } }',
  };
  const deps = { grep: (w) => Object.keys(files).filter((f) => files[f].includes(w)), readFile: (f) => files[f], dirs };
  const kept = (finding, read) => keptOutside([finding], new Set(['.', ...read]), deps).get(finding);
  // A static import keeps only the export it names; a whole-module load keeps them all; a script starts its file.
  assert.equal(kept('services/svc-a/src/auth/key-ring.ts#ROTATE', ['services/svc-a']), 'apps/admin/src/a.test.ts');
  assert.equal(kept('services/svc-a/src/auth/key-ring.ts#OTHER', ['services/svc-a', 'apps/admin']), 'apps/customer/src/b.test.ts');
  assert.equal(kept('services/svc-a/src/auth/key-ring.ts#OTHER', ['services/svc-a', 'apps/customer']), undefined);
  assert.equal(kept('services/svc-a/src/auth/key-ring.ts', ['services/svc-a', 'apps/admin', 'apps/customer']), undefined);
  assert.equal(kept('tooling/run.mjs#CONFIG', []), 'apps/customer/package.json');
  // knip's --workspace reads the root, what the chosen depend on, on and on, and what depends on them directly.
  const manifests = new Map([
    ['packages/base', { name: '@f/base' }],
    ['packages/mid', { name: '@f/mid', dependencies: { '@f/base': 'workspace:*' } }],
    ['services/svc-a', { name: '@f/svc-a', devDependencies: { '@f/mid': 'workspace:*' } }],
    ['apps/admin', { name: '@f/admin', dependencies: { '@f/svc-a': 'workspace:*' } }],
    ['apps/customer', { name: '@f/customer', dependencies: { '@f/admin': 'workspace:*' } }],
  ]);
  assert.deepEqual([...readBy(['services/svc-a'], manifests)].sort(), [
    '.',
    'apps/admin',
    'packages/base',
    'packages/mid',
    'services/svc-a',
  ]);
});
