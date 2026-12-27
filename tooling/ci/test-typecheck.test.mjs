import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  PINNED,
  checkDir,
  coveredByMainTsconfig,
  coveredWithoutTestConfig,
  parseDiagnostics,
  testConfigCoversMain,
} from './test-typecheck.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function plantPkg(files) {
  const root = mkdtempSync(join(tmpdir(), 'test-typecheck-'));
  const pkg = join(root, 'packages', 'demo');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  for (const [rel, body] of Object.entries(files)) {
    const full = join(pkg, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);
  }
  return { root, pkg, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('coveredByMainTsconfig skips the second pass only when tsconfig.json covers every file with identical options and zero pins', () => {
  const zeroTests = plantPkg({
    'tsconfig.json': {
      extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: './src', outDir: './dist' },
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'dist', 'node_modules'],
    },
    'tsconfig.test.json': {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'src/index.ts': 'export const x = 1;\n',
  });
  try {
    assert.equal(coveredByMainTsconfig(zeroTests.pkg, 'packages/demo', { pinned: {} }), true);
    assert.equal(
      coveredByMainTsconfig(zeroTests.pkg, 'packages/demo', { pinned: { 'packages/demo': [[1, 'src/a.test.ts | TS2322 | err']] } }),
      false,
    );

    let ran = false;
    const problems = checkDir(zeroTests.pkg, {
      root: zeroTests.root,
      pinned: {},
      log: () => {},
      runner: () => {
        ran = true;
        return { found: new Map(), unparsed: [], status: 0, signal: null, out: '' };
      },
    });
    assert.deepEqual(problems, []);
    assert.equal(ran, false);
  } finally {
    zeroTests.done();
  }
});

test('coveredByMainTsconfig refuses to skip when any test file is excluded by tsconfig.json', () => {
  const withTest = plantPkg({
    'tsconfig.json': {
      extends: '../../tsconfig.base.json',
      compilerOptions: { rootDir: './src', outDir: './dist' },
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'dist', 'node_modules'],
    },
    'tsconfig.test.json': {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'src/index.ts': 'export const x = 1;\n',
    'src/index.test.ts': 'export const t = 1;\n',
  });
  try {
    assert.equal(coveredByMainTsconfig(withTest.pkg, 'packages/demo', { pinned: {} }), false);

    let ran = false;
    const problems = checkDir(withTest.pkg, {
      root: withTest.root,
      pinned: {},
      log: () => {},
      runner: () => {
        ran = true;
        return { found: new Map(), unparsed: [], status: 0, signal: null, out: '' };
      },
    });
    assert.deepEqual(problems, []);
    assert.equal(ran, true);
  } finally {
    withTest.done();
  }
});

test('coveredByMainTsconfig and testConfigCoversMain refuse compilerOption overrides other than noEmit: true', () => {
  const looserRoot = plantPkg({
    'tsconfig.json': {
      compilerOptions: { rootDir: './src', outDir: './dist' },
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'dist', 'node_modules'],
    },
    'tsconfig.test.json': {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true, rootDir: '.' },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'src/index.ts': 'export const x = 1;\n',
  });
  try {
    assert.equal(coveredByMainTsconfig(looserRoot.pkg, 'packages/demo', { pinned: {} }), false);
    assert.equal(testConfigCoversMain(looserRoot.pkg, 'packages/demo', { pinned: {} }), false);
  } finally {
    looserRoot.done();
  }
});

