/**
 * Reads a page's script coverage over its CDP session (journey.mjs readCoverage), giving up after `within` ms.
 *
 * Chromium answers Profiler.takePreciseCoverage on the page's own main thread, so a page whose script never yields (a
 * frozen renderer) never answers. Every close path reads coverage first (the test's context, a founder's console, the
 * browser, the journeyReach fixture), so an unbounded read there holds a timed-out step's teardown, and its whole shard,
 * until the shard's time limit. Resolves to the coverage result, or rejects with a `stuck` error once `within` ms pass
 * with no answer; the error's `asked` is the unanswered read, for `ranWhileStuck`.
 */
const COVERAGE_READ_MS = 15_000;

export async function takeCoverage(cdp, { within = COVERAGE_READ_MS } = {}) {
  const signal = AbortSignal.timeout(within);
  const asked = cdp.send('Profiler.takePreciseCoverage');
  const late = new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(Object.assign(new Error(`no coverage answer in ${within} ms`), { stuck: true, asked })), {
      once: true,
    });
  });
  const { result } = await Promise.race([asked, late]);
  return result;
}

/** How many of the busiest functions a frozen page is described by. */
const BUSIEST = 5;

/**
 * What a frozen page was running, in words for the run's log: its script is stopped, which lets the unanswered coverage
 * read (`asked`) answer, and the functions called most since the last read are named, so a loop stands out by its count.
 * A script that never stops means the page is frozen outside its own script. `where(url, offset)` names a function's
 * place in the source. The page's script is dead after this: the caller closes the page.
 */
export async function ranWhileStuck(cdp, asked, { where = (url, offset) => `${url}:${offset}`, within = 5_000 } = {}) {
  const signal = AbortSignal.timeout(within);
  const late = new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }));
  const answer = await Promise.race([
    Promise.all([asked, cdp.send('Runtime.terminateExecution')]).then(
      ([read]) => read.result,
      () => null,
    ),
    late,
  ]);
  if (!answer) return 'its script did not stop: frozen outside its own script, or closed';
  const busiest = answer
    .flatMap(({ url, functions }) =>
      functions.map((f) => ({ url, name: f.functionName || '(unnamed)', at: f.ranges[0].startOffset, count: f.ranges[0].count })),
    )
    .filter((f) => f.url && f.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, BUSIEST);
  return `its script was stopped; called most: ${busiest.map((f) => `${f.name} ${f.count}x (${where(f.url, f.at)})`).join(', ') || 'nothing counted'}`;
}
