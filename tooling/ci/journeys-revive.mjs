#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { runJobs } from './run-jobs.mjs';
import { downloadReport, isMainRun, JOURNEYS_FILE, RED_SUMMARY } from './journey-verdict.mjs';
import { AUTO_REVERT_BRANCH, JOURNEY_TEST, journeyOf } from './journey-seal.mjs';
import { REBASE_QUERY } from './journeys-revert.mjs';
import { carriedHeads } from './journey-carry.mjs';
import { budgetSpentUntil, refusalDetail } from './refusal.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { isEntry } from '../scripts/is-entry.mjs';

export const MAX_ATTEMPT = 5;
export const WAIT_MINUTES = { 1: 30, 2: 60, 3: 120, 4: 240 };
export const WINDOW_HOURS = 24;
export const REPORT_BYTES = 64 * 1024;

export const ISSUE_LABELS = ['regression'];

export const issueTitle = (run) => `Journeys run on main has no report: run ${run.run_number}`;

export function candidates(runs, { repo, now }) {
  const since = now - WINDOW_HOURS * 3600_000;
  const mainRuns = runs.filter((r) => isMainRun(r, repo));
  const latestGreen = mainRuns
    .filter((r) => r.status === 'completed' && r.conclusion === 'success' && Number.isFinite(r.run_number))
    .reduce((max, r) => Math.max(max, r.run_number), -1);
  return mainRuns
    .filter((r) => r.status === 'completed' && !['cancelled', 'skipped', 'success'].includes(r.conclusion))
    .filter((r) => Date.parse(r.created_at) >= since)
    .filter((r) => latestGreen < 0 || r.run_number > latestGreen)
    .sort((a, b) => a.run_number - b.run_number);
}

export function decide(run, now) {
  const attempt = Number(run.run_attempt || 1);
  if (attempt >= MAX_ATTEMPT) return 'name';
  const endedAgo = (now - Date.parse(run.updated_at)) / 60_000;
  return endedAgo >= WAIT_MINUTES[attempt] ? 'rerun' : 'wait';
}

export function issueBody(run, repo) {
  return [
    `Real-app journeys [run ${run.run_number}](https://github.com/${repo}/actions/runs/${run.id}) on main (\`${String(run.head_sha).slice(0, 10)}\`) has no \`report.json\` after ${run.run_attempt} attempts, the last ending ${run.updated_at}.`,
    '',
    'Until it has one, every pull request\'s journeys verdict fails closed on it ("the pass history couldn\'t be read"; tooling/ci/journey-verdict.mjs). Main trust re-ran its failed jobs with growing waits (tooling/ci/journeys-revive.mjs) and stops here.',
    '',
    "Next: read why its shards died before their tests. When the cause is gone, re-run the run's failed jobs; a run that can never report is settled only by rewriting the baseline from a newer run (docs/runbooks/regression-issue-state.md).",
  ].join('\n');
}

export async function tick({ repo, now, io, lazy = false }) {
  const out = [];
  for (const run of candidates(await io.listRuns(), { repo, now })) {
    if (lazy && decide(run, now) === 'wait') continue;
    if (lazy && (await io.reportLikely(run))) continue;
    if (await io.hasReport(run)) continue;
    const action = decide(run, now);
    const name = `run ${run.run_number} (${run.id}) attempt ${run.run_attempt}`;
    if (action === 'wait') {
      out.push(`${name}: no report, waiting ${WAIT_MINUTES[run.run_attempt]} min after it ended`);
      continue;
    }
    let why = 'after its last try';
    if (action === 'rerun') {
      const r = await io.rerun(run);
      if (r.ok) {
        out.push(`${name}: no report, re-run of failed jobs requested`);
        continue;
      }
      why = `and GitHub did not take its re-run (${r.status})`;
    }
    if (await io.openIssue(issueTitle(run))) out.push(`${name}: no report ${why}, issue already open`);
    else {
      await io.createIssue(issueTitle(run), issueBody(run, repo));
      out.push(`${name}: no report ${why}, issue opened`);
    }
  }
  return out;
}

export const PR_MAX_ATTEMPT = 3;
export const JUDGE_JOB = 'Real-app journeys';
export const JUDGE_STEP = 'Verdict against the list of steps not built yet';
export const MAIN_INPUTS = [
  /^the pass history couldn't be read: /,
  /^the baseline's named run .* report couldn't be read: /,
  /^the last run on main's set-aside list couldn't be read: /,
];
export const REFUSED_TITLE = 'Journeys re-runs stopped: GitHub refused a request';

