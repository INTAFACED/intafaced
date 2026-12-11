#!/usr/bin/env node
/**
 * JOURNEY BASELINE GUARD: a pull request may not hide a regression in docs/runbooks/journey-baseline.json.
 *
 * THE RULE (docs/runbooks/regression-issue-state.md, "The journeys baseline"; this guard enforces three of its lines):
 *
 *   1. The file is rewritten only from a finished Real-app journeys run on main that it names. A PR that changes the
 *      baseline's `run` must name a run of real-app-journeys.yml on main that completed and was not cancelled or
 *      skipped, with the run number, id and commit GitHub has for it, and no older than the run the base names.
 *   2. A step that has passed on main is never added as `unbuilt`. An entry the PR adds as `unbuilt`, or turns into
 *      `unbuilt`, is refused when the step passed in any finished run on main the guard reads: every finished,
 *      uncancelled run on main from the run the base names to the newest, whatever run the PR names. The one exception is the
 *      runbook's "test ahead of code": an entry that names `strengthenedBy` (a full sha), `blocker`, `lane` and
 *      `lastPassedRun`, plus `priorTestProof` when that commit changes product code, may stand when `strengthenedBy` is
 *      on main and every pass the guard sees came from a run whose commit does not contain it. A stricter TEST venue
 *      counts as a stricter test for the four steps project-state decision PR #4573 names (Nino, 8 Dec 2026;
 *      VENUE_STEPS), and no other: such an entry also names `realVenueLacks` (the issues showing the real venue serves no
 *      such data), may name a `strengthenedBy` that changes the TEST venue (TEST_VENUE) instead of the step's file, and
 *      needs no `priorTestProof`, since its passes came from the TEST venue answering what the real venue cannot.
 *      The stricter test may land in the same pull request as its entries: an entry names `strengthenedIn` (this pull
 *      request's number) in place of `strengthenedBy`, and every rule above holds with the pull request's own changed
 *      files standing for the commit's, but one: such a pull request changes no product code (beside the TEST venue, for
 *      the steps the decision names), and no `priorTestProof` stands in for that, so a red it lists can't be a product
 *      break it carries (CI review on 8c4391f53d). No run on main can hold a change that isn't merged, so main's passes
 *      are all from before it; the merge seal holds the other half, that each such step fails on the head
 *      (journey-verdict.mjs judgeOwn). Nino's word for narrowing the proof count this way: project-state decision PR #4591.
 *      Without it a stricter test could never land with its baseline: alone it turns main red, and the baseline first
 *      reads "called unbuilt, but passed on main" (#14444, 7 Dec 2026; project-state#4535).
 *   3. Only a pass on main takes a step off. An entry the PR removes must have passed in a run the guard reads after the
 *      base's run (to the PR's run, or to the newest when the PR also adds an unbuilt entry), or be gone from docs/roadmap/journeys.json (a retired step; journeys.json is a gate file, so that is
 *      a reviewed change too).
 *
 * WHY THIS EXISTS
 *
 * The runbook wrote these rules on 1 Nov 2026 (W9) and nothing enforced them: a PR could list a green step as unbuilt,
 * and the journeys run, which reads the list for its verdict (setup step 3 of the factory's pilot), would then call a
 * broken step expected. The pilot's stop S2 names exactly that: "a step that passed on main put on the list".
 *
 * WHAT IT CANNOT SEE (read this before trusting it)
 *
 * - Runs before the base's named run. A step the PR adds that was skipped or absent in the base's run (a new test, or
 *   one an earlier failing step stopped) is judged on the runs read only; a pass in an older run is invisible here. The
 *   output names every such step under "not seen before run <n>", and the journeys verdict and the reader in the
 *   planning repo (`ready`) read the full history.
 * - A run whose report is gone (the artifact expired or was never written) fails closed for an added `unbuilt` entry:
 *   the guard can't rule out a pass there.
 * - `money`, `regression` entries and their issues' state lines: the journeys verdict and the reader check those.
 * - Who wrote the PR. Like the gate-file guard, this is about what changes, not who changes it.
 *
 * WHERE IT RUNS: the `rules` job of ci.yml (Rules from main, which the CI merge seal needs), on pull requests, from
 * main's checkout, so a PR can't loosen the rule it is judged by. It reads the base's baseline from origin/main and the
 * PR's from its working folder, the PR merged onto main. It does nothing when the PR leaves the baseline unchanged.
 *
 * Usage:
 *   node tooling/ci/journey-baseline-guard.mjs [--repo owner/name] [--base-ref origin/main]
 *   node tooling/ci/journey-baseline-guard.mjs --base-file a.json --head-file b.json --journeys-file journeys.json \
 *     --runs-file runs.json [--report <run number>=<report.json>]... [--contains <sha>@<run number>|main=yes|no]...
 *     [--commit-files <sha>=<a JSON list of the files that commit changes>]... [--pull <number>=<a JSON list of its files>]
 *     (offline)
 * Exit 0 = pass, 1 = refused, 2 = usage or lookup error, 3 = GitHub refused (stop, no retry).
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stepStates, JOURNEYS_ARTIFACT } from './post-merge-trust.mjs';
import { GitHubRefusalError, makeGh, ghJson } from '../scripts/gate-gh.mjs';

export const BASELINE_PATH = 'docs/runbooks/journey-baseline.json';
export const JOURNEYS_PATH = 'docs/roadmap/journeys.json';
export const JOURNEYS_WORKFLOW_PATH = '.github/workflows/real-app-journeys.yml';
const FULL_SHA = /^[0-9a-f]{40}$/;
/** The TEST venue every venue journey trades on in CI (project-state decision PR #4573: its passes stood in for the real venue's). */
export const TEST_VENUE = 'packages/venue-sim/';
/** The steps project-state decision PR #4573 names, the only ones a stricter TEST venue may list; another needs its own decision. */
export const VENUE_STEPS = ['J-derivatives-07#6', 'J-derivatives-07#7', 'J-derivatives-27#9', 'J-derivatives-27#10'];
const PRODUCT_ROOTS = /^(apps|services|packages)\//;
const TEST_PATH = [/(^|\/)(test|tests|__tests__|testing)\//, /\.(test|spec)\.[^/]*$/, /\.pw\.mjs$/, /\.journey\.ts$/];
/** Product code, as the runbook defines it ("Test ahead of code", item 2). */
export const isProductCode = (f) => PRODUCT_ROOTS.test(f) && !TEST_PATH.some((re) => re.test(f));
const byStep = (list) => new Map((list ?? []).map((e) => [e.step, e]));
const sortSteps = (keys) => [...keys].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** The live step keys in a journeys.json (`J-<module>-NN#<n>`): not deferred, as roadmap.mjs liveJourneys reads it. */
export function liveSteps(journeys) {
  const list = Array.isArray(journeys) ? journeys : [];
  return new Set(list.filter((j) => !j.deferred).flatMap((j) => (j.steps ?? []).filter((s) => !s.deferred).map((s) => `${j.id}#${s.n}`)));
}

/**
 * Is `run` a finished Real-app journeys run on main, as rule 1 asks? `meta` is GitHub's run object for `run.id`.
 * Returns null when it is, or why not.
 */
export function namedRunProblem(run, meta) {
  if (!meta) return `run ${run?.number} (id ${run?.id}) couldn't be read`;
  if (meta.path && meta.path !== JOURNEYS_WORKFLOW_PATH) return `run id ${run.id} is not a Real-app journeys run (${meta.path})`;
  if (meta.head_branch !== 'main') return `run ${run.number} ran on ${meta.head_branch}, not main`;
  if (meta.event === 'pull_request') return `run ${run.number} is a pull request run`;
  if (meta.status !== 'completed') return `run ${run.number} has not finished (${meta.status})`;
  if (['cancelled', 'skipped'].includes(meta.conclusion)) return `run ${run.number} was ${meta.conclusion}`;
  if (meta.run_number !== run.number) return `run id ${run.id} is run ${meta.run_number}, not ${run.number}`;
  if (meta.head_sha !== run.sha) return `run ${run.number} ran ${meta.head_sha}, not ${run.sha}`;
  return null;
}

/**
 * The verdict on one baseline change. Pure: every read is passed in.
 *   base, head   the baseline on main and in the PR (parsed)
 *   live         liveSteps() of the PR's journeys.json
 *   headRunMeta  GitHub's run object for head.run.id (only read when the PR changes `run`)
 *   runs         the finished, uncancelled runs on main in runRange(base, head), oldest first:
 *                [{ number, id, head_sha }]
 *   reports      Map<run number, Map<step, 'passed'|'failed'|'skipped'> | null>  (null: the report is gone)
 *   contains     (sha, runNumber) => true | false | undefined: does that run's commit contain sha?
 *   commitFiles  (sha) => [file] | undefined: the files a commit changes
 *   pull         { number, files } of the pull request being judged (files: what it changes against main, or undefined
 *                when unreadable), for an entry naming `strengthenedIn`; null when there is none (a run by hand)
 * Returns { ok, problems: [{ step?, why }], notes: [string] }.
 */
export function judgeBaselineChange({
  base,
  head,
  live,
  headRunMeta,
  runs,
  reports,
  contains = () => undefined,
  commitFiles = () => undefined,
  onMain = () => undefined,
  pull = null,
}) {
  const problems = [];
  const notes = [];
  const no = (why, step) => problems.push(step ? { step, why } : { why });
  const baseRun = base?.run?.number;
  const headRun = head?.run?.number;
  if (!Number.isInteger(headRun) || !head?.run?.id || !FULL_SHA.test(String(head?.run?.sha)))
    no('the baseline names no run (number, id and full sha)');
  const runChanged = JSON.stringify(base?.run) !== JSON.stringify(head?.run);
  if (runChanged && Number.isInteger(headRun)) {
    if (Number.isInteger(baseRun) && headRun < baseRun) no(`the baseline moves back from run ${baseRun} to run ${headRun}`);
    const why = namedRunProblem(head.run, headRunMeta);
    if (why) no(`the baseline is rewritten from ${why}; rule 1 needs a finished run on main`);
  }

  // What the runs read say about each step: the runs it passed in, and the runs whose report is gone.
  const passedIn = new Map();
  const gone = [];
  for (const r of runs) {
    const states = reports.get(r.number);
    if (states === null || states === undefined) {
      gone.push(r.number);
      continue;
    }
    for (const [step, s] of states) if (s === 'passed') passedIn.set(step, [...(passedIn.get(step) ?? []), r.number]);
  }
  const baseStates = reports.get(baseRun);
  const headStates = reports.get(headRun);

  const before = byStep(base?.steps);
  const after = byStep(head?.steps);
  const notBaselined = byStep(base?.notBaselined);
  const unseen = [];
  for (const [step, e] of after) {
    const was = before.get(step);
    if (e.state !== 'unbuilt' || was?.state === 'unbuilt') continue;
    // Rule 2: added as unbuilt, or turned into unbuilt.
    const what = was ? `turned from ${was.state} into unbuilt` : 'added as unbuilt';
    let passes = passedIn.get(step) ?? [];
    if (e.strengthenedBy !== undefined && e.strengthenedIn !== undefined) {
      no(`${what} names both strengthenedBy and strengthenedIn; name one`, step);
      continue;
    }
    // Where the stricter test is: a commit on main (strengthenedBy), or this pull request itself (strengthenedIn).
    const here = e.strengthenedIn !== undefined;
    if (e.strengthenedBy !== undefined || here) {
      const c = here ? null : String(e.strengthenedBy);
      const where = here ? `this pull request (#${e.strengthenedIn})` : `commit ${c.slice(0, 7)}`;
      if (here) {
        if (!Number.isSafeInteger(pull?.number)) {
          no(`${what} with strengthenedIn #${e.strengthenedIn}, but which pull request this is couldn't be read`, step);
          continue;
        }
        if (e.strengthenedIn !== pull.number) {
          no(
            `${what} with strengthenedIn #${e.strengthenedIn}, but this is pull request #${pull.number}: a stricter test already merged is named by its commit on main (strengthenedBy)`,
            step,
          );
          continue;
        }
      } else if (!FULL_SHA.test(c)) {
        no(`${what} after a stricter test, but strengthenedBy "${c}" is not a full sha`, step);
        continue;
      } else {
        // The runbook: "That commit must be on `main`". A commit only on a branch is contained by no run, so without this
        // every pass would read as "before the stricter test" and any green step could be listed.
        const isOnMain = onMain(c);
        if (isOnMain === undefined) no(`${what} after commit ${c.slice(0, 7)}, but whether it is on main couldn't be read`, step);
        else if (!isOnMain) {
          no(`${what} after commit ${c.slice(0, 7)}, which is not on main`, step);
          continue; // refused already; its passes would read as "before the stricter test" anyway
        }
      }
      const missing = ['blocker', 'lane', 'lastPassedRun'].filter((k) => e[k] === undefined || e[k] === '');
      if (missing.length) no(`${what} after a stricter test, without ${missing.join(', ')}`, step);
      // A stricter TEST venue (project-state decision PR #4573): named by the issues that show the real venue lacks the data.
      const venue = e.realVenueLacks !== undefined;
      if (
        venue &&
        !(Array.isArray(e.realVenueLacks) && e.realVenueLacks.length && e.realVenueLacks.every((n) => Number.isSafeInteger(n) && n > 0))
      )
        no(`${what} after a stricter TEST venue, but realVenueLacks names no issue number`, step);
      if (venue && !VENUE_STEPS.includes(step))
        no(`${what} after a stricter TEST venue, but project-state decision PR #4573 names only ${VENUE_STEPS.join(', ')}`, step);
      const files = here ? pull.files : commitFiles(c);
      if (files === undefined) no(`${what} after ${where}, whose files couldn't be read`, step);
      else if (venue) {
        if (!files.some((f) => f.startsWith(TEST_VENUE)))
          no(`${what} after a stricter TEST venue, but ${where} doesn't change the TEST venue (${TEST_VENUE})`, step);
        const product = files.filter((f) => isProductCode(f) && !f.startsWith(TEST_VENUE));
        if (here && product.length)
          no(
            `${what} after ${where}, which changes product code beside the TEST venue (${product.slice(0, 3).join(', ')}): a stricter test lands with its entries only beside no product change, so its red can't be a break; land the product change first`,
            step,
          );
      } else {
        if (!files.includes(e.file)) no(`${what} after ${where}, which doesn't change the step's file ${e.file}`, step);
        const product = files.filter(isProductCode);
        const p = e.priorTestProof;
        if (here && product.length)
          no(
            `${what} after ${where}, which changes product code (${product.slice(0, 3).join(', ')}): a stricter test lands with its entries only beside no product change, so its red can't be a break; land the product change first`,
            step,
          );
        else if (product.length && !(p?.mainSha && p?.command && p?.log))
          no(`${what} after ${where}, which changes product code (${product.slice(0, 3).join(', ')}), without a full priorTestProof`, step);
      }
      // Only a pass of the stricter test counts: a run whose commit contains strengthenedBy. No run on main holds a
      // change that isn't merged, so with strengthenedIn every pass is from before it.
      const kept = [];
      for (const n of here ? [] : passes) {
        const has = contains(c, n);
        if (has === undefined)
          no(`${what} after commit ${c.slice(0, 7)}, but whether run ${n} (where it passed) has that commit couldn't be read`, step);
        else if (has) kept.push(n);
      }
      passes = kept;
    } else {
      // What the files themselves record of a pass before the runs read: a regression passed on main by definition, and
      // the base's notBaselined and the entry's own lastPassedRun name a run it passed in.
      const nb = notBaselined.get(step);
      if (was?.state === 'regression') no(`${what}, but a regression entry passed on main before (issue #${was.issue ?? '?'})`, step);
      else if (nb) no(`${what}, but the base lists it in notBaselined: it passed on main in run ${nb.lastPassedRun ?? '?'}`, step);
      else if (e.lastPassedRun !== undefined) no(`${what}, but its own entry says it passed on main in run ${e.lastPassedRun}`, step);
    }
    if (passes.length) no(`${what}, but it passed on main in run ${passes.join(', ')}`, step);
    else if (gone.length) no(`${what}, but run ${gone.join(', ')} has no report, so a pass there can't be ruled out`, step);
    if (!baseStates?.has(step) || baseStates.get(step) === 'skipped') unseen.push(step);
  }
  for (const [step, e] of before) {
    if (after.has(step)) continue;
    // Rule 3: only a pass on main takes a step off.
    const passes = (passedIn.get(step) ?? []).filter((n) => n > baseRun);
    if (passes.length) continue;
    if (!live.has(step)) {
      notes.push(`${step} leaves the baseline as retired: it is no longer in ${JOURNEYS_PATH}`);
      continue;
    }
    const now = headStates?.get(step) ?? 'missing';
    no(`removed from the baseline (was ${e.state}) without a pass on main after run ${baseRun}: it is ${now} in run ${headRun}`, step);
  }
  if (unseen.length)
    notes.push(`not seen before run ${baseRun} (skipped or absent there, so older runs weren't read): ${sortSteps(unseen).join(', ')}`);
  return { ok: problems.length === 0, problems, notes };
}

export function render(result, { baseRun, headRun, changed }) {
  if (!changed) return `Journey baseline guard: OK. The PR doesn't change ${BASELINE_PATH}.`;
  const lines = [`Journey baseline guard: ${result.ok ? 'OK' : 'REFUSED'}. ${BASELINE_PATH} goes from run ${baseRun} to run ${headRun}.`];
  for (const p of result.problems) lines.push(`- ${p.step ? `${p.step}: ` : ''}${p.why}`);
  for (const n of result.notes) lines.push(`- note: ${n}`);
  if (!result.ok)
    lines.push(
      '',
      'Rule: docs/runbooks/regression-issue-state.md, "The journeys baseline". A step that has passed on main is never added as unbuilt; only a pass on main takes a step off; the file is rewritten from a finished run on main it names.',
    );
  return lines.join('\n');
}

/**
 * The runs a change must be judged against, by run number. An entry added as unbuilt (or turned into unbuilt) needs
 * every finished run on main from the base's named run to the newest, whatever run the head names: rule 2 is "a step
 * that has passed on main is never added as unbuilt", and a pass after the named run counts as much as one in it.
 * Otherwise the base's run to the head's run is enough.
 */
/** Fields no rule reads: a change to only these needs no run history, so the guard passes it without listing runs.
 *  `money` is the money rule's own answer (journey-verdict.mjs holds each entry to it) and `why` is the failure text.
 *  (Failure it prevents: on 22 Nov 2026 the base named run 1719, more than GitHub's 1,000 listed runs back, so every
 *  baseline change failed closed, including intafaced #9601, which only set 33 money flags to the rule's answer while
 *  that mismatch stopped every pull request whose pick held those steps.) */
export const HISTORY_FREE_FIELDS = ['money', 'why'];
export function needsHistory(base, head) {
  if (JSON.stringify(base.run ?? null) !== JSON.stringify(head.run ?? null)) return true;
  const strip = (e) => Object.fromEntries(Object.entries(e ?? {}).filter(([k]) => !HISTORY_FREE_FIELDS.includes(k)));
  const before = byStep(base.steps);
  const after = byStep(head.steps);
  if (before.size !== after.size) return true;
  for (const [step, e] of after) if (!before.has(step) || JSON.stringify(strip(e)) !== JSON.stringify(strip(before.get(step)))) return true;
  const rest = (b) => JSON.stringify(Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'steps')));
  return rest(base) !== rest(head);
}

