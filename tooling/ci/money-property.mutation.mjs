#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const PKG = join(ROOT, 'packages', 'ledger-client');
const SRC = join(PKG, 'src', 'money.ts');
const BACKUP = join(PKG, 'src', 'money.ts.mutation-backup');
const SUITE = 'src/money.property.test.ts';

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
    guards: 'MoneyError specifically, not merely "something threw"',
    find: 'throw new MoneyError(`Amount "${input}" has ${frac.length} decimal places; the ledger carries ${DECIMALS}`);',
    replace: 'frac = frac.slice(0, DECIMALS);',
  },
];

copyFileSync(SRC, BACKUP);
const original = readFileSync(BACKUP, 'utf8');

let killed = 0;
const survivors = [];

try {
  for (const mutant of MUTANTS) {
    const occurrences = original.split(mutant.find).length - 1;
    if (occurrences !== 1) {
      console.error(`\n✖ mutation "${mutant.name}" matches money.ts ${occurrences} time(s), expected exactly 1.`);
      console.error('  money.ts changed shape. Re-point the mutation rather than deleting it.\n');
      process.exit(1);
    }

    writeFileSync(SRC, original.replace(mutant.find, mutant.replace));

    const run = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'vitest', 'vitest.mjs'), 'run', SUITE], {
      cwd: PKG,
      encoding: 'utf8',
    });

    if (run.status === 0) {
      survivors.push(mutant);
      console.log(`  SURVIVED  ${mutant.name}`);
      console.log(`            should have been caught by: ${mutant.guards}`);
    } else {
      killed++;
      console.log(`  killed    ${mutant.name}`);
    }
  }
} finally {
  writeFileSync(SRC, original);
  rmSync(BACKUP, { force: true });
}

console.log(`\n${killed}/${MUTANTS.length} mutants killed by ${SUITE}`);

if (survivors.length > 0) {
  console.error('\n✖ A surviving mutant is a blind spot, not a passing test.');
  console.error('  Strengthen the property named beside each survivor above.\n');
  process.exit(1);
}

console.log('✓ every planted money defect was caught by a property\n');