export function verdictReds(log) {
  const lines = String(log)
    .split('\n')
    .map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, '').replace(/\r$/, ''));
  const at = lines.findLastIndex((l) => RED_SUMMARY.test(l));
  if (at < 0) return null;
  const n = Number(lines[at].match(RED_SUMMARY)[1]);
  const rows = [];
  for (const l of lines.slice(at + 1)) {
    if (l.startsWith('- ')) rows.push(l.slice(2));
    else if (l.trim() === '' && rows.length === 0) continue;
    else break;
  }
  return rows.length === n ? rows : null;
}

export function mainInputOnly(rows) {
  if (!rows?.length) return null;
  const ids = new Set();
  const named = new Set();
  let rateLimited = false;
  for (const row of rows) {
    const m = row.match(/^\(input\) \(money\): (.*)$/);
    if (!m || !MAIN_INPUTS.some((re) => re.test(m[1]))) return null;
    for (const id of m[1].matchAll(/\b(\d{9,})\b/g)) ids.add(Number(id[1]));
    const n = m[1].match(/^the baseline's named run \S+ \((\d{9,})\)/);
    if (n) named.add(Number(n[1]));
    if (/rate limit/i.test(m[1])) rateLimited = true;
  }
  return { runIds: [...ids], namedIds: [...named], rateLimited };
}

export async function mainBack({ repo, io }) {
  const runs = await io.listRuns();
  const going = runs.filter((r) => isMainRun(r, repo) && r.status !== 'completed' && Number(r.run_attempt) > 1);
  if (going.length) return { back: false, why: `main run ${going[0].run_number}'s re-run is still going`, runs };
  return { back: true, runs };
}

export const VERDICT_CALLS = 400;

export function prCandidates(runs, { repo, now }) {
  const since = now - WINDOW_HOURS * 3600_000;
  return runs
    .filter((r) => r.event === 'pull_request' && r.head_repository?.full_name === repo)
    .filter((r) => r.status === 'completed' && r.conclusion === 'failure')
    .filter((r) => Date.parse(r.created_at) >= since)
    .filter((r) => Number(r.run_attempt || 1) < PR_MAX_ATTEMPT)
    .sort((a, b) => a.run_number - b.run_number);
}

export function ownRed(jobs) {
  const red = jobs.filter((j) => !['success', 'skipped', 'neutral'].includes(j.conclusion));
  if (red.length !== 1 || red[0].name !== JUDGE_JOB) return `red jobs: ${red.map((j) => j.name).join(', ') || 'none'}`;
  const steps = (red[0].steps ?? []).filter((s) => !['success', 'skipped', 'neutral'].includes(s.conclusion));
  if (steps.length !== 1 || steps[0].name !== JUDGE_STEP) return `red steps: ${steps.map((s) => s.name).join(', ') || 'none'}`;
  return null;
}

export async function prTick({ repo, now, io }) {
  const out = [];
  let back = null;
  let open = null;
  for (const run of prCandidates(await io.listPrRuns(), { repo, now })) {
    const name = `pull request run ${run.run_number} (${run.id}) attempt ${run.run_attempt}`;
    const n = run.pull_requests?.[0]?.number;
    if (!n) continue;
    open ??= new Map((await io.openPulls()).map((p) => [p.number, p]));
    const pr = open.get(n);
    if (!pr || pr.state !== 'open' || pr.draft || pr.head?.sha !== run.head_sha) continue;
    const newer = (await io.headRuns(run.head_sha)).some((r) => r.run_number > run.run_number);
    if (newer) continue;
    const jobs = await io.jobs(run);
    const own = ownRed(jobs);
    if (own) {
      out.push(`${name} (#${n}): its own red (${own}), left red`);
      continue;
    }
    const rows = verdictReds(await io.jobLog(jobs.find((j) => j.name === JUDGE_JOB)));
    const input = mainInputOnly(rows);
    if (!input) {
      out.push(`${name} (#${n}): its own red (${rows ? rows.join(' | ').slice(0, 300) : 'no verdict summary in the log'}), left red`);
      continue;
    }
    back ??= await mainBack({ repo, now, io });
    let missing = null;
    for (const id of input.namedIds) if (!(await io.hasReport({ id }))) missing ??= `run ${id} has no report yet`;
    for (const id of input.runIds) {
      const r = back.runs.find((x) => x.id === id);
      if (r && r.status !== 'completed') missing ??= `run ${r.run_number} is still going`;
    }
    if (!missing && input.rateLimited) {
      const b = await io.budget();
      if (b.remaining < VERDICT_CALLS)
        missing = `the API budget has ${b.remaining} of ${b.limit} calls left, under ${VERDICT_CALLS}, until ${new Date(b.reset * 1000).toISOString()}`;
    }
    if (!back.back || missing) {
      out.push(`${name} (#${n}): red only on main's inputs, waiting (${back.back ? missing : back.why})`);
      continue;
    }
    const r = await io.rerun(run);
    out.push(
      `${name} (#${n}): red only on main's inputs, main is back, ${r.ok ? 're-run of failed jobs requested' : `GitHub did not take its re-run (${r.status})`}`,
    );
  }
  return out;
}

export const HELD_MAIN_RUNS = 12;
export const rowStep = (row) => /^(J-[A-Za-z0-9-]+#\d+[a-z]?)(?: \(money\))?: /.exec(String(row))?.[1] ?? null;

export async function mainSteps({ repo, now, io }) {
  const since = now - WINDOW_HOURS * 3600_000;
  const done = (await io.listRuns())
    .filter((r) => isMainRun(r, repo) && r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion))
    .filter((r) => Date.parse(r.created_at) >= since)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_number - a.run_number);
  if (!done.length) return null;
  const stepsOf = async (r) => {
    const jobs = await io.jobs(r);
    const judge = jobs.find((j) => j.name === JUDGE_JOB);
    const rows = judge ? verdictReds(await io.jobLog(judge)) : null;
    if (!rows || rows.some((x) => !rowStep(x))) return null;
    return new Set(rows.map(rowStep));
  };
  const newest = done[0];
  const nowSteps = await stepsOf(newest);
  if (!nowSteps) return null;
  const before = new Set();
  for (const r of done
    .slice(1)
    .filter((x) => x.conclusion !== 'success')
    .slice(0, HELD_MAIN_RUNS))
    for (const s of (await stepsOf(r)) ?? []) before.add(s);
  return { newest, now: nowSteps, before };
}

