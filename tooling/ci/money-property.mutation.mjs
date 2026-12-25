#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = join(ROOT, 'packages', 'ledger-client');
const SRC = join(PKG, 'src', 'money.ts');
const SUITE = 'src/money.property.test.ts';
const SUITE_IMPORT = /from\s+(['"])\.\/money(?:\.js|\.ts)?\1/g;
const PRECISION_ERROR = 'throw new MoneyError(`Amount "${input}" has ${frac.length} decimal places; the ledger carries ${DECIMALS}`);';

const MUTANTS = [
  {
    name: 'proRata: leftover dust is never redistributed',
    guards: 'conservation — shares must sum to exactly the total',
    find: 'for (const { index } of remainders) {',
    replace: 'for (const { index } of remainders.slice(0, 0)) {',
  },
  {
    name: 'proRata: dust goes to the smallest remainders',
    guards: 'largest-remainder fairness',
    find: 'return ma === mb ? a.index - b.index : mb > ma ? 1 : -1;',
    replace: 'return ma === mb ? a.index - b.index : mb > ma ? -1 : 1;',
  },
  {
    name: 'proRata: dust ordered by raw remainder, so a negative total pays zero weights first',
    guards: 'a zero weight receives exactly zero, on a total of either sign',
    find: 'return ma === mb ? a.index - b.index : mb > ma ? 1 : -1;',
    replace: 'return a.remainder === b.remainder ? a.index - b.index : b.remainder > a.remainder ? 1 : -1;',
  },
  {
    name: 'divideScaled: half-up boundary loses the exact half',
    guards: 'half-up rounds a true half away from zero',
    find: 'if (r * 2n >= d) q += 1n;',
    replace: 'if (r * 2n > d) q += 1n;',
  },
  {
    name: 'mulBps: caller rounding ignored, always floors',
    guards: 'the rounding argument is obeyed when inexact',
    find: 'divideScaled(amount * BigInt(bps), 10_000n, rounding)',
    replace: "divideScaled(amount * BigInt(bps), 10_000n, 'floor')",
  },
  {
    name: 'formatAmount: trailing zeros left on the wire',
    guards: 'canonical output — a second format changes nothing',
    find: 'while (end > point && digits.charCodeAt(end - 1) === 48) end -= 1;',
    replace: '',
  },
  {
    name: 'parseAmount: over-precision truncated instead of refused',
    guards: 'surplus digits must never disappear silently',
    find: PRECISION_ERROR,
    replace: 'return parseScaled(text.slice(0, dot + 1 + DECIMALS));',
  },
  {
    name: 'parseAmount: over-precision throws the wrong error',
    guards: 'MoneyError specifically, not merely "something threw"',
    find: PRECISION_ERROR,
    replace: 'throw new TypeError("over-precision");',
  },
];

const original = readFileSync(SRC, 'utf8');
if (/^\s*(?:import|export)\s+[^;]*\bfrom\s+['"]\./m.test(original)) {
  console.error('\n✖ money.ts gained a relative import; update money-property.mutation.mjs to stage its sibling module(s).\n');
  process.exit(1);
}

const suiteSource = readFileSync(join(PKG, SUITE), 'utf8');
const importMatches = [...suiteSource.matchAll(SUITE_IMPORT)];
if (importMatches.length !== 1) {
  console.error(`\n✖ ${SUITE} imports ./money ${importMatches.length} time(s), expected exactly 1.\n`);
  process.exit(1);
}

for (const mutant of MUTANTS) {
  const occurrences = original.split(mutant.find).length - 1;
  if (occurrences !== 1) {
    console.error(`\n✖ mutation "${mutant.name}" matches money.ts ${occurrences} time(s), expected exactly 1.`);
    console.error('  money.ts changed shape. Re-point the mutation rather than deleting it.\n');
    process.exit(1);
  }
}

const work = mkdtempSync(join(tmpdir(), 'money-property-mutation-'));
let killed = 0;
const survivors = [];

try {
  const pkgDir = join(work, 'pkg');
  const srcDir = join(pkgDir, 'src');
  mkdirSync(srcDir, { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(work, 'node_modules'), 'dir');
  if (existsSync(join(PKG, 'node_modules'))) symlinkSync(join(PKG, 'node_modules'), join(pkgDir, 'node_modules'), 'dir');

  writeFileSync(
    join(pkgDir, 'package.json'),
    JSON.stringify({ name: '@intafaced/ledger-client-mutation', private: true, type: 'module' }, null, 2),
  );
  const budgetUrl = pathToFileURL(join(ROOT, 'tooling', 'vitest', 'budget.mjs')).href;
  writeFileSync(
    join(pkgDir, 'vitest.config.mjs'),
    [
      "import { availableParallelism } from 'node:os';",
      "import { defineConfig } from 'vitest/config';",
      `import { TEST_BUDGET } from ${JSON.stringify(budgetUrl)};`,
      '',
      'const maxWorkers = TEST_BUDGET.maxWorkers ?? Math.max(1, Math.min(4, availableParallelism()));',
      'export default defineConfig({',
      '  test: {',
      '    testTimeout: TEST_BUDGET.testTimeout,',
      '    hookTimeout: TEST_BUDGET.hookTimeout,',
      '    ...(TEST_BUDGET.execArgv ? { execArgv: TEST_BUDGET.execArgv } : {}),',
      '    maxWorkers,',
      "    include: ['src/*.property.test.ts'],",
      '  },',
      '});',
      '',
    ].join('\n'),
  );

  const suiteFor = (moduleName) => suiteSource.replace(SUITE_IMPORT, `from './${moduleName}.js'`);
  writeFileSync(join(srcDir, 'money-baseline.ts'), original);
  writeFileSync(join(srcDir, 'baseline.property.test.ts'), suiteFor('money-baseline'));

  for (const [i, mutant] of MUTANTS.entries()) {
    writeFileSync(join(srcDir, `money-mutant-${i}.ts`), original.replace(mutant.find, mutant.replace));
    writeFileSync(join(srcDir, `mutant-${i}.property.test.ts`), suiteFor(`money-mutant-${i}`));
  }

  const reportPath = join(work, 'report.json');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'INTAFACED_TEST_RESULTS'));
  const run = spawnSync(
    process.execPath,
    [
      join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'),
      'run',
      '--config',
      'vitest.config.mjs',
      '--reporter=json',
      `--outputFile=${reportPath}`,
    ],
    { cwd: pkgDir, encoding: 'utf8', env },
  );

  if (!existsSync(reportPath)) {
    console.error('\n✖ money-property-mutation: vitest produced no JSON report.\n');
    console.error(`${run.stdout ?? ''}${run.stderr ?? ''}`);
    process.exit(1);
  }

  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const byFile = new Map((report.testResults ?? []).map((entry) => [basename(entry.name), entry]));

  const baseline = byFile.get('baseline.property.test.ts');
  const baseAssertions = baseline?.assertionResults ?? [];
  if (!baseline || baseline.status !== 'passed' || baseAssertions.length === 0) {
    console.error(`\n✖ baseline ${SUITE} failed before any mutation was applied.\n`);
    console.error(baseline?.message || `${run.stdout ?? ''}${run.stderr ?? ''}`);
    process.exit(1);
  }

  for (const [i, mutant] of MUTANTS.entries()) {
    const file = `mutant-${i}.property.test.ts`;
    const entry = byFile.get(file);
    const assertions = entry?.assertionResults ?? [];
    const failedAssertions = assertions.filter((a) => a.status === 'failed');

    if (!entry || assertions.length === 0) {
      console.error(`\n✖ mutation "${mutant.name}" did not execute its property suite (possible compile or harness error).\n`);
      console.error(entry?.message || `${run.stdout ?? ''}${run.stderr ?? ''}`);
      process.exit(1);
    }

    if (entry.status === 'passed' || failedAssertions.length === 0) {
      survivors.push(mutant);
      console.log(`  SURVIVED  ${mutant.name}`);
      console.log(`            should have been caught by: ${mutant.guards}`);
    } else {
      killed++;
      console.log(`  killed    ${mutant.name}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(`\n${killed}/${MUTANTS.length} mutants killed by ${SUITE}`);

if (survivors.length > 0) {
  console.error('\n✖ A surviving mutant is a blind spot, not a passing test.');
  console.error('  Strengthen the property named beside each survivor above.\n');
  process.exit(1);
}

console.log('✓ every planted money defect was caught by a property\n');
