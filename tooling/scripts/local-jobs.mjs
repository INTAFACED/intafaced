const LOCAL_JOBS = 'INTAFACED_LOCAL_JOBS';
const VITEST_MAX_WORKERS = 'VITEST_MAX_WORKERS';

export function localJobs(env = process.env) {
  const raw = env[LOCAL_JOBS];
  if (raw === undefined || raw === '') return null;
  if (!/^[1-9]\d*$/u.test(raw))
    throw new Error(`${LOCAL_JOBS} must be a whole number of at least 1, or unset; it is ${JSON.stringify(raw)}`);
  return Number(raw);
}

const LOCAL_WORKER_HEAP_MB = 1024;

export function localWorkerHeap(env = process.env) {
  if (localJobs(env) === null) return [];
  if (/(?:^|\s)--max[-_]old[-_]space[-_]size(?:=|\s)\d+/u.test(env.NODE_OPTIONS ?? '')) return [];
  return [`--max-old-space-size=${LOCAL_WORKER_HEAP_MB}`];
}

export function localWorkers(env = process.env) {
  const jobs = localJobs(env);
  if (jobs === null) return {};
  const explicit = env[VITEST_MAX_WORKERS];
  if (explicit !== undefined && explicit !== '' && /^[1-9]\d*$/u.test(explicit)) return { maxWorkers: Number(explicit) };
  return { maxWorkers: env.CI === 'true' ? jobs : 1 };
}

const NEXT_BUILD_ALLOCATOR = Object.freeze({ MIMALLOC_PURGE_DELAY: '0', MIMALLOC_ARENA_EAGER_COMMIT: '0' });

export function localNextBuild(env = process.env) {
  const jobs = localJobs(env);
  if (jobs === null) return { env: {}, experimental: {} };
  return {
    env: { TURBO_TASKS_AVAILABLE_PARALLELISM: env.TURBO_TASKS_AVAILABLE_PARALLELISM || String(jobs), ...NEXT_BUILD_ALLOCATOR },
    experimental: { turbopackFileSystemCacheForBuild: false, turbopackSourceMaps: false },
  };
}