export function heldOnly({ repo, pr, run, jobs, rows, main, changed = null, carried = [] }) {
  if (pr.state !== 'open' || pr.draft || !pr.auto_merge || pr.head?.repo?.full_name !== repo)
    return { why: 'not an open armed pull request of this repository' };
  const onHead = run?.head_sha === pr.head?.sha || carried.includes(run?.head_sha);
  if (!run || !onHead || run.status !== 'completed' || run.conclusion !== 'failure')
    return { why: 'its head has no finished red journeys run' };
  const own = ownRed(jobs);
  if (own) return { why: `its own red (${own})` };
  if (!rows?.length) return { why: 'its own red (no verdict summary in the log)' };
  if (!main) return { why: "main's newest run has no readable verdict" };
  if (Date.parse(run.created_at) >= Date.parse(main.newest.created_at))
    return { why: `its run started after main's newest run ${main.newest.run_number}` };
  const steps = rows.map(rowStep);
  const mains = (s) => main.before.has(s) || Boolean(changed?.has(journeyOf(s)));
  const own2 = rows.filter((_, i) => !steps[i] || !mains(steps[i]));
  if (own2.length && changed === null && steps.every(Boolean))
    return { why: `its own red (${own2.join(' | ').slice(0, 200)})`, needs: [...new Set(own2.map((r) => journeyOf(rowStep(r))))].sort() };
  if (own2.length) return { why: `its own red (${own2.join(' | ').slice(0, 200)})` };
  const still = steps.filter((s) => main.now.has(s));
  if (still.length) return { why: `held by ${still.join(', ')}, still red on main's newest run ${main.newest.run_number}` };
  const fixed = [...new Set(steps.filter((s) => !main.before.has(s)).map(journeyOf))];
  return {
    held: true,
    why: `red only on ${steps.join(', ')}, which main's newest run ${main.newest.run_number} is no longer red on${fixed.length ? ` (main changed the test of ${fixed.join(', ')} since this head)` : ''}`,
  };
}

export async function heldTick({ repo, now, io }) {
  const out = [];
  let main;
  const pulls = await io.openPulls();
  const armed = (pr) => !pr.draft && pr.auto_merge && pr.head?.repo?.full_name === repo && !heldLabel(pr);
  const listed = await runsOnHeads(
    io,
    JOURNEYS_FILE,
    pulls.filter(armed).map((pr) => pr.head.sha),
  );
  for (const pr of pulls) {
    if (pr.draft || !pr.auto_merge || pr.head?.repo?.full_name !== repo) continue;
    const label = heldLabel(pr);
    if (label) {
      out.push(`#${pr.number}: labelled ${label}, left as it is`);
      continue;
    }
    const runs = [...(listed.get(pr.head.sha) ?? (await io.headRuns(pr.head.sha)))].sort((a, b) => b.run_number - a.run_number);
    let run = runs[0];
    let carried = [];
    if (run?.status === 'completed' && GREEN.includes(run.conclusion) && (await io.sealRed(pr.head.sha)))
      ({ run, carried } = await carriedRed(pr, io));
    if (!run || run.status !== 'completed' || run.conclusion !== 'failure') continue;
    const jobs = await io.jobs(run);
    if (ownRed(jobs)) continue;
    const rows = verdictReds(await io.jobLog(jobs.find((j) => j.name === JUDGE_JOB)));
    if (main === undefined) main = await mainSteps({ repo, now, io });
    if (main === null) return [...out, "main's newest journeys run has no readable verdict: nothing moved"];
    let verdict = heldOnly({ repo, pr, run, jobs, rows, main, carried });
    if (verdict.needs?.length) {
      let changed = new Set();
      try {
        changed = await io.testsChangedSince(pr.head.sha, main.newest.head_sha, verdict.needs);
      } catch (e) {
        if (isRefusal(e)) throw e;
      }
      verdict = heldOnly({ repo, pr, run, jobs, rows, main, changed, carried });
    }
    const { held, why } = verdict;
    if (!held) {
      out.push(`#${pr.number}: run ${run.run_number}: ${why}, left as it is`);
      continue;
    }
    out.push(await freshHead(pr, `#${pr.number}: run ${run.run_number} ${why}`, io));
  }
  return out;
}

