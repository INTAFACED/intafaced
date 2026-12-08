#!/usr/bin/env node
/**
 * A Real-app journeys run on main that finished without a report is re-run, spaced out, until it has one.
 *
 * Why: every pull request's verdict reads the reports of main's finished journeys runs since the baseline, and a run whose
 * report can't be read fails that verdict closed (journey-verdict.mjs fetchInputs; OWNER 277). Run 4005 (43037279979)
 * died at "Install the browser" during an Ubuntu mirror outage on 11 Nov 2026: its first attempt ended 14:44 UTC, Main
 * trust's one shard re-run ended 15:23 UTC with no report again, and every pull request's verdict failed on it until a
 * person re-ran it at 23:14 UTC. The verdict stays as strict as it is; this only brings the report back.
 *
 * Main trust runs this on its hourly timer and after each CI run on main (main-trust.yml `revive`). It reads main's own journeys runs (push, schedule,
 * dispatch) created in the last WINDOW_HOURS, finished and not cancelled or skipped, that did not succeed (a run still going,
 * or one of its attempts still going, is left alone), and for each one whose `real-app-journeys` artifact has no
 * report.json:
 *   attempt below MAX_ATTEMPT, ended at least WAIT_MINUTES[attempt] ago   re-run its failed jobs
 *   attempt below MAX_ATTEMPT, ended more recently                         wait for a later tick
 *   attempt MAX_ATTEMPT (its last try), or GitHub refuses the re-run        open one issue naming it, once
 * The waits grow (30 min, 1 h, 2 h, 4 h), so the tries outlast an outage of several hours, and the attempts are bounded:
 * at most MAX_ATTEMPT - 1 re-runs per run, ever. A refused request (403, 429) stops the tick, never retried.
 *
 * PULL REQUESTS (prTick). A pull request's journeys run that is red only because the verdict couldn't read main's
 * inputs is re-run once those inputs are back, so one dead main run no longer keeps every open pull request red until a
 * person re-runs each. Run 4005 again: main's run was green at 23:50 UTC on 11 Nov, the open pull requests stayed red,
 * and a person re-ran six of them at 23:52 UTC; four went green. The verdict's judgement is unchanged and still fails
 * closed: this only asks GitHub to run the same verdict again on the same head. A run is re-run when all of these hold:
 *   - it is a pull_request run of this repository, finished `failure`, created in the last WINDOW_HOURS, its attempt
 *     below PR_MAX_ATTEMPT (so at most PR_MAX_ATTEMPT - 1 re-runs per run, and so per head);
 *   - its pull request is open, not a draft, its head is still this run's head, and no newer journeys run is on that head;
 *   - its one red job is JUDGE_JOB and that job's one failed step is JUDGE_STEP (a shard, the stack, the build or the
 *     verdict's own tests red is the pull request's own and stays red);
 *   - every row the verdict printed as red is an `(input)` row about main's inputs (MAIN_INPUTS: the baseline's named
 *     run's report, the pass history, the last set-aside list). One step row, or a row about this run's own report, and
 *     it stays red. No summary found in the log (the verdict threw, or its wording changed) is never re-run;
 *   - main is back (mainBack): no main run's re-run attempt is still going, the baseline's named run has its report, every
 *     other main run a row names has finished (with no report it is skipped by the verdict since 12 Nov, run 4084), and,
 *     when a row says the API rate limit was hit, the budget has VERDICT_CALLS left.
 * It runs on the hourly `revive` tick after the main pass (main-trust.yml); until 5 Dec 2026 it also ran after each
 * journeys run on main, about 240 calls an hour of the workflow token's budget (intafaced#13595).
 *
 * A refused request (403, 429) stops the tick, never retried, and opens one issue (REFUSED_TITLE) when GitHub still takes it;
 * a spent hourly budget (remaining 0, with its reset: refusal.mjs budgetSpentUntil) stops it too, with no issue, since the
 * next tick after the reset starts again from scratch.
 *
 *   node tooling/ci/journeys-revive.mjs        main runs, then pull requests (GITHUB_REPOSITORY; DRY_RUN=1 writes nothing;
 *                                              CI sets GH_TOKEN, by hand it reads through gh: github-fetch.mjs)
 *   node tooling/ci/journeys-revive.mjs main   main runs only (after each CI run on main: GitHub's cron here runs late or never)
 *   node tooling/ci/journeys-revive.mjs held   open armed pull requests held only by main's reds that main has since lost
 *                                              get a fresh head (heldTick; FACTORY_APP_KEY, after each journeys run on main)
 *   node tooling/ci/journeys-revive.mjs held-checks <workflow>   the same for a red of a HELD_CHECKS workflow main has since
 *                                              lost (heldChecksTick; after each run of Customer Money browser checks, the
 *                                              default, or each green CI run, on main)
 * Its tests: tooling/ci/journeys-revive.test.mjs.
 */