export function runRange(base, head) {
  const from = base.run?.number;
  const before = byStep(base.steps);
  const addsUnbuilt = (head.steps ?? []).some((e) => e.state === 'unbuilt' && before.get(e.step)?.state !== 'unbuilt');
  return { from, to: addsUnbuilt ? Infinity : Math.max(from, head.run?.number ?? from), addsUnbuilt };
}

/**
 * The runs whose reports an added unbuilt entry needs read. When every entry the change adds (or turns) unbuilt names a
 * `strengthenedBy`, a pass counts only in a run whose commit contains it (judgeBaselineChange), and no run created before
 * the commit reached main can contain it; so the runs created before the earliest such commit landed (`landedAt(sha)`:
 * when GitHub merged the pull request whose merge commit it is, a time GitHub sets, never the commit's own dates, which
 * a rebase or a client can set later) are left unread. Otherwise, or when that time can't be read (a commit no pull
 * request merged), every run. When every such entry names `strengthenedIn`, only the baseline's own named run.
 * (Failure it prevents: the base names run 1719, about 2,500 runs on main back on 8 Dec
 * 2026, so adding the four steps project-state#4562 lists read every report and outran the gates job's 10 minutes.)
 */
export function runsToRead(runs, base, head, landedAt) {
  const before = byStep(base?.steps);
  const all = (head?.steps ?? []).filter((e) => e.state === 'unbuilt' && before.get(e.step)?.state !== 'unbuilt');
  // An entry naming strengthenedIn counts no pass on main (no run holds a change that isn't merged), so it needs no run.
  const added = all.filter((e) => e.strengthenedIn === undefined || e.strengthenedBy !== undefined);
  if (all.length && !added.length) return runs.filter((r) => r.number === head?.run?.number);
  if (!added.length || added.some((e) => !FULL_SHA.test(String(e.strengthenedBy ?? '')))) return runs;
  const dates = added.map((e) => Date.parse(String(landedAt(e.strengthenedBy) ?? '')));
  if (dates.some((d) => !Number.isFinite(d))) return runs;
  const from = Math.min(...dates);
  return runs.filter((r) => !(Date.parse(String(r.created_at ?? '')) < from));
}