export async function carriedRed(pr, io) {
  let refused = null;
  const noting =
    (read) =>
    async (...args) => {
      try {
        return await read(...args);
      } catch (e) {
        if (isRefusal(e)) refused ??= e;
        throw e;
      }
    };
  let heads;
  try {
    ({ heads } = await carriedHeads({
      head: pr.head.sha,
      commits: await io.prCommits(pr.number),
      compare: noting(io.compare),
      text: noting(io.blobText),
    }));
  } catch (e) {
    if (isRefusal(e)) throw e;
    return { run: null, carried: [] };
  }
  if (refused) throw refused;
  for (const sha of heads) {
    const runs = [...((await io.headRuns(sha)) ?? [])]
      .filter((r) => r.event === 'pull_request')
      .sort((a, b) => b.run_number - a.run_number);
    const run = runs.find((r) => r.status === 'completed' && !['cancelled', 'skipped'].includes(r.conclusion));
    if (run) return { run: run.conclusion === 'failure' ? run : null, carried: heads };
  }
  return { run: null, carried: heads };
}

async function freshHead(pr, said, io) {
  // External: A pull request that conflicts with main can't be updated by GitHub (422): only its builder can merge main.
  const now2 = await io.pull(pr.number);
  if (now2?.mergeable === false) return `${said}; it conflicts with main, so GitHub can't update it: its builder merges main`;
  if (AUTO_REVERT_BRANCH.test(String(pr.head?.ref ?? ''))) {
    const r = await io.rebaseBranch(pr);
    return `${said}; ${r.ok ? 'rebased onto main, still its one revert commit, a fresh head' : notUpdated(r)}`;
  }
  const r = await io.updateBranch(pr);
  return `${said}; ${r.ok ? 'branch updated from main, a fresh head' : notUpdated(r)}`;
}

export const HELD_CHECKS = [
  {
    workflow: 'Customer Money browser checks',
    file: 'customer-money-browser.yml',
    job: 'Money browser checks',
    parts: ['Money rooms (${{ matrix.part }}/4)', 'Perp desk frame (${{ matrix.shard }}/5)'],
    timeouts: true,
  },
  { workflow: 'CI', file: 'ci.yml', reds: (jobs) => failedTestFiles(jobs) },
];
export const RECOVERY_HOURS = 6;
export const SEAL_WORKFLOW = 'CI merge seal';
const GREEN = ['success', 'skipped', 'neutral'];

export function timedOut(job, minutes) {
  if (!minutes || job?.conclusion !== 'cancelled' || !job.started_at || !job.completed_at) return false;
  return Date.parse(job.completed_at) - Date.parse(job.started_at) >= minutes * 60_000;
}

const mayHaveTimedOut = (run, minutes) =>
  Boolean(minutes) &&
  run.conclusion === 'cancelled' &&
  Date.parse(run.updated_at) - Date.parse(run.run_started_at ?? run.created_at) >= minutes * 60_000;