import { readFileSync } from 'node:fs';
import { runJobs } from './run-jobs.mjs';
import { downloadReport, isMainRun, JOURNEYS_FILE, RED_SUMMARY } from './journey-verdict.mjs';
import { AUTO_REVERT_BRANCH, JOURNEY_TEST, journeyOf } from './journey-seal.mjs';
import { REBASE_QUERY } from './journeys-revert.mjs';
import { carriedHeads } from './journey-carry.mjs';
import { budgetSpentUntil, refusalDetail } from './refusal.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

export const MAX_ATTEMPT = 5;
/** Minutes to wait after attempt n ended before asking for attempt n + 1. */
export const WAIT_MINUTES = { 1: 30, 2: 60, 3: 120, 4: 240 };
// The whole series (four waits of 30 min to 4 h, five attempts of about an hour) ends within about 13 h of a run starting.
export const WINDOW_HOURS = 24;
/** A journeys artifact this large holds a report (main's reports: about 4.6 MB on 11 and 12 Nov 2026; a dead run's: 287 bytes). */
export const REPORT_BYTES = 64 * 1024;

/** The label every issue this opens carries: a run with no report, or a refusal, is a break a builder takes. */
export const ISSUE_LABELS = ['regression'];

export const issueTitle = (run) => `Journeys run on main has no report: run ${run.run_number}`;

/**
 * The runs worth a report check: main's own, finished, not cancelled or skipped, not green, inside the window, and
 * newer than main's latest finished green run. Once a newer main run finished green with a full report, an older dead
 * commit is superseded (a commit whose build broke can never compile on retry, and reviving it only burns runners and
 * re-opens lost-shard issues: #12784).
 */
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

/** What to do with a finished run that has no report: 'rerun', 'wait' or 'name' (its last try is spent). */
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

/**
 * One tick. `io` is GitHub: listRuns(), hasReport(run), rerun(run) -> { ok, status }, openIssue(title) -> issue|null,
 * createIssue(title, body). Returns the actions taken, one line per run, for the log and the tests.
 */