// ── Reads ────────────────────────────────────────────────────────────────────

/**
 * The finished, uncancelled Real-app journeys runs on main numbered from..to, oldest first. Reads back one UTC day at a
 * time (`created=<day>`), newest first, until a day holds run `from` or an older one: GitHub returns at most 1,000 runs
 * for any filtered list, so one list over every day ended about 1,000 main runs back, and a baseline naming an older run
 * failed closed on every change (run 1719 on 22 Nov 2026, project-state#3692). A day is far under 1,000 runs; one at the
 * cap can't be read whole, so it fails closed.
 */
export function listRuns(gh, repo, from, to, { now = new Date(), maxDays = 90 } = {}) {
  const out = [];
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let d = 0; d < maxDays; d++, day.setUTCDate(day.getUTCDate() - 1)) {
    const date = day.toISOString().slice(0, 10);
    let oldest = Infinity;
    for (let page = 1; ; page++) {
      const got = ghJson(gh, [
        'api',
        `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?branch=main&status=completed&created=${date}&per_page=100&page=${page}`,
      ]);
      const runs = got.workflow_runs ?? [];
      for (const r of runs) {
        oldest = Math.min(oldest, r.run_number);
        if (r.run_number < from || r.run_number > to || r.head_branch !== 'main' || r.event === 'pull_request') continue;
        if (['cancelled', 'skipped'].includes(r.conclusion)) continue;
        out.push({ number: r.run_number, id: r.id, head_sha: r.head_sha, created_at: r.created_at });
      }
      if (runs.length < 100) break;
      if (page === 10) throw new Error(`1,000 or more runs on main finished on ${date}; that day's list can't be read whole`);
    }
    if (oldest <= from) return out.sort((a, b) => a.number - b.number);
  }
  throw new Error(`run ${from} is more than ${maxDays} days of runs back; read fewer runs or raise maxDays`);
}

