import { fileURLToPath } from 'node:url';
import { localWorkerHeap, localWorkers } from '../scripts/local-jobs.mjs';
import { RESULTS_ENV } from '../ci/test-results-reporter.mjs';
import { TimedShardSequencer } from './timed-shard.mjs';

/** External: Node 25+ enables Web Storage by default; without --localstorage-file its `localStorage` global shadows the DOM environment's. */
export function nodeStorageOff(version = process.versions.node) {
  return Number(version.split('.')[0]) >= 25 ? { execArgv: ['--no-experimental-webstorage'] } : {};
}

const RESULTS_REPORTER = fileURLToPath(new URL('../ci/test-results-reporter.mjs', import.meta.url));

/** External: naming any vitest reporter replaces its defaults. */
function testResults(env = process.env) {
  if (!env[RESULTS_ENV]) return {};
  return { reporters: ['default', ...(env.GITHUB_ACTIONS === 'true' ? ['github-actions'] : []), RESULTS_REPORTER] };
}

const EXEC_ARGV = [...(nodeStorageOff().execArgv ?? []), ...localWorkerHeap()];

export const TEST_BUDGET = Object.freeze({
  testTimeout: 30_000,
  hookTimeout: 30_000,
  ...localWorkers(),
  ...(EXEC_ARGV.length ? { execArgv: EXEC_ARGV } : {}),
  ...testResults(),
  sequence: { sequencer: TimedShardSequencer },
});

/** External: Node refuses `--max-old-space-size` and `--no-experimental-webstorage` in worker threads (ERR_WORKER_INVALID_EXEC_ARGV). */
export function workerPool(budget = TEST_BUDGET) {
  return budget.execArgv?.length ? 'forks' : 'threads';
}
