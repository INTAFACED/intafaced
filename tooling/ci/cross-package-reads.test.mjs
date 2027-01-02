import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { TURBO_FILE, checkTurbo, namesFile, referencedDirs, writeTurbo } from './cross-package-reads.mjs';

const eq = (a, b, m) => assert.deepEqual(a, b, m);

test('referencedDirs finds reads of other packages by literal path, segments and hops', () => {
  const dirs = new Set(['services/svc-a', 'services/svc-b', 'packages/lib']);
  const t = (text, fileDir = 'services/svc-a/src') => [...referencedDirs(text, fileDir, 'services/svc-a', dirs)].sort();
  eq(t("readFileSync('services/svc-b/src/x.ts')"), ['services/svc-b'], 'literal');
  eq(t("join(root, 'packages', 'lib', 'src')"), ['packages/lib'], 'segments');
  eq(t("readFileSync(new URL('../../svc-b/src/x.ts', import.meta.url))"), ['services/svc-b'], 'hop to sibling');
  eq(t("join(__dirname, '../../../packages/lib/src/x.ts')"), ['packages/lib'], 'hop to group');
  eq(t("readFileSync('services/svc-a/src/x.ts')"), [], 'own package ignored');
  eq(t("import x from '../helpers'"), [], 'plain relative import ignored');
});

// Catches: a script or test that reads a file of ours and isn't asked, and a change that runs the tests of packages that never read it.
test('namesFile: every way to name a file counts, and only what surely means another one does not', () => {
  const files = new Set([
    'tooling/lint/plugin/index.js',
    'tooling/scripts/slots.json',
    'tooling/walk/index.js',
    'services/svc-a/src/index.ts',
  ]);
  const isThere = (path) => files.has(path) || files.has(path.replace(/js$/, 'ts'));
  const slots = (text, bare) => namesFile(text, 'tooling/scripts/slots.json', 'tooling/scripts/run.mjs', isThere, bare);
  for (const text of [
    "readFileSync(new URL('./slots.json', import.meta.url))",
    "import '../scripts/slots.json'",
    "read('tooling/scripts/slots.json')",
    'read(`${ROOT}/tooling/scripts/slots.json`)',
    'read(`${DIR}/slots.json`)',
    'cat "$DIR/slots.json"',
    'cat "$DIR/scripts/slots.json"',
    "['--volume', '/inside/slots.json']",
    "run('node ./gone/slots.json || cat ../slots.json')",
    '// slots.json\nread("scripts/slots.json")',
  ])
    eq(slots(text, false), true, text);
  eq(slots("join(DIR, 'slots.json')"), true, 'a bare name in a test');
  eq(slots("join(DIR, 'slots.json')", false), false, 'a bare name in a script');
  for (const text of [
    '// tooling/scripts/slots.json',
    ' * See tooling/scripts/slots.json.',
    '# tooling/scripts/slots.json',
    "read('tooling/other/slots.json')",
    "read('tooling/scripts/old-slots.json')",
    "read('tooling/scripts/slots.json5')",
  ])
    eq(slots(text), false, text);

  const plugin = (text, at) => namesFile(text, 'tooling/lint/plugin/index.js', at, isThere);
  eq(plugin("import { x } from './index.js'", 'services/svc-a/src/x.test.ts'), false, 'the index beside the test');
  eq(plugin("import { x } from '../../../tooling/lint/plugin/index.js'", 'services/svc-a/src/x.test.ts'), true, 'the plugin itself');
  eq(plugin("import './index.js'", 'tooling/walk/x.mjs'), false, 'the index beside the script');
  eq(plugin("import './index.js'", 'tooling/voice/x.mjs'), true, 'nothing of that name is there, so nobody knows');
  eq(plugin("load('packages/lib/dist/index.js')", 'tooling/walk/x.mjs'), false, 'the index of another folder');
});