test('coveredByMainTsconfig returns true when tsconfig.json itself does not exclude tests', () => {
  const unified = plantPkg({
    'tsconfig.json': {
      compilerOptions: { rootDir: './src', outDir: './dist' },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'tsconfig.test.json': {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'src/index.ts': 'export const x = 1;\n',
    'src/index.test.ts': 'export const t = 1;\n',
  });
  try {
    assert.equal(coveredByMainTsconfig(unified.pkg, 'packages/demo', { pinned: {} }), true);
    assert.equal(testConfigCoversMain(unified.pkg, 'packages/demo', { pinned: {} }), true);
  } finally {
    unified.done();
  }
});

test('checkDir fails loudly when tsc exits non-zero without printing TS diagnostics', () => {
  const pkg = plantPkg({
    'tsconfig.json': {
      compilerOptions: { rootDir: './src', outDir: './dist' },
      include: ['src/**/*'],
      exclude: ['src/**/*.test.ts', 'dist', 'node_modules'],
    },
    'tsconfig.test.json': {
      extends: './tsconfig.json',
      compilerOptions: { noEmit: true },
      include: ['src/**/*'],
      exclude: ['dist', 'node_modules'],
    },
    'src/index.ts': 'export const x = 1;\n',
    'src/index.test.ts': 'export const t = 1;\n',
  });
  try {
    const problems = checkDir(pkg.pkg, {
      root: pkg.root,
      pinned: {},
      log: () => {},
      runner: () => ({ found: new Map(), unparsed: [], status: 2, signal: null, out: 'out of memory' }),
    });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /exited with 2 without TS diagnostics/);
    assert.match(problems[0], /out of memory/);
  } finally {
    pkg.done();
  }
});

test('parseDiagnostics normalises paths and counts duplicates', () => {
  const out = [
    `src/a.test.ts(10,3): error TS2322: Type 'string' is not assignable to type 'number'.`,
    `src/a.test.ts(22,3): error TS2322: Type 'string' is not assignable to type 'number'.`,
    `src/b.test.ts(1,1): error TS6059: File '${ROOT}/packages/x/scripts/dev.ts' is not under 'rootDir'.`,
  ].join('\n');
  const { found, unparsed } = parseDiagnostics(out, ROOT);
  assert.deepEqual(unparsed, []);
  assert.equal(found.get("src/a.test.ts | TS2322 | Type 'string' is not assignable to type 'number'."), 2);
  assert.equal(found.get("src/b.test.ts | TS6059 | File '<repo>/packages/x/scripts/dev.ts' is not under 'rootDir'."), 1);
});

test('workspace invariant: every single-pass typecheck script provably covers both production and test files with identical options', () => {
  let singlePassCount = 0;
  for (const area of ['packages', 'services', 'apps']) {
    const base = join(ROOT, area);
    if (!existsSync(base)) continue;
    for (const name of readdirSync(base).sort()) {
      const dir = join(base, name);
      const pkgFile = join(dir, 'package.json');
      const tsFile = join(dir, 'tsconfig.json');
      if (!existsSync(pkgFile) || !existsSync(tsFile)) continue;
      const key = `${area}/${name}`;
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'));
      const typecheck = pkg.scripts?.typecheck ?? '';
      const hasTestCfg = existsSync(join(dir, 'tsconfig.test.json'));
      const hasPins = (PINNED[key] ?? []).length > 0;

      if (hasPins) {
        assert.match(typecheck, /test-typecheck\.mjs/, `${key} has pinned errors and must run test-typecheck.mjs`);
        continue;
      }

      if (hasTestCfg && !typecheck.includes('test-typecheck.mjs')) {
        assert.match(typecheck, /-p\s+tsconfig\.test\.json\b/, `${key} omits test-typecheck.mjs and must typecheck tsconfig.test.json`);
        assert.equal(
          testConfigCoversMain(dir, key),
          true,
          `${key} uses single-pass tsconfig.test.json, so tsconfig.test.json must extend tsconfig.json with only noEmit: true and cover all src + test files`,
        );
        singlePassCount += 1;
      } else if (!hasTestCfg) {
        assert.equal(
          coveredWithoutTestConfig(dir) || !existsSync(join(dir, 'src')) || !typecheck.includes('test-typecheck.mjs'),
          true,
          `${key} without tsconfig.test.json must cover tests in tsconfig.json`,
        );
      }
    }
  }
  assert.ok(singlePassCount >= 20, `expected at least 20 single-pass packages, saw ${singlePassCount}`);
});

test('workspace invariant: what the compiler builds, the package type-checks apart, so a build on CI may leave the check to it', () => {
  let built = 0;
  for (const area of ['packages', 'services', 'apps', 'tooling']) {
    for (const name of readdirSync(join(ROOT, area)).sort()) {
      const dir = join(ROOT, area, name);
      if (!existsSync(join(dir, 'package.json'))) continue;
      const { build = '', typecheck = '' } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts ?? {};
      if (!/\btsc\b/.test(build)) continue;
      const key = `${area}/${name}`;
      const [, project = 'tsconfig.json'] = /\btsc(?:\.mjs)?\b[^&|;]*?(?:-p|--project)[ =](\S+)/.exec(build) ?? [];
      assert.equal(project, 'tsconfig.json', `${key} builds from ${project}, which its typecheck does not know`);
      const passes = typecheck.split('&&').filter((step) => /\btsc(?:\.mjs)?\b.*--noEmit/.test(step) && !/--noCheck/.test(step));
      const itself = passes.some((step) => !/(?:-p|--project)[ =](?!tsconfig\.json\b)/.test(step));
      const withItsTests = passes.some((step) => /-p tsconfig\.test\.json\b/.test(step)) && testConfigCoversMain(dir, key);
      assert.ok(itself || withItsTests, `${key} is built by the compiler, but its typecheck does not check tsconfig.json`);
      built += 1;
    }
  }
  assert.ok(built >= 35, `expected at least 35 packages built by the compiler, saw ${built}`);
});