export function jobLimitMinutes(yaml, job) {
  const at = yaml.search(new RegExp(`^( +)name: ${job.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  if (at < 0) return null;
  const indent = /^( +)/.exec(yaml.slice(at))[1];
  const rest = yaml.slice(at).split('\n').slice(1);
  for (const line of rest) {
    if (line.trim() && !line.startsWith(indent)) break;
    const m = new RegExp(`^${indent}timeout-minutes: (\\d+)`).exec(line);
    if (m) return Number(m[1]);
  }
  return null;
}

export function checkLimitMinutes(check) {
  if (!check.timeouts) return null;
  const yaml = readFileSync(new URL(`../../.github/workflows/${check.file}`, import.meta.url), 'utf8');
  const limits = (check.parts ?? [check.job]).map((name) => jobLimitMinutes(yaml, name)).filter((m) => m !== null);
  return limits.length ? Math.min(...limits) : null;
}

export function isCheckJob(name, job, parts = []) {
  if (name === job) return true;
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return parts.some((p) =>
    new RegExp(
      `^${p
        .split(/\$\{\{[^}]*\}\}/)
        .map(esc)
        .join('.+')}$`,
    ).test(String(name)),
  );
}

export function failedStepsOf(jobs, job, minutes = null, parts = []) {
  const red = jobs.filter((j) => !GREEN.includes(j.conclusion));
  if (red.some((j) => !isCheckJob(j.name, job, parts))) return null;
  return red.flatMap((j) =>
    (j.steps ?? []).filter((s) => s.conclusion === 'failure' || (s.conclusion === 'cancelled' && timedOut(j, minutes))).map((s) => s.name),
  );
}

const CI_TESTS = /^Tests(?: a year ahead)? \((.+)\)$/;
const CI_ROLLUP = 'CI jobs';
const FAIL_FILE = /\bFAIL\s+(\S+\.[cm]?[jt]sx?)(?=\s|$)/g;

export function failedTestFiles(jobs) {
  const red = jobs.filter((j) => !GREEN.includes(j.conclusion) && j.name !== CI_ROLLUP);
  if (red.some((j) => !CI_TESTS.test(j.name))) return null;
  const files = new Set();
  for (const j of red) {
    const shard = CI_TESTS.exec(j.name)[1];
    if (j.name.startsWith('Tests a year ahead ')) {
      if (!red.some((t) => t.name === `Tests (${shard})`)) return null;
      continue;
    }
    const named = (j.steps ?? [])
      .filter((s) => s.name.startsWith('Failing: '))
      .flatMap((s) => [...s.name.matchAll(FAIL_FILE)].map((m) => m[1].replace(/^\.\//, '')));
    if (!named.length) return null;
    for (const f of named) files.add(f);
  }
  return [...files].sort();
}

const redsOf = (check, jobs, minutes) => (check.reds ? check.reds(jobs) : failedStepsOf(jobs, check.job, minutes, check.parts));

export async function mainRecovery({ repo, now, runs, io, check, minutes = null }) {
  const since = now - WINDOW_HOURS * 3600_000;
  const done = runs
    .filter((r) => isMainRun(r, repo) && r.status === 'completed' && r.conclusion !== 'skipped')
    .filter((r) => r.conclusion !== 'cancelled' || mayHaveTimedOut(r, minutes))
    .filter((r) => Date.parse(r.created_at) >= since)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_number - a.run_number);
  const read = new Map();
  const jobsOf = async (r) => (read.has(r.id) ? read.get(r.id) : (read.set(r.id, await io.jobs(r)), read.get(r.id)));
  const verdict = async (r) =>
    r.conclusion !== 'cancelled'
      ? r.conclusion
      : (await jobsOf(r)).some((j) => isCheckJob(j.name, check.job, check.parts) && timedOut(j, minutes))
        ? 'failure'
        : null;
  const seen = [];
  let at = 0;
  for (; at < done.length; at++) {
    const v = await verdict(done[at]);
    if (v === null) continue;
    seen.push(done[at]);
    if (v !== 'success') break;
  }
  if (at >= done.length || seen.length < 2) return null;
  const recovered = seen[seen.length - 2];
  const steps = new Set();
  if (now - Date.parse(recovered.created_at) > RECOVERY_HOURS * 3600_000) return { recovered, steps };
  for (const r of done.slice(at)) {
    const v = await verdict(r);
    if (v === null) continue;
    if (v === 'success') break;
    for (const s of redsOf(check, await jobsOf(r), minutes) ?? []) steps.add(s);
  }
  return { recovered, steps };
}

export async function heldChecksTick({ repo, now, io, check = HELD_CHECKS[0] }) {
  const out = [];
  const minutes = checkLimitMinutes(check);
  const main = await mainRecovery({ repo, now, runs: await io.checkRuns(check.file), io, check, minutes });
  if (!main) return [`main's newest ${check.workflow} run is not green, or none was red in the window: nothing read`];
  if (now - Date.parse(main.recovered.created_at) > RECOVERY_HOURS * 3600_000)
    return [`main recovered in run ${main.recovered.run_number}, over ${RECOVERY_HOURS} h ago: nothing read`];
  const pulls = await io.openPulls();
  const armed = (pr) => !pr.draft && pr.auto_merge && pr.head?.repo?.full_name === repo && pr.base?.ref === 'main' && !heldLabel(pr);
  const checkKey = `.github/workflows/${check.file} pull_request`;
  const listed = await runsOnHeads(
    io,
    check.file,
    pulls.filter(armed).map((pr) => pr.head.sha),
    'pull_request',
  );
  for (const pr of pulls) {
    // External: GitHub's update merges the pull request's own base: only one into main is brought onto main.
    if (pr.draft || !pr.auto_merge || pr.head?.repo?.full_name !== repo || pr.base?.ref !== 'main') continue;
    const label = heldLabel(pr);
    if (label) {
      out.push(`#${pr.number}: labelled ${label}, left as it is`);
      continue;
    }
    const seen = listed.get(pr.head.sha);
    if (seen) {
      const own = newestByKey(seen).get(checkKey);
      if (!own || own.status !== 'completed' || !(own.conclusion === 'failure' || mayHaveTimedOut(own, minutes))) continue;
    }
    const newest = newestByKey(await io.allHeadRuns(pr.head.sha));
    const run = newest.get(checkKey);
    if (!run || run.status !== 'completed' || !(run.conclusion === 'failure' || mayHaveTimedOut(run, minutes))) continue;
    const said = `#${pr.number}: ${check.workflow} run ${run.run_number}`;
    const others = [...newest.values()].filter(
      (r) =>
        r !== run && !(r.name === SEAL_WORKFLOW && r.status === 'completed') && (r.status !== 'completed' || !GREEN.includes(r.conclusion)),
    );
    if (others.length) {
      out.push(
        `${said}: ${others.map((r) => `${r.name} ${r.status === 'completed' ? r.conclusion : r.status}`).join(', ')} on its head too, left as it is`,
      );
      continue;
    }
    const steps = redsOf(check, await io.jobs(run), minutes);
    if (run.conclusion === 'cancelled' && !steps?.length) continue;
    if (!steps?.length) {
      out.push(
        `${said}: its own red (${steps ? 'no failed step' : check.reds ? 'another job, or a red no failing test file explains' : 'another job'}), left as it is`,
      );
      continue;
    }
    if (Date.parse(run.created_at) >= Date.parse(main.recovered.created_at)) {
      out.push(`${said}: started after main recovered in run ${main.recovered.run_number}, left as it is`);
      continue;
    }
    const own = steps.filter((s) => !main.steps.has(s));
    if (own.length) {
      out.push(`${said}: its own red (${own.join(', ')}), left as it is`);
      continue;
    }
    if (await io.contains(main.recovered.head_sha, pr.head.sha)) {
      out.push(`${said}: its head already holds main's recovery in run ${main.recovered.run_number}, left as it is`);
      continue;
    }
    out.push(
      await freshHead(pr, `${said} red only on ${steps.join(', ')}, which main was red on until run ${main.recovered.run_number}`, io),
    );
  }
  return out;
}

export const HELD_LABELS = ['blocked', 'parked', 'factory-fix'];
const heldLabel = (pr) => (pr.labels ?? []).map((l) => l?.name ?? l).find((l) => HELD_LABELS.includes(l));

export function newestByKey(runs) {
  const key = (r) => `${r.path ?? r.name} ${r.event}`;
  const newest = new Map();
  for (const r of runs) {
    const o = newest.get(key(r));
    if (!o || Date.parse(r.created_at) > Date.parse(o.created_at) || (r.created_at === o.created_at && r.id > o.id)) newest.set(key(r), r);
  }
  return newest;
}

export const HEAD_PAGES = 4;
const RUNS_PAGE = 100;

export async function runsOnHeads(io, file, heads, event) {
  const want = new Set(heads);
  const found = new Map();
  for (let page = 1; page <= HEAD_PAGES && found.size < want.size; page++) {
    const runs = (await io.workflowRuns(file, page, event)) ?? [];
    for (const r of runs) {
      if (!want.has(r.head_sha)) continue;
      if (!found.has(r.head_sha)) found.set(r.head_sha, []);
      if (!found.get(r.head_sha).some((x) => x.id === r.id)) found.get(r.head_sha).push(r);
    }
    if (runs.length < RUNS_PAGE) break;
  }
  return found;
}

export function notUpdated(r) {
  const m = String(r.message ?? '');
  if (r.status === 422 && /conflict/i.test(m)) return 'it conflicts with main, so GitHub did not update it (422): its builder merges main';
  if (r.status === 422 && /head|sha/i.test(m)) return 'its head moved since it was read (422): the next pass reads the new head';
  return `GitHub did not update it (${r.status}${m ? `: ${m.slice(0, 120)}` : ''})`;
}

export const HELD_TOKEN = {
  repositories: ['intafaced'],
  permissions: { contents: 'write', pull_requests: 'write', workflows: 'write' },
};

async function gh(method, path, body, raw = false, token = githubToken()) {
  const read = method === 'GET' || (path === '/graphql' && /^\s*query\b/.test(String(body?.query ?? '')));
  if (process.env.DRY_RUN === '1' && !read) {
    console.log(`DRY_RUN ${method} ${path}`);
    return { status: 0, json: null };
  }
  const res = await githubFetch(path, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (res.status === 403 && /already running/i.test(text)) return { status: 403, json: null, alreadyRunning: true };
  if (res.status === 403 || res.status === 429) {
    const e = new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying${refusalDetail(res.headers, text)}`);
    e.budgetSpentUntil = budgetSpentUntil(res.status, res.headers);
    throw e;
  }
  if (read && !res.ok) throw new Error(`GitHub ${res.status} on ${method} ${path}`);
  if (raw) return { status: res.status, text };
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

export const isRefusal = (e) => /^GitHub (403|429) on /.test(e?.message ?? '');

export function githubIo(repo, { writeToken } = {}) {
  return {
    listRuns: async () =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&per_page=100`)).json.workflow_runs,
    reportLikely: async (run) => {
      const a =
        (await gh('GET', `/repos/${repo}/actions/runs/${run.id}/artifacts?name=real-app-journeys&per_page=20`)).json.artifacts ?? [];
      const newest = a.filter((x) => !x.expired).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
      return Boolean(newest && newest.size_in_bytes >= REPORT_BYTES);
    },
    hasReport: async (run) => downloadReport(repo, run.id, 'report.json', true) !== null,
    rerun: async (run) => {
      const r = await gh('POST', `/repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`);
      return { ok: r.alreadyRunning || r.status === 0 || (r.status >= 200 && r.status < 300), status: r.status };
    },
    openIssue: async (title) => {
      const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
      return (await gh('GET', `/search/issues?q=${q}`)).json.items.find((i) => i.title === title) ?? null;
    },
    createIssue: (title, body) => gh('POST', `/repos/${repo}/issues`, { title, body, labels: ISSUE_LABELS }),
    listPrRuns: async () => {
      const since = new Date(Date.now() - WINDOW_HOURS * 3600_000).toISOString();
      const q = `event=pull_request&status=failure&created=${encodeURIComponent(`>=${since}`)}&per_page=100`;
      return (await gh('GET', `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?${q}`)).json.workflow_runs;
    },
    pull: async (n) => (await gh('GET', `/repos/${repo}/pulls/${n}`)).json,
    headRuns: async (sha) =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?head_sha=${sha}&per_page=100`)).json.workflow_runs,
    jobs: (run) =>
      runJobs(`/repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt || 1}/jobs`, async (p) => (await gh('GET', p)).json).then(
        (jobs) => jobs ?? [],
      ),
    budget: async () => (await gh('GET', '/rate_limit')).json.resources.core,
    jobLog: async (job) => (await gh('GET', `/repos/${repo}/actions/jobs/${job.id}/logs`, undefined, true)).text,
    openPulls: async () => {
      const out = [];
      for (let page = 1; ; page++) {
        const list = (await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100&page=${page}`)).json ?? [];
        out.push(...list);
        if (list.length < 100) return out;
      }
    },
    workflowRuns: async (file, page, event) =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${file}/runs?${event ? `event=${event}&` : ''}per_page=${RUNS_PAGE}&page=${page}`))
        .json.workflow_runs,
    allHeadRuns: async (sha) => (await gh('GET', `/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`)).json.workflow_runs,
    contains: async (base, head) =>
      ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${head}`)).json?.status),
    checkRuns: async (file) =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${file}/runs?branch=main&per_page=100`)).json.workflow_runs,
    updateBranch: async (pr) => {
      const token = writeToken ? await writeToken() : githubToken();
      const r = await gh('PUT', `/repos/${repo}/pulls/${pr.number}/update-branch`, { expected_head_sha: pr.head.sha }, false, token);
      return { ok: r.status === 0 || (r.status >= 200 && r.status < 300), status: r.status, message: r.json?.message };
    },
    rebaseBranch: async (pr) => {
      const token = writeToken ? await writeToken() : githubToken();
      const variables = { id: pr.node_id, oid: pr.head.sha };
      const r = await gh('POST', '/graphql', { query: REBASE_QUERY, variables }, false, token);
      const ok = r.status === 0 || Boolean(r.json?.data?.updatePullRequestBranch?.pullRequest?.headRefOid);
      return { ok, status: ok || r.status !== 200 ? r.status : 422, message: r.json?.errors?.[0]?.message ?? r.json?.message };
    },
    prCommits: async (n) => {
      const out = [];
      for (let page = 1; page <= 3; page++) {
        const got = (await gh('GET', `/repos/${repo}/pulls/${n}/commits?per_page=100&page=${page}`)).json;
        if (!Array.isArray(got)) throw new Error(`#${n}'s commits: not a list`);
        out.push(...got.map((c) => c?.sha));
        if (got.length < 100) break;
      }
      return out;
    },
    sealRed: async (sha) =>
      (
        (await gh('GET', `/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(SEAL_WORKFLOW)}&filter=latest`)).json
          ?.check_runs ?? []
      ).some((c) => c.status === 'completed' && c.conclusion === 'failure'),
    compare: async (base, head) => (await gh('GET', `/repos/${repo}/compare/${base}...${head}?per_page=250`)).json,
    blobText: async (path, ref) => {
      const [owner, name] = repo.split('/');
      const query =
        'query($o: String!, $n: String!, $e: String!) { repository(owner: $o, name: $n) { object(expression: $e) { ... on Blob { text isTruncated isBinary } } } }';
      const got = (await gh('POST', '/graphql', { query, variables: { o: owner, n: name, e: `${ref}:${path}` } })).json;
      if (got?.errors?.some((e) => e?.type === 'RATE_LIMITED'))
        throw new Error('GitHub 403 on POST /graphql: RATE_LIMITED, stopping, not retrying');
      if (got?.errors?.length) throw new Error('GraphQL: the file could not be read');
      const b = got?.data?.repository?.object;
      return typeof b?.text === 'string' && !b.isTruncated && !b.isBinary ? b.text : null;
    },
    testsChangedSince: async (head, mainSha, ids) => {
      const dir = 'apps/customer/tests/real-app';
      const list = (await gh('GET', `/repos/${repo}/contents/${dir}?ref=${mainSha}`)).json;
      const out = new Set();
      for (const id of ids)
        for (const f of (list ?? []).filter((e) => e?.type === 'file' && JOURNEY_TEST.exec(`${dir}/${e.name}`)?.[1] === id)) {
          const last = (await gh('GET', `/repos/${repo}/commits?sha=${mainSha}&path=${encodeURIComponent(`${dir}/${f.name}`)}&per_page=1`))
            .json?.[0];
          if (!last?.sha) continue;
          const c = (await gh('GET', `/repos/${repo}/compare/${last.sha}...${head}`)).json;
          if (!['ahead', 'identical'].includes(c?.status)) out.add(id);
        }
      return out;
    },
  };
}

