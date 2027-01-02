// Whether a version of main passed what it has to, by GitHub's own record. The beta asks before it takes one (tooling/beta/beta-host.mjs),
// and a real server before it runs one (tooling/host/passed.mjs).
import { isMainRun } from './journey-verdict.mjs';
import { building } from './phase.mjs';

export const APP_REPO = 'INTAFACED/intafaced';

// What judges a version of main. From the launch the beta takes main's newest version that passed all of it, and a version
// that broke something waits for the one that puts it right (project-state#5207).
const [WALKS, CI] = ['real-app-journeys.yml', 'ci.yml'];
export const JUDGES = [WALKS, CI];

// Until the launch it waits for less (tooling/ci/phase.mjs, project-state decision PR #5549): the short walks on the very
// build it takes, and every check of CI. A red one of the long walks opens its own repair.
// The new front's always, and every other one the run has: the beta judges a version by the script of the one it serves, so
// a list of names here would wait for ever for a walk that left.
export const SHORT_WALK = 'Short walk (the new front)';
const isShortWalk = (j) => j.name.startsWith('Short walk (');
export const CI_FIRST = 'Affected tests'; // CI's other jobs exist once this one ended
export const CI_BUILD = 'Typecheck & build';
const PASSED = new Set(['success', 'skipped']);
const passedJob = (jobs, name) => jobs.some((j) => j.name === name && j.conclusion === 'success');
const FAILED = new Set(['failure', 'timed_out']);
const ENOUGH = {
  [WALKS]: (jobs) => passedJob(jobs, SHORT_WALK) && jobs.filter(isShortWalk).every((j) => j.conclusion === 'success'),
  [CI]: (jobs) => [CI_FIRST, CI_BUILD].every((name) => passedJob(jobs, name)) && jobs.every((j) => PASSED.has(j.conclusion)),
};

export const newestFirst = (runs) => [...runs].sort((a, b) => b.run_number - a.run_number);

/**
 * `runs`: each judge's runs on main, by its file. A judge's newest run on a version speaks for it. A journeys run in which a
 * machine sent no report never ends in success (its step "Red when a shard was red or sent no report"). `jobsOf`: a run's
 * jobs, of its newest attempt or of `every` one; null when they can't be read.
 */
export async function passedAll(sha, runs, { jobsOf = async () => null, early = building } = {}) {
  const short = String(sha).slice(0, 9);
  for (const judge of JUDGES) {
    const on = newestFirst(runs[judge]).filter((r) => r.head_sha === sha);
    const [run] = on;
    if (!run) return { ok: false, why: `${judge} has not run on ${short}` };
    // The short walks move money, so one that failed stays failed on this version, however often it runs again. A real server, and from the
    // launch the beta too, asks that of every job: a name doesn't say which of them tests money, and the next version isn't far.
    const whole = !early && run.conclusion === 'success';
    if (judge === WALKS || whole) {
      const tries = await Promise.all(on.map((r) => jobsOf(r, { every: true })));
      if (tries.includes(null)) return { ok: false, why: `whether anything failed before on ${short} is unread` };
      const lost = tries.flat().find((j) => (whole || isShortWalk(j)) && FAILED.has(j.conclusion));
      if (lost) return { ok: false, why: `${lost.name} failed on ${short}, and a later pass doesn't clear it` };
    }
    if (run.conclusion === 'success') continue;
    const jobs = early ? await jobsOf(run) : null;
    if (jobs && ENOUGH[judge](jobs)) continue;
    if (run.status !== 'completed') return { ok: false, why: `${judge} is still running on ${short}` };
    return { ok: false, why: `${judge} ended ${run.conclusion} on ${short} (run ${run.run_number})` };
  }
  return { ok: true, why: `${short} passed ${early ? 'its fast checks and the short walk' : 'everything'}` };
}

const actionsAt = (p) => `repos/${APP_REPO}/actions/${p}`;

// Which runs count as main's is the merge check's own rule.
export const ofMain = (answer) => answer.workflow_runs.filter((r) => isMainRun(r, APP_REPO));
export const mainRuns = (judge, more) => actionsAt(`workflows/${judge}/runs?branch=main&${more}`);
export const judgesOf = async (more, ask) =>
  Object.fromEntries(
    await Promise.all(JUDGES.map(async (judge) => [judge, ofMain((await ask(mainRuns(judge, more))) ?? { workflow_runs: [] })])),
  );

/** Reads a run's jobs, of which GitHub gives a hundred at a time. `ask` answers one page, or null. */
export function jobsBy(ask) {
  const asked = new Map();
  const list = (id, filter) => {
    const pages = async () => {
      const jobs = [];
      for (let page = 1; ; page++) {
        const got = await ask(actionsAt(`runs/${id}/jobs?filter=${filter}&per_page=100&page=${page}`));
        if (!got) return null;
        jobs.push(...got.jobs);
        if (!got.jobs.length || jobs.length >= got.total_count) return jobs;
      }
    };
    const key = `${filter} ${id}`;
    if (!asked.has(key)) asked.set(key, pages());
    return asked.get(key);
  };
  return async (run, { every = false } = {}) => {
    const latest = await list(run.id, 'latest');
    // Jobs that all belong to the first try have no earlier one to ask about.
    return !every || !latest || latest.every((j) => j.run_attempt === 1) ? latest : list(run.id, 'all');
  };
}
