// The one budget every package's vitest run gets: 30 s a test, 30 s a hook, and on a shared machine at most
// INTAFACED_LOCAL_JOBS workers, each with a bounded heap (tooling/scripts/local-jobs.mjs; unset, vitest's own default).
//
// vitest's defaults (5 s a test, 10 s a hook) are shorter than a schema reset or a seed on a loaded CI runner. Each
// package used to copy its own budget into its own config, and the ones that never did went red for it: svc-pay's
// Postgres setup hit the 10 s hook limit (#7659, #8605), svc-agents' runtime and edge tests the 5 s test limit (#8213,
// #8218), venue-sim's simulator tests (#8217) and svc-p2p's escrow suite (#7158, #8309) the same, each failing on one
// run and passing on its re-run. A timed-out hook keeps running under the next test, so one stall can cost two reds
// (svc-p2p, #8309). No assertion changes with this budget: it is only how long vitest waits.
//
// Every vitest config spreads it (`test: { ...TEST_BUDGET, ... }`); tooling/vitest/budget.test.mjs fails a package whose
// tests run on vitest without it. A package that needs longer says so after the spread, as tooling/pay-sim does.
import { fileURLToPath } from 'node:url';
import { localWorkerHeap, localWorkers } from '../scripts/local-jobs.mjs';
import { RESULTS_ENV } from '../ci/test-results-reporter.mjs';
import { TimedShardSequencer } from './timed-shard.mjs';

/**
 * Node's own Web Storage off in the test workers on Node 25 and later, where it is on by default: with no
 * --localstorage-file its global `localStorage` is undefined, it stands in place of the DOM environment's (happy-dom,
 * jsdom), and every test that reads storage fails. On Node 26 the Customer render records failed 203 of 204 at
 * `localStorage.clear()` and the pre-push hook refused every push until the builder set
 * NODE_OPTIONS=--no-experimental-webstorage by hand (PR #9819, 23 Nov; #10218 the first time). CI runs Node 22
 * (.node-version), where it is off already: there this is nothing, and CI's runs are unchanged.
 */
export function nodeStorageOff(version = process.versions.node) {
  return Number(version.split('.')[0]) >= 25 ? { execArgv: ['--no-experimental-webstorage'] } : {};
}

const RESULTS_REPORTER = fileURLToPath(new URL('../ci/test-results-reporter.mjs', import.meta.url));

/**
 * When CI's Tests job asks for them (INTAFACED_TEST_RESULTS, a folder), vitest's own reporters plus the one that writes
 * what the run failed as data (tooling/ci/test-results-reporter.mjs; the Tests job's verdict, tooling/ci/base-failures.mjs,
 * reads it). Naming any reporter replaces vitest's defaults, so they are named too, as vitest picks them: `default`, and
 * `github-actions` on GitHub's runners. Unset, nothing: vitest picks its own.
 */
function testResults(env = process.env) {
  if (!env[RESULTS_ENV]) return {};
  return { reporters: ['default', ...(env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []), RESULTS_REPORTER] };
}

// The workers' node flags, each part's together: two spreads of `execArgv` would keep only the last.
const EXEC_ARGV = [...(nodeStorageOff().execArgv ?? []), ...localWorkerHeap()];

export const TEST_BUDGET = Object.freeze({
  testTimeout: 30_000,
  hookTimeout: 30_000,
  ...localWorkers(),
  ...(EXEC_ARGV.length ? { execArgv: EXEC_ARGV } : {}),
  ...testResults(),
  // A `--shard=<k>/<m>` run (CI's pieces of a slow package) splits the files by their measured seconds, not their count
  // (tooling/vitest/timed-shard.mjs). Without --shard it changes nothing.
  sequence: { sequencer: TimedShardSequencer },
});

/**
 * The pool a config that prefers worker threads may use: threads only when the workers take no node flags. Node refuses
 * a worker thread `--max-old-space-size` (and `--no-experimental-webstorage`): ERR_WORKER_INVALID_EXEC_ARGV, no test
 * file runs. apps/customer moved to threads (#14459) while a shared machine bounds each worker's heap
 * (INTAFACED_LOCAL_JOBS), so every Customer test failed there and the pre-push hook refused every push touching it
 * (#14481). With flags, processes, which take them; with none (CI on Node 22), threads, as before.
 */
export function workerPool(budget = TEST_BUDGET) {
  return budget.execArgv?.length ? 'forks' : 'threads';
}