export async function nameRefusal(io, e) {
  if (e.budgetSpentUntil) {
    console.error(`journeys-revive: the API budget is spent until ${e.budgetSpentUntil}; the next tick after it starts again, no issue`);
    return;
  }
  try {
    if (await io.openIssue(REFUSED_TITLE)) return;
    await io.createIssue(
      REFUSED_TITLE,
      `Main trust's journeys re-runs (tooling/ci/journeys-revive.mjs) stopped on a refusal and did not retry it:\n\n\`${e.message}\`\n\nThe next tick tries again from scratch; read the refusal before anything else re-runs by hand.`,
    );
  } catch (e2) {
    console.error(`✖ journeys-revive: the refusal issue could not be opened either: ${e2.message}`);
  }
}

if (isEntry(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY;
  if (!repo) {
    console.error('✖ journeys-revive: GITHUB_REPOSITORY is required');
    process.exit(1);
  }
  const mode = process.argv[2] ?? 'all';
  if (!['all', 'main', 'held', 'held-checks'].includes(mode)) {
    console.error(`✖ journeys-revive: unknown mode ${mode} (all, main, held or held-checks)`);
    process.exit(1);
  }
  const check = HELD_CHECKS.find((c) => c.workflow === (process.argv[3] || HELD_CHECKS[0].workflow));
  if (mode === 'held-checks' && !check) {
    console.error(`✖ journeys-revive: no held check is named ${process.argv[3]} (${HELD_CHECKS.map((c) => c.workflow).join(', ')})`);
    process.exit(1);
  }
  let minted;
  const writeToken =
    mode.startsWith('held') && process.env.DRY_RUN !== '1'
      ? () =>
          (minted ??= (async () => {
            if (!process.env.FACTORY_APP_KEY) throw new Error('FACTORY_APP_KEY is required for held');
            const { mintToken } = await import('./app-token.mjs');
            const token = await mintToken({ pem: process.env.FACTORY_APP_KEY, repo, spec: HELD_TOKEN });
            console.log(`::add-mask::${token}`);
            return token;
          })())
      : undefined;
  const io = githubIo(repo, { writeToken });
  (async () => {
    if (mode === 'held') {
      const lines = await heldTick({ repo, now: Date.now(), io });
      console.log(lines.length ? lines.join('\n') : 'no open armed pull request is held by a red main has since lost');
      return;
    }
    if (mode === 'held-checks') {
      const lines = await heldChecksTick({ repo, now: Date.now(), io, check });
      console.log(lines.length ? lines.join('\n') : `no open armed pull request is held by a ${check.workflow} red main has since lost`);
      return;
    }
    const main = await tick({ repo, now: Date.now(), io, lazy: mode === 'main' });
    console.log(main.length ? main.join('\n') : 'every finished journeys run on main in the window has a report');
    if (mode === 'main') return;
    const lines = await prTick({ repo, now: Date.now(), io });
    console.log(lines.length ? lines.join('\n') : 'no pull request journeys run in the window is red only on the verdict');
  })().catch(async (e) => {
    console.error(`✖ journeys-revive: ${e.message}`);
    if (isRefusal(e)) await nameRefusal(io, e);
    process.exit(1);
  });
}
