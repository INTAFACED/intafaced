#!/usr/bin/env node
/**
 * The verdict of a year-ahead test run (ci.yml `ahead`, clock-ahead.sh): red on every failing test but the ones named in
 * EXEMPT below, and red whenever the run can't be read test by test.
 *
 * EXEMPT holds only tests that depend on one of Postgres's own timeouts (statement_timeout, lock_timeout,
 * idle_in_transaction_session_timeout), or wait behind one that does: those never fire in a Postgres whose clock
 * libfaketime moves (postgres-ahead.sh), so such a test fails a year ahead whatever its dates (runs 46560446908 and
 * 46564324144 failed these and no other TypeScript test). Each still runs, and must pass, in the Tests job on the real
 * clock. A test is named by its file and its full name, never a whole file, so the rest of the file stays held.
 *
 *   node tooling/ci/clock-ahead-verdict.mjs --record <base-failures.mjs record json>
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** `<file> › <full test name>` → why. */
export const EXEMPT = new Map([
  [
    'packages/db/src/connection-idle-timeout.test.ts \u203a createDb idle-in-transaction bound (real Postgres) > ends a session that idles inside a transaction past the bound',
    'waits on idle_in_transaction_session_timeout',
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > auto-trip > a held auto-trip lock stops accounting within about a second, and the payout still completes',
    "waits on the auto-trip's one second lock_timeout",
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > auto-trip > an armed count sets a one second lock timeout before the auto-trip lock',
    'queued behind the auto-trip lock the test before it leaves held when lock_timeout never fires',
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > operator set and dual-controlled clear > an emergency halt does not take the auto-trip lock, and a clear takes it first',
    'queued behind the auto-trip lock the test before it leaves held when lock_timeout never fires',
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > operator set and dual-controlled clear > an emergency halt does not wait while accounting holds the auto-trip lock',
    'queued behind the auto-trip lock the test before it leaves held when lock_timeout never fires',
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > operator set and dual-controlled clear > clearing: one founder alone, or the same founder twice, does not clear; a second distinct founder does',
    'queued behind the auto-trip lock the test before it leaves held when lock_timeout never fires',
  ],
  [
    'services/svc-pay/src/halts/halts.db.test.ts \u203a W5 halts store and guards (real Postgres, two replica pools) > operator set and dual-controlled clear > a confirmation of a changed target is a conflict, and an expired proposal cannot be confirmed',
    'queued behind the auto-trip lock the test before it leaves held when lock_timeout never fires',
  ],
  [
    'services/svc-pay/src/capture-reconcile.db.test.ts \u203a authorized capture reconciler > a live capture racing the reconciler finishes the payment once',
    "its capture waits under the guards' 2 s lock_timeout (control/guards.ts), and with that timeout dead the race ends the other way: the capture wins and no reconcile audit is written; it passed 2 of 2 on this setup on one machine, so the cause is an inference",
  ],
]);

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
