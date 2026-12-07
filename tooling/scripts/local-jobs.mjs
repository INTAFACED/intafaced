// How many jobs one local check may run at once, from the one setting a shared machine sets: INTAFACED_LOCAL_JOBS.
//
// Unset (CI, one person's machine), every tool keeps its own default and runs as fast as the machine allows. Set, it
// bounds every vitest run, which otherwise sizes itself to the whole machine, so builders sharing one box don't each take
// all of it (project-state#3420: three memory fills on 20 Nov): its maxWorkers and each worker's heap
// (localWorkerHeap, project-state#4417), through the shared TEST_BUDGET that
// every package spreads, and the Customer app's config; and the console's `next build` (localNextBuild). (It bounded
// rust:check until 22 Nov, when it moved to CI only.) It bounds the pre-push typecheck of the changed packages too
// (pre-push-changed.mjs: turbo's --concurrency, project-state#4355).
// turbo.json passes it through to the tasks turbo starts.
const LOCAL_JOBS = 'INTAFACED_LOCAL_JOBS';

/** The bound, a whole number of at least 1, or null when unset. Anything else throws, naming the setting. */
export function localJobs(env = process.env) {
  const raw = env[LOCAL_JOBS];
  if (raw === undefined || raw === '') return null;
  if (!/^[1-9]\d*$/u.test(raw))
    throw new Error(`${LOCAL_JOBS} must be a whole number of at least 1, or unset; it is ${JSON.stringify(raw)}`);
  return Number(raw);
}

/**
 * The old-space heap, in MB, each vitest worker may grow to on a shared machine. Unbounded, V8 sizes a worker's heap to
 * the machine (about 4 GB on the box) and keeps the garbage of the heaviest files until it nears that: on 5 Dec a
 * builder's vitest worker held 1.87 GB on the box (project-state#4417, the 1.5 GB bar of #3674). Bounded, V8 collects
 * sooner: the two heaviest Customer files (the perps desk's frame and layouts render tests) peak at 1.07 GB unbounded
 * and 0.81 GB at 768 MB, with the same tests passing. Every Customer file's heap stays under 760 MB.
 */
const LOCAL_WORKER_HEAP_MB = 1024;

/** The worker heap bound as node flags: `--max-old-space-size` when set, else none. */
export function localWorkerHeap(env = process.env) {
  return localJobs(env) === null ? [] : [`--max-old-space-size=${LOCAL_WORKER_HEAP_MB}`];
}

/** vitest's part of the bound: `{ maxWorkers }` when set, else nothing (vitest's own default). */
export function localWorkers(env = process.env) {
  const jobs = localJobs(env);
  return jobs === null ? {} : { maxWorkers: jobs };
}

/**
 * The console's `next build` part (apps/admin/next.config.mjs), for a production build only. When set: Turbopack's task
 * threads are bounded by it (TURBO_TASKS_AVAILABLE_PARALLELISM; unbounded, one per core), and the build writes neither
 * its filesystem cache nor source maps, which nothing on a shared machine reads. On a 16-core box with the bound at 2,
 * from a cold `.next`, the build process peaked at 2.59 GB with neither and 1.59 GB with both. Unset
 * (CI, the image), the build is Next's default. A thread count already in the environment is kept.
 *
 * Turbopack's allocator (mimalloc, inside next-swc) also hands freed memory back to the system at once
 * (NEXT_BUILD_ALLOCATOR): by default it keeps freed pages for a while and commits its arenas up front, which the build
 * process holds as resident memory it no longer uses. On the box (7 Dec 2026, Next 16.4.6, cold `.next`, bound at 2),
 * `pnpm --filter admin build` peaked at 1,650,560 and 1,657,164 KB max RSS (whole build 1.92 to 1.94 GiB) without it and
 * 1,510,124 to 1,535,060 KB (1.45 to 1.47 GiB) with it (INTAFACED/project-state#3674). The allocator never changes what
 * is built; it is set into the environment before Turbopack starts, which reads it once.
 */
const NEXT_BUILD_ALLOCATOR = Object.freeze({ MIMALLOC_PURGE_DELAY: '0', MIMALLOC_ARENA_EAGER_COMMIT: '0' });

export function localNextBuild(env = process.env) {
  const jobs = localJobs(env);
  if (jobs === null) return { env: {}, experimental: {} };
  return {
    env: { TURBO_TASKS_AVAILABLE_PARALLELISM: env.TURBO_TASKS_AVAILABLE_PARALLELISM || String(jobs), ...NEXT_BUILD_ALLOCATOR },
    experimental: { turbopackFileSystemCacheForBuild: false, turbopackSourceMaps: false },
  };
}