export async function tick({ repo, now, io, lazy = false }) {
  const out = [];
  for (const run of candidates(await io.listRuns(), { repo, now })) {
    // `lazy` (after each CI run on main, many times an hour): a run still inside its wait isn't read at all, and a run
    // whose journeys artifact is large (a report is megabytes; run 4005's dead artifact was 287 bytes) costs one read,
    // not a download. The installation's API budget is shared with the merge seal, which fails closed on a 403 (#8038).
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
      // GitHub would not re-run it (no failed job to re-run, or the run can't be re-run): asking every hour changes
      // nothing, so it is named now.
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

// ── Pull requests red only on main's inputs ───────────────────────────────
/** At most PR_MAX_ATTEMPT - 1 re-runs of one pull request's run, whose head it is. */
export const PR_MAX_ATTEMPT = 3;
/** The scoreboard job and its verdict step (real-app-journeys.yml): rename them together. */
export const JUDGE_JOB = 'Real-app journeys';
export const JUDGE_STEP = 'Verdict against the list of steps not built yet';
/** The verdict's `(input)` rows that are about main's runs, never this run's own work (journey-verdict.mjs main). */
export const MAIN_INPUTS = [
  /^the pass history couldn't be read: /,
  /^the baseline's named run .* report couldn't be read: /,
  /^the last run on main's set-aside list couldn't be read: /,
];
export const REFUSED_TITLE = 'Journeys re-runs stopped: GitHub refused a request';

/**
 * The verdict's red rows from its job log: the `- ` lines after its summary line (journey-verdict.mjs RED_SUMMARY, main's
 * wording or a pull request's), N of them. null when the summary isn't there or the count doesn't match (the verdict threw, or its wording changed): never
 * read as input-only.
 */
export function verdictReds(log) {
  const lines = String(log)
    .split('\n')
    .map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, '').replace(/\r$/, ''));
  // The last one: the verdict prints its summary after its own tests' output.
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

/**
 * Red only on main's inputs: every row is an `(input)` row MAIN_INPUTS names. Returns the main run ids the rows name
 * (`runIds`), the baseline's named run among them (`namedIds`: the verdict needs its report), and whether a row says the
 * API budget was spent (`rateLimited`).
 */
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

/**
 * Is main back: no main re-run attempt still going. A finished main run with no report no longer holds the pull requests:
 * the verdict skips it in the pass history (journey-verdict.mjs readHistory), so re-running their verdict is enough. Until
 * 12 Nov this also waited for every red main run in the window to get its report, and run 4084, whose re-run was then
 * cancelled, would never have had one.
 */
export async function mainBack({ repo, io }) {
  const runs = await io.listRuns();
  const going = runs.filter((r) => isMainRun(r, repo) && r.status !== 'completed' && Number(r.run_attempt) > 1);
  if (going.length) return { back: false, why: `main run ${going[0].run_number}'s re-run is still going`, runs };
  return { back: true, runs };
}

/** API calls one verdict's inputs spend, with room (98 history runs read on 12 Nov 2026: 208 calls; two per run the
 *  stored pass history does not cover, at most HISTORY_MAX 150 such runs, plus one list call per 100 runs on main since
 *  the baseline). A re-run asked with less left would only spend one of the run's re-runs on the same limit. */
export const VERDICT_CALLS = 400;

/** The pull request runs worth reading: this repository's, finished red, in the window, attempts left. */
export function prCandidates(runs, { repo, now }) {
  const since = now - WINDOW_HOURS * 3600_000;
  return runs
    .filter((r) => r.event === 'pull_request' && r.head_repository?.full_name === repo)
    .filter((r) => r.status === 'completed' && r.conclusion === 'failure')
    .filter((r) => Date.parse(r.created_at) >= since)
    .filter((r) => Number(r.run_attempt || 1) < PR_MAX_ATTEMPT)
    .sort((a, b) => a.run_number - b.run_number);
}

/** Why a run's red is its own (a string), or null when its only red is the verdict step. */
export function ownRed(jobs) {
  const red = jobs.filter((j) => !['success', 'skipped', 'neutral'].includes(j.conclusion));
  if (red.length !== 1 || red[0].name !== JUDGE_JOB) return `red jobs: ${red.map((j) => j.name).join(', ') || 'none'}`;
  const steps = (red[0].steps ?? []).filter((s) => !['success', 'skipped', 'neutral'].includes(s.conclusion));
  if (steps.length !== 1 || steps[0].name !== JUDGE_STEP) return `red steps: ${steps.map((s) => s.name).join(', ') || 'none'}`;
  return null;
}

/**
 * One pass over the pull requests. `io` adds to the main tick's: listPrRuns(), pull(n) -> { state, draft, head: { sha } },
 * headRuns(sha) -> runs, jobs(run) -> jobs of its latest attempt, jobLog(job) -> text. Returns one line per run read.
 */
export async function prTick({ repo, now, io }) {
  const out = [];
  let back = null;
  // The open pull requests, read once (one page per 100), not one read per red run: a day's red runs name the same few
  // dozen pull requests again and again, and the read per run was most of this pass's calls (#13393). One not in the
  // list is closed or merged, as a read of it would have said.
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
    // The baseline's named run must have its report; any other run a row names need only have finished: one with no
    // report is skipped by the verdict now, and one cancelled has left the history.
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

// ── Pull requests held by main's reds that main has since lost ────────────
/** At most this many of main's red runs in the window are read for the steps main was red on. */
export const HELD_MAIN_RUNS = 12;
/** The step a verdict row is about (`J-campaigns-01#3 (money): failing, …` → `J-campaigns-01#3`), or null for an
 *  `(input)` row or a row in another shape. */
export const rowStep = (row) => /^(J-[A-Za-z0-9-]+#\d+[a-z]?)(?: \(money\))?: /.exec(String(row))?.[1] ?? null;

/**
 * Main's newest finished journeys run (not cancelled or skipped) and the steps it is red on, with every earlier red
 * main run's steps in the window: `before`, the steps main was red on; `now`, the steps it is red on today. null when
 * main's newest run has no readable verdict summary or an `(input)` row (it can't say what main has).
 */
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

/**
 * Whether an open pull request is held only by main's reds that main has since lost: { held, why } (why for the log).
 * `pr` is GitHub's pull request, `run` the newest journeys run on its head, `rows` that run's verdict reds, `main`
 * mainSteps(). Held: armed (auto-merge on), not a draft, a branch of this repository; its run finished red only on the
 * verdict step (ownRed) and before main's newest run started; every red row a step main was red on and is not red on
 * any more. Anything else (an `(input)` row, a step main never had red, a step still red on main) is its own and
 * stays red. `carried`: the earlier commits whose journeys runs count for the head (carriedRed), whose run may be `run`.
 */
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
  // Main's: a step main was red on, or (project-state#2065 d32 (a)) a step whose journey test file main changed after
  // this head left it (`changed`, journey ids; null: not read yet, and `needs` names the journeys to read).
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

/**
 * One pass after each Real-app journeys run on main ends: every open, armed pull request held only by main's reds that
 * main has since lost is brought onto a fresh head (the branch updated from main, a merge commit, never a force-push),
 * so its own checks, journeys and seal run again on code that holds the fix and it merges if it is otherwise green. A
 * re-run can't do this: it keeps its old merge commit, which still holds the break, and a run made before a change to
 * CI fails on main's newer guard (fix-01's read of 13 Nov 2026, 01:10 UTC). Bounded: the update gives the pull request a
 * new head, whose run is newer than main's run, so it is acted on at most once per main recovery. `io` adds to prTick's:
 * openPulls(), updateBranch(pr) and rebaseBranch(pr) -> { ok, status }. A refused request (403, 429) throws and stops the pass.
 */
export async function heldTick({ repo, now, io }) {
  const out = [];
  let main;
  const pulls = await io.openPulls();
  const armed = (pr) => !pr.draft && pr.auto_merge && pr.head?.repo?.full_name === repo && !heldLabel(pr);
  // Each armed head's journeys runs from a few pages of the workflow's newest runs, shared by every pull request; a head
  // not in them is read alone, as before (#13393).
  const listed = await runsOnHeads(
    io,
    JOURNEYS_FILE,
    pulls.filter(armed).map((pr) => pr.head.sha),
  );
  for (const pr of pulls) {
    if (pr.draft || !pr.auto_merge || pr.head?.repo?.full_name !== repo) continue;
    // Held by the factory, as the pull holds it (project-state tooling/pull/next.mjs): a fresh head would only spend runs.
    const label = heldLabel(pr);
    if (label) {
      out.push(`#${pr.number}: labelled ${label}, left as it is`);
      continue;
    }
    const runs = [...(listed.get(pr.head.sha) ?? (await io.headRuns(pr.head.sha)))].sort((a, b) => b.run_number - a.run_number);
    let run = runs[0];
    let carried = [];
    // A green head the seal holds red may be sealed on an earlier commit's run it carries (carriedRed).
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
      // A step main never had red: main's, when main changed its journey test file since this head left main. A read
      // that fails leaves it the pull request's own.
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

/**
 * A head whose own journeys run is green may still be sealed red by an earlier commit's run it carries (journey-carry.mjs
 * carriedHeads, read as the seal reads it: journey-seal.mjs sealPull), finished before the push or after it. Read only for
 * a head whose seal is red (io.sealRed), so an armed head that is green costs one read. Returns
 * the newest red finished run on the carried commits, newest commit first, with the carried shas ({ run: null } when
 * none, or when the carry can't be read: the pull request is left as it is, as before). Planted: #14018 on 6 Dec 2026,
 * head 67fd4fc270 green in 42 s, sealed red by run 47627958229 on c7faa70af2, red only on J-agents-08#7, which main had
 * red from #14069 until its revert #14109 at 09:04 UTC; the held pass read only the head's run and skipped it
 * (project-state#2548).
 */
export async function carriedRed(pr, io) {
  // carriedHeads ends its walk on a failed read; a refusal (403, 429) among them still stops the pass.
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

/** A held pull request onto a fresh head from main; `said` starts the line it returns. */
async function freshHead(pr, said, io) {
  // A pull request that conflicts with main can't be updated by GitHub (422): only its builder can merge main.
  const now2 = await io.pull(pr.number);
  if (now2?.mergeable === false) return `${said}; it conflicts with main, so GitHub can't update it: its builder merges main`;
  // main-bisect's revert is rebased, never given a merge commit: its proofs need its one `git revert` commit
  // (exact-revert.mjs autoRevert, journey-seal.mjs autoRevertOrigin), and a merge of main made test-diff-guard judge
  // intafaced #11548 as new code (issue #11559).
  if (AUTO_REVERT_BRANCH.test(String(pr.head?.ref ?? ''))) {
    const r = await io.rebaseBranch(pr);
    return `${said}; ${r.ok ? 'rebased onto main, still its one revert commit, a fresh head' : notUpdated(r)}`;
  }
  const r = await io.updateBranch(pr);
  return `${said}; ${r.ok ? 'branch updated from main, a fresh head' : notUpdated(r)}`;
}

// ── Pull requests held by another check's step that main was red on and has since lost ──
/**
 * The checks besides the journeys whose red holds a pull request (the seal fails on it), read step by step: their job's
 * failed steps name what is red. Planted: main red on the Money browser checks' "Perp desk frame on the demo world" from
 * 08:07 to 08:53 UTC on 4 Dec 2026 (#12870 with #12877, fixed by #13111); #12989 and #13070, red on that step alone since
 * 07:44, stayed held an hour after main recovered, until a person updated them (project-state#2548).
 */
export const HELD_CHECKS = [
  // `job` is the run's roll-up (the one the seal reads); `parts` the jobs that run its steps, as the workflow names them
  // (a matrix name's `${{ … }}` stands for any value). A part stopped by its own limit is red on its stopped step (#14094).
  {
    workflow: 'Customer Money browser checks',
    file: 'customer-money-browser.yml',
    job: 'Money browser checks',
    parts: ['Money rooms', 'Perp desk frame (${{ matrix.shard }}/2)'],
    timeouts: true,
  },
  // CI's tests, read by test file (failedTestFiles). Planted: main red on the perp desk's live book test from #12953 (14:56
  // UTC on 5 Dec) until #13823; 11 armed pull requests whose Tests and Tests a year ahead failed on that file alone stayed
  // red after main had it fixed, each waiting for its builder to merge main (project-state#2548, 19:00 UTC).
  { workflow: 'CI', file: 'ci.yml', reds: (jobs) => failedTestFiles(jobs) },
];
/** Pull requests are read for RECOVERY_HOURS after main recovers (on 4 Dec two were still held an hour after); later, an
 *  owner merges main by hand (AGENTS.md, How work flows 4), and the pass spends no reads on old recoveries. */
export const RECOVERY_HOURS = 6;
/** The workflow whose red on a head only follows the others' (merge-seal.yml), never a red of its own. */
export const SEAL_WORKFLOW = 'CI merge seal';
const GREEN = ['success', 'skipped', 'neutral'];

/**
 * A check's job stopped by its own `timeout-minutes` (`minutes`), not by a newer run or a person: GitHub calls both
 * `cancelled`, and only a job stopped by its limit has run that long. Planted: from 23:52 UTC on 5 Dec to 01:42 UTC on 6
 * Dec every Money browser checks run on main, and those of #13816, #13883 and #13888, stopped at 20 min 12-17 s with every
 * test so far green, on "Perp desk frame on the demo world" or the step after it; their seals failed "cancelled" and the
 * held pass, reading only `failure`, never brought them onto main once main ran inside its limit (project-state#2548).
 */
export function timedOut(job, minutes) {
  if (!minutes || job?.conclusion !== 'cancelled' || !job.started_at || !job.completed_at) return false;
  return Date.parse(job.completed_at) - Date.parse(job.started_at) >= minutes * 60_000;
}

/** A finished run that may hold a job stopped by `minutes` (it lasted that long), so its jobs are worth reading. */
const mayHaveTimedOut = (run, minutes) =>
  Boolean(minutes) &&
  run.conclusion === 'cancelled' &&
  Date.parse(run.updated_at) - Date.parse(run.run_started_at ?? run.created_at) >= minutes * 60_000;

/** The `timeout-minutes` of the job named `job` in a workflow's text, or null when it sets none. */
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

/**
 * The time limit a held check's jobs are stopped at, read from its workflow on this checkout (main's), or null: its
 * parts' shortest (the roll-up only judges them), else its job's.
 */
export function checkLimitMinutes(check) {
  if (!check.timeouts) return null;
  const yaml = readFileSync(new URL(`../../.github/workflows/${check.file}`, import.meta.url), 'utf8');
  const limits = (check.parts ?? [check.job]).map((name) => jobLimitMinutes(yaml, name)).filter((m) => m !== null);
  return limits.length ? Math.min(...limits) : null;
}

/** Whether a run's job named `name` is one of `job` and `parts` (workflow job names; `${{ … }}` matches any value). */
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

/**
 * The failed steps of a check's run, or null when a job other than `job` and its `parts` is red (a red of the pull
 * request's own). A job stopped by its time limit (`minutes`, timedOut) is red on the step it was stopped in.
 */
export function failedStepsOf(jobs, job, minutes = null, parts = []) {
  const red = jobs.filter((j) => !GREEN.includes(j.conclusion));
  if (red.some((j) => !isCheckJob(j.name, job, parts))) return null;
  return red.flatMap((j) =>
    (j.steps ?? []).filter((s) => s.conclusion === 'failure' || (s.conclusion === 'cancelled' && timedOut(j, minutes))).map((s) => s.name),
  );
}

/** CI's test shards (ci.yml `test-full`, `ahead`): today's names its failing files in a `Failing: …` step, a year
 *  ahead's names none. */
const CI_TESTS = /^Tests(?: a year ahead)? \((.+)\)$/;
/** CI's roll-up of its jobs (ci.yml `CI jobs`): red whenever one of them is, never a red of its own. */
const CI_ROLLUP = 'CI jobs';
const FAIL_FILE = /\bFAIL\s+(\S+\.[cm]?[jt]sx?)(?=\s|$)/g;

/**
 * The test files a CI run's red names (package-relative, as vitest prints them), or null when a red there is one no file
 * explains: a job other than the test shards and their roll-up, a shard naming no failing file, or a shard red a year
 * ahead whose same shard passed today (a date's red, the run's own).
 */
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

/** What a check's run is red on (its failed steps, or for CI its failing test files), or null for a red of its own. */
const redsOf = (check, jobs, minutes) => (check.reds ? check.reds(jobs) : failedStepsOf(jobs, check.job, minutes, check.parts));

/**
 * Main's last recovery of a check, from its runs on main (finished, not skipped, in the window; cancelled only when its job
 * was stopped by its time limit `minutes`, a red): `recovered`, its oldest green run after its newest red one, and
 * `steps`, what its red runs since the green run before them failed on (redsOf). null when main's newest such run is not
 * green, or no red one is in the window. A recovery over RECOVERY_HOURS old reads no more run's jobs: no pull request is
 * read for it. A cancelled run is read only when it lasted `minutes`, and only until the green run before the reds.
 */
export async function mainRecovery({ repo, now, runs, io, check, minutes = null }) {
  const since = now - WINDOW_HOURS * 3600_000;
  const done = runs
    .filter((r) => isMainRun(r, repo) && r.status === 'completed' && r.conclusion !== 'skipped')
    .filter((r) => r.conclusion !== 'cancelled' || mayHaveTimedOut(r, minutes))
    .filter((r) => Date.parse(r.created_at) >= since)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || b.run_number - a.run_number);
  const read = new Map();
  const jobsOf = async (r) => (read.has(r.id) ? read.get(r.id) : (read.set(r.id, await io.jobs(r)), read.get(r.id)));
  // A cancelled run counts as red when its job was stopped by its limit, else it is no verdict and is passed over.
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

/**
 * One pass after each run of `check` on main ends: every open, armed pull request whose one red, besides the seal, is
 * that check's run, failed only on steps main was red on, and started before main recovered from them, is brought onto
 * a fresh head as heldTick brings it. Bounded as heldTick is: the fresh head's run starts after main's recovery, so it is
 * acted on at most once per recovery. A run still going on its head, or any other red there, leaves it as it is.
 * `io` adds to heldTick's: allHeadRuns(sha), every workflow's runs on a head, checkRuns(file), a check's runs on main, and
 * contains(base, head), whether head holds commit base.
 */
export async function heldChecksTick({ repo, now, io, check = HELD_CHECKS[0] }) {
  const out = [];
  // Main first: with no recovery in the window (most passes), one read and no pull request is read. The workflow token's
  // hourly budget is shared with the seal, and was spent twice on 4 Dec (#13213).
  // A check whose job a time limit can stop reads that limit from its workflow on main (checkLimitMinutes).
  const minutes = checkLimitMinutes(check);
  const main = await mainRecovery({ repo, now, runs: await io.checkRuns(check.file), io, check, minutes });
  if (!main) return [`main's newest ${check.workflow} run is not green, or none was red in the window: nothing read`];
  if (now - Date.parse(main.recovered.created_at) > RECOVERY_HOURS * 3600_000)
    return [`main recovered in run ${main.recovered.run_number}, over ${RECOVERY_HOURS} h ago: nothing read`];
  const pulls = await io.openPulls();
  const armed = (pr) => !pr.draft && pr.auto_merge && pr.head?.repo?.full_name === repo && pr.base?.ref === 'main' && !heldLabel(pr);
  // The check's own pull request runs on each armed head, from a few pages of its newest runs shared by every pull
  // request: a head whose newest run of the check is not red is passed over with no read of its own. Every other head
  // reads all its runs, as before (#13393: this read per armed pull request was most of the pass's calls).
  const checkKey = `.github/workflows/${check.file} pull_request`;
  const listed = await runsOnHeads(
    io,
    check.file,
    pulls.filter(armed).map((pr) => pr.head.sha),
    'pull_request',
  );
  for (const pr of pulls) {
    // GitHub's update merges the pull request's own base: only one into main is brought onto main.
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
    // The newest run of each workflow file and trigger on its head, so a dispatch never stands in for the pull request's run.
    const newest = newestByKey(await io.allHeadRuns(pr.head.sha));
    const run = newest.get(checkKey);
    if (!run || run.status !== 'completed' || !(run.conclusion === 'failure' || mayHaveTimedOut(run, minutes))) continue;
    const said = `#${pr.number}: ${check.workflow} run ${run.run_number}`;
    // The seal's finished red only follows the others'; a seal still running is waited for.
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
    // Cancelled, but not by its time limit (a newer run or a person stopped it): no verdict to act on.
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
    // A head that already holds main's recovery is its own red, whichever later green run main counts from after a re-run.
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

/**
 * The labels the pull holds a pull request with (project-state tooling/pull/next.mjs): the held pass leaves those. A
 * `design` pull request is not one: it merges like any other since the owner's 20 Nov decision (project-state decision
 * PR #3428; the pull's hold on it went in project-state #3444).
 */
export const HELD_LABELS = ['blocked', 'parked', 'factory-fix'];
const heldLabel = (pr) => (pr.labels ?? []).map((l) => l?.name ?? l).find((l) => HELD_LABELS.includes(l));

/** The newest run of each workflow file and trigger among `runs` (newest by created_at, then id). */
export function newestByKey(runs) {
  const key = (r) => `${r.path ?? r.name} ${r.event}`;
  const newest = new Map();
  for (const r of runs) {
    const o = newest.get(key(r));
    if (!o || Date.parse(r.created_at) > Date.parse(o.created_at) || (r.created_at === o.created_at && r.id > o.id)) newest.set(key(r), r);
  }
  return newest;
}

/** Pages of a workflow's newest runs the held passes read before reading a head alone (#13393). */
export const HEAD_PAGES = 4;
const RUNS_PAGE = 100;

/**
 * A workflow's runs on each of `heads`, from at most HEAD_PAGES pages of its newest runs (of `event`, or every event),
 * stopping once every head is found: Map head -> its runs. A head missing from the map was not in those pages, and its
 * caller reads it alone, as it did before. A head in the map has every run of its newer than the oldest one listed: a
 * newer run was created later, so it is listed nearer the top. Measured on 4 Dec 2026 at 18:20 UTC: of 64 armed heads,
 * three pages of the journeys runs held 59, and four of the Money browser checks' pull request runs held 55.
 */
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

/** Why GitHub did not update a branch, from its answer: a 422 says a conflict or a head that moved. */
export function notUpdated(r) {
  const m = String(r.message ?? '');
  if (r.status === 422 && /conflict/i.test(m)) return 'it conflicts with main, so GitHub did not update it (422): its builder merges main';
  if (r.status === 422 && /head|sha/i.test(m)) return 'its head moved since it was read (422): the next pass reads the new head';
  return `GitHub did not update it (${r.status}${m ? `: ${m.slice(0, 120)}` : ''})`;
}

/** The App token the held pass updates a branch with (contents, pull requests); workflows so a merge from main that
 *  carries main's own workflow changes is not refused. Its reads go on the job's own token. */
export const HELD_TOKEN = {
  repositories: ['intafaced'],
  permissions: { contents: 'write', pull_requests: 'write', workflows: 'write' },
};

// ── GitHub ─────────────────────────────────────────────────────────────────
async function gh(method, path, body, raw = false, token = githubToken()) {
  const read = method === 'GET' || (path === '/graphql' && /^\s*query\b/.test(String(body?.query ?? '')));
  if (process.env.DRY_RUN === '1' && !read) {
    console.log(`DRY_RUN ${method} ${path}`);
    return { status: 0, json: null };
  }
  const res = await githubFetch(`https://api.github.com${path}`, {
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
  // AGENTS.md's one exception: "already running" on a re-run only means a re-run is in progress.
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

/** A refused request (gh above): it stops the tick. */
export const isRefusal = (e) => /^GitHub (403|429) on /.test(e?.message ?? '');

/**
 * Every call reads and writes with the job's own token (GH_TOKEN), except a branch update, which goes on `writeToken()`
 * when one is given: the held pass's App token, minted only when a branch is to be updated, so its reads never spend the
 * App's hourly budget, which every agent's reads share (project-state #3718: at 10:47 UTC on 22 Nov the held pass
 * stopped on "API rate limit exceeded for installation" of the App while its reads went on the App's token).
 */
export function githubIo(repo, { writeToken } = {}) {
  return {
    listRuns: async () =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${JOURNEYS_FILE}/runs?branch=main&per_page=100`)).json.workflow_runs,
    // At least REPORT_BYTES in the newest journeys artifact: one read, for the lazy tick.
    reportLikely: async (run) => {
      const a =
        (await gh('GET', `/repos/${repo}/actions/runs/${run.id}/artifacts?name=real-app-journeys&per_page=20`)).json.artifacts ?? [];
      const newest = a.filter((x) => !x.expired).sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at))[0];
      return Boolean(newest && newest.size_in_bytes >= REPORT_BYTES);
    },
    // The verdict's own reader: no artifact, or an artifact without report.json, is null; any other failure throws.
    hasReport: async (run) => downloadReport(repo, run.id, 'report.json', true) !== null,
    rerun: async (run) => {
      const r = await gh('POST', `/repos/${repo}/actions/runs/${run.id}/rerun-failed-jobs`);
      return { ok: r.alreadyRunning || r.status === 0 || (r.status >= 200 && r.status < 300), status: r.status };
    },
    openIssue: async (title) => {
      const q = encodeURIComponent(`repo:${repo} is:issue is:open in:title "${title}"`);
      return (await gh('GET', `/search/issues?q=${q}`)).json.items.find((i) => i.title === title) ?? null;
    },
    // Labelled from the moment it exists, so a builder's pick reads it (the lead's decision of 12 Nov 2026, item 4).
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
    // GET /rate_limit spends no budget.
    budget: async () => (await gh('GET', '/rate_limit')).json.resources.core,
    jobLog: async (job) => (await gh('GET', `/repos/${repo}/actions/jobs/${job.id}/logs`, undefined, true)).text,
    // Every open pull request, every page.
    openPulls: async () => {
      const out = [];
      for (let page = 1; ; page++) {
        const list = (await gh('GET', `/repos/${repo}/pulls?state=open&per_page=100&page=${page}`)).json ?? [];
        out.push(...list);
        if (list.length < 100) return out;
      }
    },
    // One page of a workflow's newest runs, of one event or of every event (runsOnHeads).
    workflowRuns: async (file, page, event) =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${file}/runs?${event ? `event=${event}&` : ''}per_page=${RUNS_PAGE}&page=${page}`))
        .json.workflow_runs,
    allHeadRuns: async (sha) => (await gh('GET', `/repos/${repo}/actions/runs?head_sha=${sha}&per_page=100`)).json.workflow_runs,
    // Whether `head` holds commit `base` (the compare from base to head is ahead or identical).
    contains: async (base, head) =>
      ['ahead', 'identical'].includes((await gh('GET', `/repos/${repo}/compare/${base}...${head}`)).json?.status),
    checkRuns: async (file) =>
      (await gh('GET', `/repos/${repo}/actions/workflows/${file}/runs?branch=main&per_page=100`)).json.workflow_runs,
    // A merge commit from main onto the branch; expected_head_sha so a head that moved since is not touched (422).
    updateBranch: async (pr) => {
      const token = writeToken ? await writeToken() : githubToken();
      const r = await gh('PUT', `/repos/${repo}/pulls/${pr.number}/update-branch`, { expected_head_sha: pr.head.sha }, false, token);
      return { ok: r.status === 0 || (r.status >= 200 && r.status < 300), status: r.status, message: r.json?.message };
    },
    // main-bisect's revert rebased onto main (heldTick), on the head it was read at, as updateBranch checks it.
    rebaseBranch: async (pr) => {
      const token = writeToken ? await writeToken() : githubToken();
      const variables = { id: pr.node_id, oid: pr.head.sha };
      const r = await gh('POST', '/graphql', { query: REBASE_QUERY, variables }, false, token);
      const ok = r.status === 0 || Boolean(r.json?.data?.updatePullRequestBranch?.pullRequest?.headRefOid);
      return { ok, status: ok || r.status !== 200 ? r.status : 422, message: r.json?.errors?.[0]?.message ?? r.json?.message };
    },
    // The carry's reads, as the seal makes them (journey-seal.mjs makeIo; journey-carry.mjs carriedHeads): a pull request's
    // commit shas, oldest first; GitHub's compare; a file's blob text at a commit, never what a symlink points to, or null.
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
    // Whether the head's newest CI merge seal check (its workflow's or its App's) ended red.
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
      // GraphQL answers a spent budget with 200 and RATE_LIMITED: a refusal, which stops the pass (isRefusal).
      if (got?.errors?.some((e) => e?.type === 'RATE_LIMITED'))
        throw new Error('GitHub 403 on POST /graphql: RATE_LIMITED, stopping, not retrying');
      if (got?.errors?.length) throw new Error('GraphQL: the file could not be read');
      const b = got?.data?.repository?.object;
      return typeof b?.text === 'string' && !b.isTruncated && !b.isBinary ? b.text : null;
    },
    // The journeys (of `ids`) whose test files on main at `mainSha` were changed by a commit `head` doesn't hold.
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

/** After a refusal: one issue, if GitHub still takes it; its own failure is only logged. A spent budget opens none. */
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

if (import.meta.url === `file://${process.argv[1]}`) {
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
  // held-checks reads the check named after it (main-trust.yml passes the workflow that finished on main).
  const check = HELD_CHECKS.find((c) => c.workflow === (process.argv[3] || HELD_CHECKS[0].workflow));
  if (mode === 'held-checks' && !check) {
    console.error(`✖ journeys-revive: no held check is named ${process.argv[3]} (${HELD_CHECKS.map((c) => c.workflow).join(', ')})`);
    process.exit(1);
  }
  // The held pass updates branches with an App token (a branch updated with GITHUB_TOKEN starts no workflow, so its
  // checks and seal would never run), minted once, at its first update; everything else stays on GH_TOKEN.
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
