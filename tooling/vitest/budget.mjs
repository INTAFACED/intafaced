import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localWorkerHeap, localWorkers } from '../scripts/local-jobs.mjs';
import { RESULTS_ENV } from '../ci/test-results-reporter.mjs';
import { TimedShardSequencer } from './timed-shard.mjs';

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
const MOCKED_DIST_BY_PKG = Object.freeze({
  'apps/customer': ['ui/dist/lit', 'contracts/dist/sleep'],
  'services/svc-p2p': ['events/dist/'],
  'services/svc-pay': ['auth/dist/', 'contracts/dist/', 'service-kit/dist/'],
  'services/svc-quant': ['events/dist/'],
  'services/svc-ws': ['telemetry/dist/'],
});
const ALL_MOCKED_DIST = [...new Set(Object.values(MOCKED_DIST_BY_PKG).flat())];

export function workspaceExternalDeps(cwd = process.cwd()) {
  const rel = relative(REPO_ROOT, cwd).replace(/\\/g, '/');
  const skip = Object.hasOwn(MOCKED_DIST_BY_PKG, rel)
    ? MOCKED_DIST_BY_PKG[rel]
    : /^(?:apps|services|packages|tooling)\//.test(rel)
      ? []
      : ALL_MOCKED_DIST;
  const pat = skip.length
    ? new RegExp(`/packages/(?!(?:${skip.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))[^/]+/dist/`)
    : /\/packages\/[^/]+\/dist\//;
  return { server: { deps: { external: [pat, /\/node_modules\//] } } };
}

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

/** External: Node worker threads inherit NODE_OPTIONS heap limits without execArgv, so only add --max-old-space-size when forks are already required (Node 25+). */
export function workerExecArgv(version = process.versions.node, env = process.env) {
  const storage = nodeStorageOff(version).execArgv ?? [];
  return storage.length ? [...storage, ...localWorkerHeap(env)] : [];
}

const EXEC_ARGV = workerExecArgv();

/** External: Node refuses `--max-old-space-size` and `--no-experimental-webstorage` in worker threads (ERR_WORKER_INVALID_EXEC_ARGV). */
export function workerPool(budget = TEST_BUDGET) {
  return budget.execArgv?.length ? 'forks' : 'threads';
}

export const TEST_BUDGET = Object.freeze({
  testTimeout: 30_000,
  hookTimeout: 30_000,
  pool: workerPool({ execArgv: EXEC_ARGV }),
  ...localWorkers(),
  ...(EXEC_ARGV.length ? { execArgv: EXEC_ARGV } : {}),
  ...testResults(),
  globalSetup: [fileURLToPath(new URL('../scripts/ensure-built.mjs', import.meta.url))],
  ...workspaceExternalDeps(),
  sequence: { sequencer: TimedShardSequencer },
});
