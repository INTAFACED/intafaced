#!/usr/bin/env node
/**
 * The verdict of a year-ahead test run (ci.yml `ahead`, clock-ahead.sh): red on every failing test but the ones named in
 * EXEMPT below, and red whenever the run can't be read test by test.
 *
 * EXEMPT holds only tests that wait on one of Postgres's own timeouts (statement_timeout, lock_timeout,
 * idle_in_transaction_session_timeout): those never fire in a Postgres whose clock libfaketime moves (postgres-ahead.sh),
 * so such a test fails a year ahead whatever its dates. Each still runs, and must pass, in the Tests job on the real
 * clock. A test is named by its file and its full name, never a whole file, so the rest of the file stays held.
 *
 *   node tooling/ci/clock-ahead-verdict.mjs --record <base-failures.mjs record json>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** `<file> › <full test name>` → why. */
export const EXEMPT = new Map([]);

/** The verdict (pure): { ok, excused, lines }. */
export function verdict(record) {
  const lines = [];
  const excused = [];
  if (record.outcome !== 'failure') return { ok: true, excused, lines: ['every test passed a year ahead'] };
  for (const p of record.problems ?? []) lines.push(`the run can't be read test by test: ${p}`);
  for (const pkg of record.packages ?? []) {
    if (!pkg.explained) lines.push(`${pkg.name}: its run can't be read test by test: ${pkg.why}`);
    for (const f of pkg.failures ?? []) {
      const id = `${f.file} › ${f.name}`;
      if (f.kind === 'test' && EXEMPT.has(id)) excused.push(`${id} (${EXEMPT.get(id)})`);
      else lines.push(`fails a year ahead: ${id}: ${f.reason}`);
    }
  }
  return { ok: lines.length === 0, excused, lines };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--record');
  if (at < 0 || !process.argv[at + 1]) {
    console.error('usage: node tooling/ci/clock-ahead-verdict.mjs --record <file>');
    process.exit(2);
  }
  const { ok, excused, lines } = verdict(JSON.parse(readFileSync(process.argv[at + 1], 'utf8')));
  for (const e of excused) console.log(`excused (waits on a Postgres timeout): ${e}`);
  for (const l of lines) console.log(ok ? l : `::error::${l}`);
  if (!ok) process.exit(1);
  console.log(excused.length ? `green: only the ${excused.length} named test(s) above failed` : 'green');
}