/** One run's step states from its `real-app-journeys` artifact, or null when the report is gone. */
export function readReport(gh, repo, id) {
  const dir = mkdtempSync(join(tmpdir(), 'baseline-guard-'));
  try {
    const r = gh(['run', 'download', String(id), '--repo', repo, '--name', JOURNEYS_ARTIFACT, '--dir', dir], { allowFail: true });
    const file = join(dir, 'report.json');
    if (r.status !== 0 || !existsSync(file)) return null;
    return stepStates(JSON.parse(readFileSync(file, 'utf8')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The pull request this run judges, for an entry naming `strengthenedIn`: its number from the event GitHub gives the job,
 * and the files it changes, read from this checkout (the pull request merged onto main) against main. Null off a pull
 * request; `files` undefined when git can't say.
 */
function livePull(baseRef) {
  let number;
  try {
    number = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH ?? '', 'utf8'))?.pull_request?.number;
  } catch {
    return null;
  }
  if (!Number.isSafeInteger(number)) return null;
  let files;
  try {
    files = execFileSync('git', ['diff', '--name-only', baseRef, 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 })
      .split('\n')
      .filter(Boolean);
  } catch {
    files = undefined;
  }
  return { number, files };
}
/** `--pull <number>=<a JSON list of the files it changes>`, offline. */
function offlinePull(o) {
  if (!o.pull) return null;
  const [n, f] = o.pull.split('=');
  return { number: Number(n), files: JSON.parse(readFileSync(f, 'utf8')) };
}

function parseArgs(argv) {
  const o = {
    repo: process.env.REPO || process.env.GITHUB_REPOSITORY || 'INTAFACED/intafaced',
    baseRef: 'origin/main',
    reports: [],
    contains: [],
    commitFiles: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--repo') o.repo = argv[++i];
    else if (a === '--base-ref') o.baseRef = argv[++i];
    else if (a === '--base-file') o.baseFile = argv[++i];
    else if (a === '--head-file') o.headFile = argv[++i];
    else if (a === '--journeys-file') o.journeysFile = argv[++i];
    else if (a === '--runs-file') o.runsFile = argv[++i];
    else if (a === '--report') o.reports.push(argv[++i]);
    else if (a === '--contains') o.contains.push(argv[++i]);
    else if (a === '--commit-files') o.commitFiles.push(argv[++i]);
    else if (a === '--pull') o.pull = argv[++i];
    else throw new Error(`unknown argument: ${a}`);
  }
  o.offline = Boolean(o.baseFile);
  if (o.offline && !(o.headFile && o.journeysFile && o.runsFile))
    throw new Error('offline needs --base-file, --head-file, --journeys-file and --runs-file');
  return o;
}

async function main() {
  let o;
  try {
    o = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`journey-baseline-guard: ${e.message}`);
    return 2;
  }
  try {
    const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
    const baseText = o.offline
      ? readFileSync(o.baseFile, 'utf8')
      : execFileSync('git', ['show', `${o.baseRef}:${BASELINE_PATH}`], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 });
    const headText = readFileSync(o.offline ? o.headFile : BASELINE_PATH, 'utf8');
    const base = JSON.parse(baseText);
    const head = JSON.parse(headText);
    const changed = baseText !== headText;
    if (!changed) {
      console.log(render(null, { changed }));
      return 0;
    }
    if (!needsHistory(base, head)) {
      console.log(
        `journey-baseline-guard: only ${HISTORY_FREE_FIELDS.join(' and ')} changed; no rule reads them, so no run history is needed`,
      );
      return 0;
    }
    const live = liveSteps(read(o.offline ? o.journeysFile : JOURNEYS_PATH));
    const { from, to, addsUnbuilt } = runRange(base, head);
    let runs, reports, headRunMeta, contains, commitFiles, onMain;
    if (o.offline) {
      const listed = read(o.runsFile);
      runs = listed.filter((r) => r.number >= from && r.number <= to).sort((a, b) => a.number - b.number);
      headRunMeta = listed.find((r) => r.id === head.run?.id)?.meta;
      const given = new Map(o.reports.map((s) => s.split('=')).map(([n, f]) => [Number(n), f]));
      reports = new Map(runs.map((r) => [r.number, given.has(r.number) ? stepStates(read(given.get(r.number))) : null]));
      const facts = new Map(o.contains.map((s) => s.split('=')).map(([k, v]) => [k, v === 'yes']));
      contains = (sha, n) => facts.get(`${sha}@${n}`);
      onMain = (sha) => facts.get(`${sha}@main`);
      const files = new Map(o.commitFiles.map((x) => x.split('=')).map(([sha, f]) => [sha, read(f)]));
      commitFiles = (sha) => files.get(sha);
    } else {
      const gh = makeGh();
      // An entry added after a stricter test needs only the runs that can contain that commit (runsToRead).
      const landedAt = (sha) => {
        const r = gh(
          ['api', `repos/${o.repo}/commits/${sha}/pulls`, '--jq', `[.[] | select(.merge_commit_sha == "${sha}") | .merged_at][0] // ""`],
          { allowFail: true },
        );
        return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : undefined;
      };
      runs = runsToRead(listRuns(gh, o.repo, from, to), base, head, landedAt);
      headRunMeta =
        JSON.stringify(base.run) === JSON.stringify(head.run)
          ? undefined
          : ghJson(gh, ['api', `repos/${o.repo}/actions/runs/${head.run.id}`]);
      // Only an entry added as unbuilt needs every run in the range; a removal needs a pass after the base's run, which
      // the PR's named run usually shows. So the range is read only when it is needed (a long range costs a minute per
      // 20 to 30 reports, against the gates job's 10-minute limit).
      const needsRange = addsUnbuilt;
      const headStates = runs.some((r) => r.number === head.run?.number) ? readReport(gh, o.repo, head.run.id) : undefined;
      reports = new Map(
        runs.map((r) => [r.number, r.number === head.run?.number ? headStates : needsRange ? readReport(gh, o.repo, r.id) : undefined]),
      );
      if (!needsRange) {
        const quick = judgeBaselineChange({
          base,
          head,
          live,
          headRunMeta,
          runs: runs.filter((r) => r.number === head.run?.number),
          reports,
        });
        if (!quick.ok) for (const r of runs) if (reports.get(r.number) === undefined) reports.set(r.number, readReport(gh, o.repo, r.id));
      }
      const shaOf = new Map(runs.map((r) => [r.number, r.head_sha]));
      // GitHub's compare from the commit to the run's head: "ahead" or "identical" means the run has the commit.
      contains = (sha, n) => {
        const r = gh(['api', `repos/${o.repo}/compare/${sha}...${shaOf.get(n)}`, '--jq', '.status'], { allowFail: true });
        const status = r.status === 0 ? r.stdout.trim() : '';
        return status ? ['ahead', 'identical'].includes(status) : undefined;
      };
      // On main: main's head contains the commit (the same compare, against the base ref's sha).
      const mainSha = execFileSync('git', ['rev-parse', o.baseRef], { encoding: 'utf8' }).trim();
      onMain = (sha) => {
        const r = gh(['api', `repos/${o.repo}/compare/${sha}...${mainSha}`, '--jq', '.status'], { allowFail: true });
        const status = r.status === 0 ? r.stdout.trim() : '';
        return status ? ['ahead', 'identical'].includes(status) : undefined;
      };
      // A commit's first 300 files (GitHub's limit on one page); a longer one reads as unreadable, so it fails closed.
      commitFiles = (sha) => {
        const r = gh(['api', `repos/${o.repo}/commits/${sha}`, '--jq', '[.files[].filename]'], { allowFail: true });
        let files;
        try {
          files = r.status === 0 ? JSON.parse(r.stdout) : undefined;
        } catch {
          files = undefined;
        }
        return Array.isArray(files) && files.length < 300 ? files : undefined;
      };
    }
    const pull = o.offline ? offlinePull(o) : livePull(o.baseRef);
    const result = judgeBaselineChange({ base, head, live, headRunMeta, runs, reports, contains, commitFiles, onMain, pull });
    console.log(render(result, { baseRun: from, headRun: head.run?.number, changed }));
    return result.ok ? 0 : 1;
  } catch (e) {
    console.error(`journey-baseline-guard: ${e.message}`);
    return e instanceof GitHubRefusalError ? 3 : 2;
  }
}

// realpath: on macOS /tmp is /private/tmp, so a plain comparison of the two paths never matched there.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exit(await main());
}
