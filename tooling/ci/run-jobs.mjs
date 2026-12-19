// External: GitHub's jobs list answers 502 at about 10 s on a re-run run with per_page=100; per_page=30 stays under it (project-state#3258).

export const JOBS_PAGE = 30;
const MAX_PAGES = 20;

export function jobsPage(path, page) {
  if (/[?&](per_page|page)=/.test(path)) throw new Error(`runJobs: ${path} names its own page; give the path without it`);
  return `${path}${path.includes('?') ? '&' : '?'}per_page=${JOBS_PAGE}&page=${page}`;
}

function take(out, json) {
  if (!Array.isArray(json?.jobs)) return null;
  out.push(...json.jobs);
  return json.jobs.length < JOBS_PAGE || (Number.isSafeInteger(json.total_count) && out.length >= json.total_count);
}

export async function runJobs(path, getJson) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const last = take(out, await getJson(jobsPage(path, page)));
    if (last === null) return null;
    if (last) return out;
  }
  throw new Error(`${path}: more than ${MAX_PAGES * JOBS_PAGE} jobs, not whole`);
}

export async function runJobsUntil(path, getJson, stops) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const last = take(out, await getJson(jobsPage(path, page)));
    if (last === null) return null;
    if (last) return { jobs: out, whole: true };
    if (out.some(stops)) return { jobs: out, whole: false };
  }
  throw new Error(`${path}: more than ${MAX_PAGES * JOBS_PAGE} jobs, not whole`);
}

export function runJobsSync(path, getJson) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const last = take(out, getJson(jobsPage(path, page)));
    if (last === null) return null;
    if (last) return out;
  }
  throw new Error(`${path}: more than ${MAX_PAGES * JOBS_PAGE} jobs, not whole`);
}
