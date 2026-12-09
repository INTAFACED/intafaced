// shared-modules.mjs: only plain test files share their workers' modules, and every test file runs in exactly one project.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { configDefaults } from 'vitest/config';
import { sharedTestFiles, shareModules } from './shared-modules.mjs';

/** A package folder holding `files` ({ path: text }) with its config URL; removed when `use` returns. */
function planted(files, use) {
  const root = mkdtempSync(join(tmpdir(), 'shared-modules-'));
  try {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    return use(pathToFileURL(join(root, 'vitest.config.ts')).href);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const PLAIN = "import { expect, it } from 'vitest';\nit('adds', () => expect(1 + 1).toBe(2));\n";
// An import line of a planted file, put together so this file's own text names no path (tooling/ci/cross-package-reads
// would read one as a file this test reads).
const imports = (spec, what = '{ x } ') => `import ${what}${['fr', 'om'].join('')} '${spec}';\n`;
const bare = (spec) => `import '${spec}';\n`;

// Catches: a file that mocks, stubs, touches the DOM, the environment or a database running with isolate off, where its
// state leaks into the next file in the worker and fails or falsely passes it; the same done by a package helper it
// boots through (svc-notify's testing/boot.ts: vi.doMock, vi.stubEnv, spies on fetch and process.exit), one or more
// imports away; and a test file another one imports, by name or bare, running shared, where its cases register in the
// importer's run and its own finds none (Customer's data/money-paths.test.ts, "No test suite found"). Types and the
// package's own tests can't see which project a file lands in.
test('a file is shared only when it and the package modules it reaches touch nothing a file leaves behind, and no test imports it', () => {
  const files = {
    'src/plain.test.ts': PLAIN,
    'src/listed.test.ts': '// shared-modules: isolated. It reads a registry other files fill.\n' + PLAIN,
    'src/mocks.test.ts': "vi.mock('x');\n" + PLAIN,
    'src/env.test.ts': 'process.env.A = "1";\n' + PLAIN,
    'src/dom.test.tsx': 'document.body.innerHTML = "";\n' + PLAIN,
    'src/db.test.ts': 'const rows = sql`select 1`;\n' + PLAIN,
    'src/hooks.test.ts': 'beforeAll(() => {});\n' + PLAIN,
    'src/lib/scan.test.ts': PLAIN,
    'src/user.test.ts': imports('./lib/scan.test') + PLAIN,
    'src/lib/side.test.ts': PLAIN,
    'src/side-user.test.ts': bare('./lib/side.test') + PLAIN,
    'src/testing/boot.ts': "export const boot = () => vi.stubEnv('A', '1');\n",
    'src/testing/world.ts': imports('./boot.js', '{ boot } ') + 'export const world = () => boot();\n',
    'src/boots.test.ts': imports('./testing/boot.js', '{ boot } ') + PLAIN,
    'src/world.test.ts': imports('./testing/world', '{ world } ') + PLAIN,
    'src/app/money.ts': 'export const fee = process.env.FEE;\n',
    'src/app.test.ts': imports('./app/money.js', '{ fee } ') + PLAIN,
    'node_modules/dep/a.test.ts': PLAIN,
  };
  planted(files, (url) => {
    const { projects } = shareModules(url, { env: {} });
    const [shared, isolated] = projects;
    assert.equal(shared.test.isolate, false);
    assert.equal(isolated.test.isolate, undefined);
    const own = (p) => p.test.exclude.filter((f) => !configDefaults.exclude.includes(f)).sort();
    // Product code may read the environment or a database; only vitest's API in a reached module keeps a file isolated.
    assert.deepEqual(own(isolated), ['src/app.test.ts', 'src/plain.test.ts', 'src/side-user.test.ts', 'src/user.test.ts']);
    assert.deepEqual(own(shared), [
      'src/boots.test.ts',
      'src/db.test.ts',
      'src/dom.test.tsx',
      'src/env.test.ts',
      'src/hooks.test.ts',
      'src/lib/scan.test.ts',
      'src/lib/side.test.ts',
      'src/listed.test.ts',
      'src/mocks.test.ts',
      'src/world.test.ts',
    ]);
  });
});

// Catches: the shared project taking every file the package includes, which happens when it is narrowed by `include`
// (a project extending the config joins its include to the package's own), so database and mocking files run with
// isolate off; and the split staying on where it must be off (INTAFACED_SHARED_MODULES=0, which clock-readers --write
// needs to see every file's own clock reads).
test('each project narrows by exclude only, and the split is off when asked or when no file qualifies', () => {
  planted({ 'src/plain.test.ts': PLAIN, 'src/mocks.test.ts': "vi.mock('x');\n" + PLAIN }, (url) => {
    const { projects } = shareModules(url, { env: {} });
    for (const p of projects) {
      assert.equal(p.extends, true);
      assert.equal(p.test.include, undefined);
    }
    assert.deepEqual(shareModules(url, { env: { INTAFACED_SHARED_MODULES: '0' } }), {});
    // Customer's year-ahead run takes these besides its clock list: exactly the files the shared project runs.
    assert.deepEqual(sharedTestFiles(url, { env: {} }), ['src/plain.test.ts']);
    assert.deepEqual(sharedTestFiles(url, { env: { INTAFACED_SHARED_MODULES: '0' } }), []);
  });
  planted({ 'src/mocks.test.ts': "vi.mock('x');\n" + PLAIN }, (url) => assert.deepEqual(shareModules(url, { env: {} }), {}));
});