test('turbo inputs: the known-good tree passes and each planted fault fails', () => {
  const root = mkdtempSync(join(tmpdir(), 'turbo-reads-'));
  const put = (path, body) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof body === 'string' ? body : JSON.stringify(body));
  };
  const pkg = (dir, name, deps = {}, scripts = { typecheck: 'tsc --noEmit', build: 'tsc' }) =>
    put(`${dir}/package.json`, { name, dependencies: deps, scripts });
  try {
    put(TURBO_FILE, {
      globalDependencies: ['tooling/ci/test-typecheck.mjs'],
      tasks: { build: { dependsOn: ['^build'], outputs: ['dist/**'] }, typecheck: { dependsOn: ['^build'], outputs: [] } },
    });
    pkg(
      'apps/r',
      '@t/r',
      { '@t/lib': '*' },
      { typecheck: 'tsc --noEmit && node ../../tooling/ci/test-typecheck.mjs', build: 'next build' },
    );
    pkg('services/p', '@t/p', { '@t/dep2': '*', '@t/lib': '*' });
    pkg('packages/lib', '@t/lib');
    pkg('packages/dep2', '@t/dep2');
    pkg('services/q', '@t/q', {}, { typecheck: 'node ../p/ensure.mjs && tsc --noEmit', build: 'tsc' });
    put('services/q/tsconfig.json', '{ "exclude": ["src/**/*.test.ts", "dist"] }');
    put('services/q/src/a.test.ts', "import { x } from '../../../packages/lib/src/x';");
    put('apps/r/src/a.test.ts', "import { x } from '../../../services/p/src/x';");
    const tracked = ['apps/r/src/a.test.ts'];
    writeTurbo(root);
    const { problems, entries } = checkTurbo(root, { tracked });
    eq(problems, [], 'known-good tree passes');
    eq(
      entries['@t/r#typecheck'].inputs.slice(0, 3),
      ['$TURBO_DEFAULT$', '$TURBO_ROOT$/packages/dep2/**', '$TURBO_ROOT$/services/p/**'],
      'read + its deps, minus own',
    );
    eq(entries['@t/r#typecheck'].dependsOn, ['^build', '@t/dep2#build'], 'generic task copied, and a read package built first');
    const t0 = JSON.parse(readFileSync(join(root, TURBO_FILE), 'utf8'));
    t0.tasks['@t/r#typecheck'].dependsOn = ['^build'];
    writeFileSync(join(root, TURBO_FILE), JSON.stringify(t0));
    eq(checkTurbo(root, { tracked }).problems, ['@t/r#typecheck differs from what its reads need'], 'dropped build order fails');
    writeTurbo(root);
    eq(Boolean(entries['@t/r#build']), true, 'a build that types its tests covers the reads');
    eq(
      Object.keys(entries).filter((k) => k.startsWith('@t/q')),
      ['@t/q#typecheck'],
      'script read covered; excluded tests leave build alone',
    );
    const t = JSON.parse(readFileSync(join(root, TURBO_FILE), 'utf8'));
    t.tasks['@t/r#typecheck'].inputs = t.tasks['@t/r#typecheck'].inputs.filter((i) => !i.includes('services/p'));
    writeFileSync(join(root, TURBO_FILE), JSON.stringify(t));
    eq(checkTurbo(root, { tracked }).problems, ['@t/r#typecheck differs from what its reads need'], 'dropped input fails');
    writeTurbo(root);
    put('packages/lib/src/b.test.ts', "readFileSync('services/p/src/x.ts')");
    eq(checkTurbo(root, { tracked }).problems.length, 2, 'new read fails until --write-turbo');
    writeTurbo(root);
    eq(checkTurbo(root, { tracked }).problems, [], 'rewritten tree passes');
    put('tooling/s/x.mjs', 'export const x = await import(`./again.mjs?at=${Date.now()}`);');
    put('tooling/s/x.d.mts', "export { y as x } from './y.mjs';");
    put('tooling/s/ref.d.ts', '/// <reference path="ref2.d.ts" />');
    put('tooling/s/y.d.mts', 'export declare const y: number;');
    put('services/q/tsconfig.test.json', '{ "include": ["src/**/*"], "exclude": ["dist"] }');
    put(
      'services/q/src/c.test.ts',
      "import { x } from '../../../tooling/s/x.mjs';\nconst u = new URL('../../../tooling/s/run.mjs', import.meta.url);",
    );
    eq(
      checkTurbo(root, { tracked }).problems,
      ['@t/q#typecheck differs from what its reads need'],
      'outside import fails until --write-turbo',
    );
    writeTurbo(root);
    eq(
      checkTurbo(root, { tracked }).entries['@t/q#typecheck'].inputs.filter((i) => i.includes('tooling')),
      ['$TURBO_ROOT$/tooling/s/again.*', '$TURBO_ROOT$/tooling/s/x.*', '$TURBO_ROOT$/tooling/s/y.*'],
      'outside import and its type import hashed, without what follows a question mark; a runtime URL is not; excluded tests leave build alone',
    );
    eq(Boolean(checkTurbo(root, { tracked }).entries['@t/q#build']), false, 'build skips tests its tsconfig excludes');
    put(
      'services/q/src/d.test.ts',
      '/// <reference path="../../../tooling/s/ref.d.ts" />\nimport data from \'../../../tooling/s/data.json\';',
    );
    put('tooling/s/y.d.mts', "export type { Z } from '../../packages/dep2/src/z.js';\nexport declare const y: number;");
    eq(checkTurbo(root, { tracked }).problems, ['@t/q#typecheck differs from what its reads need'], 'faults 5 to 7 fail');
    writeTurbo(root);
    eq(
      checkTurbo(root, { tracked }).entries['@t/q#typecheck'].inputs.filter((i) => i.includes('tooling') || i.includes('dep2')),
      [
        '$TURBO_ROOT$/packages/dep2/**',
        '$TURBO_ROOT$/tooling/s/again.*',
        '$TURBO_ROOT$/tooling/s/data.json',
        '$TURBO_ROOT$/tooling/s/ref.d.*',
        '$TURBO_ROOT$/tooling/s/ref2.d.*',
        '$TURBO_ROOT$/tooling/s/x.*',
        '$TURBO_ROOT$/tooling/s/y.*',
      ],
      'JSON hashed as itself, reference followed (a bare sibling name too), package imported back covered',
    );
    eq(checkTurbo(root, { tracked: ['services/p/dist/x.js'] }).problems.length, 1, 'tracked file left out of the hash fails');
    pkg('services/q', '@t/q', {}, { typecheck: 'node ../../tooling/x.mjs && tsc --noEmit' });
    eq(checkTurbo(root, { tracked }).problems.length, 2, 'unhashed script path fails');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
