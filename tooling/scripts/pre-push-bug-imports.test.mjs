// tooling/scripts/pre-push-bug-imports.mjs: which bug-fix tests can't load on the code before the fix, read from git
// alone as CI's Bug test on the base reads them; and that it says nothing where it can't tell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidates, exportsName, importsOf, refusal, unloadable } from './pre-push-bug-imports.mjs';

/** A repo as two trees: `base` (main) and `head` (the push), each path → text. */
const repo = (base, head) => (rev, path) => (rev === 'base' ? base : head)[path] ?? null;
const VITEST = { scripts: { test: 'vitest run' } };
const packageOf = () => VITEST;
const run = (base, head, { packages = new Map(), issue = 7 } = {}) => {
  const paths = new Set([...Object.keys(base), ...Object.keys(head)]);
  const changedStatus = [...paths]
    .filter((p) => base[p] !== head[p])
    .map((path) => ({ status: !(path in base) ? 'A' : !(path in head) ? 'D' : 'M', path }));
  return refusal({ issue, changedStatus, read: repo(base, head), base: 'base', head: 'head', packages, packageOf });
};

test('a value import is read with its names; type-only imports and names are left out', () => {
  const got = importsOf(`import { a, b as c, type T } from './x';
import type { U } from './types';
import * as ns from '../y.js';
import './side';
export { d } from './z';`);
  assert.deepEqual(got, [
    { spec: './x', names: ['a', 'b'] },
    { spec: '../y.js', names: [] },
    { spec: './side', names: [] },
    { spec: './z', names: ['d'] },
  ]);
});

test('a specifier names relative paths with their extensions, a workspace package its src, and nothing for npm', () => {
  assert.ok(candidates('a/b/t.test.ts', './x', new Map()).includes('a/b/x.ts'));
  assert.ok(candidates('a/b/t.test.ts', '../x.js', new Map()).includes('a/x.ts'));
  const packages = new Map([['@intafaced/contracts', 'packages/contracts']]);
  assert.ok(candidates('s/t.test.ts', '@intafaced/contracts/desk', packages).includes('packages/contracts/src/desk.ts'));
  assert.ok(candidates('s/t.test.ts', '@intafaced/contracts', packages).includes('packages/contracts/src/index.ts'));
  assert.equal(candidates('s/t.test.ts', 'vitest', packages), null);
  assert.equal(candidates('s/t.test.ts', '@intafaced/unknown', packages), null);
});

test('an export is found in the forms code writes it, and an unreadable module is "can\'t tell"', () => {
  assert.equal(exportsName('export function readPlan() {}', 'readPlan'), true);
  assert.equal(exportsName('export const MAX = 1;', 'MAX'), true);
  assert.equal(exportsName('function a() {}\nexport { a, b as c };', 'a'), true);
  assert.equal(exportsName('export const { x, y } = obj;', 'y'), true);
  assert.equal(exportsName('function fieldsOf() {}', 'fieldsOf'), false); // declared, not exported (TS2459)
  assert.equal(exportsName('export * from "./more";', 'anything'), null);
});

