/**
 * Reads a page's script coverage over its CDP session (journey.mjs readCoverage), giving up after `within` ms.
 *
 * Chromium answers Profiler.takePreciseCoverage on the page's own main thread, so a page whose script never yields (a
 * frozen renderer) never answers. Every close path reads coverage first (the test's context, a founder's console, the
 * browser, the journeyReach fixture), so an unbounded read there holds a timed-out step's teardown, and its whole shard,
 * until the shard's time limit. Resolves to the coverage result, or rejects with a `stuck` error once `within` ms pass
 * with no answer.
 */
const COVERAGE_READ_MS = 15_000;

export async function takeCoverage(cdp, { within = COVERAGE_READ_MS } = {}) {
  const signal = AbortSignal.timeout(within);
  const late = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error(`no coverage answer in ${within} ms`), { stuck: true })), {
      once: true,
    });
  });
  const { result } = await Promise.race([cdp.send('Profiler.takePreciseCoverage'), late]);
  return result;
}