test('a test importing a module only the fix adds is refused, with the module named (TS2307)', () => {
  const base = { 'app/x.ts': 'export const x = 1;\n' };
  const head = {
    'app/x.ts': 'export const x = 2;\n',
    'app/fresh.ts': 'export const f = 1;\n',
    'app/x.test.ts': "import { f } from './fresh';\n",
  };
  const r = run(base, head);
  assert.match(r, /no test this fix for #7 changes loads on the code before the fix/);
  assert.match(r, /`app\/x\.test\.ts` imports `\.\/fresh`, a module only this fix adds \(TS2307\)/);
});

test('a name only the fix exports is refused (TS2305); a name main has, or an `export *` module, is not', () => {
  const base = { 'app/plan.ts': 'export const old = 1;\nfunction helper() {}\n' };
  const head = (imp) => ({
    'app/plan.ts': 'export const old = 2;\nexport function helper() {}\nexport const readPlan = 1;\n',
    'app/plan.test.ts': imp,
  });
  assert.match(
    run(base, head("import { readPlan } from './plan';\n")),
    /imports `readPlan` from `\.\/plan`, which only this fix exports \(TS2305\)/,
  );
  assert.match(run(base, head("import { helper } from './plan';\n")), /imports `helper`/); // declared on main, not exported
  assert.equal(run(base, head("import { old } from './plan';\n")), null);
  assert.equal(run({ 'app/plan.ts': "export * from './more';\n" }, head("import { readPlan } from './plan';\n")), null);
  assert.equal(run(base, head("import type { readPlan } from './plan';\n")), null); // vitest erases it
});

test('a workspace package export only the fix adds is refused', () => {
  const packages = new Map([['@intafaced/contracts', 'packages/contracts']]);
  const base = { 'packages/contracts/src/desk.ts': 'export const A = 1;\n', 'svc/a.ts': 'x\n' };
  const head = {
    'packages/contracts/src/desk.ts': 'export const A = 1;\nexport const MAX = 2;\n',
    'svc/a.ts': 'y\n',
    'svc/a.test.ts': "import { MAX } from '@intafaced/contracts/desk';\n",
  };
  assert.match(run(base, head, { packages }), /imports `MAX` from `@intafaced\/contracts\/desk`/);
});

test('one changed test that loads on main lets the push through, as one caught test passes the job', () => {
  const base = { 'app/x.ts': 'export const x = 1;\n' };
  const head = {
    'app/x.ts': 'export const x = 2;\nexport const y = 1;\n',
    'app/y.test.ts': "import { y } from './x';\n",
    'app/x.test.ts': "import { x } from './x';\n",
  };
  assert.equal(run(base, head), null);
});

test('a changed test helper is read at the head and an untouched one at main, as the job reads them', () => {
  const base = { 'app/x.ts': 'export const x = 1;\n', 'app/desk.test-util.ts': 'export const old = 1;\n' };
  const touched = {
    'app/x.ts': 'export const x = 2;\n',
    'app/desk.test-util.ts': "export const old = 1;\nexport { fresh } from './fresh';\n",
    'app/fresh.ts': 'export const fresh = 1;\n',
    'app/x.test.ts': "import { old } from './desk.test-util';\n",
  };
  // The helper is kept at the head; the module it imports is not on main.
  assert.match(run(base, touched), /`app\/desk\.test-util\.ts` imports `\.\/fresh`/);
  const untouched = {
    'app/x.ts': 'export const x = 2;\n',
    'app/desk.test-util.ts': base['app/desk.test-util.ts'],
    'app/x.test.ts': "import { sessionState } from './desk.test-util';\n",
  };
  untouched['app/desk.test-util.ts'] = base['app/desk.test-util.ts'];
  assert.equal(run(base, untouched), null); // the head's helper doesn't export it either: nothing this can tell
});

test('a change of tests only, or one whose tests are all journeys, is never refused here', () => {
  const head = { 'app/x.test.ts': "import { f } from './fresh';\n", 'app/fresh.test-util.ts': 'export const f = 1;\n' };
  assert.equal(run({}, head), null);
  assert.equal(
    run({ 'app/x.ts': 'a\n' }, { 'app/x.ts': 'b\n', 'app/J-x-01.pw.mjs': "import { f } from './fresh.mjs';\n", 'app/fresh.mjs': '' }),
    null,
  );
});

test('unloadable follows only paths it can read at the head: an alias or a generated module is left to CI', () => {
  const read = repo({}, { 't.test.ts': "import { a } from '~/alias';\nimport { b } from './gen.generated';\n" });
  assert.deepEqual(
    unloadable({ test: 't.test.ts', read, base: 'base', head: 'head', changed: new Set(['t.test.ts']), packages: new Map() }),
    [],
  );
});
