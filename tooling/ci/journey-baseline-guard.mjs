#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JOURNEYS_ARTIFACT, testsOf } from './journey-verdict.mjs';
import { GitHubRefusalError, makeGh, ghJson } from '../scripts/gate-gh.mjs';

export const BASELINE_PATH = 'docs/runbooks/journey-baseline.json';
export const JOURNEYS_PATH = 'docs/roadmap/journeys.json';
export const JOURNEYS_WORKFLOW_PATH = '.github/workflows/real-app-journeys.yml';
const FULL_SHA = /^[0-9a-f]{40}$/;
export const TEST_VENUE = 'packages/venue-sim/';
export const VENUE_STEPS = ['J-derivatives-07#6', 'J-derivatives-07#7', 'J-derivatives-27#9', 'J-derivatives-27#10'];
const PRODUCT_ROOTS = /^(apps|services|packages)\//;
const TEST_PATH = [/(^|\/)(test|tests|__tests__|testing)\//, /\.(test|spec)\.[^/]*$/, /\.pw\.mjs$/, /\.journey\.ts$/];
export const isProductCode = (f) => PRODUCT_ROOTS.test(f) && !TEST_PATH.some((re) => re.test(f));
const byStep = (list) => new Map((list ?? []).map((e) => [e.step, e]));
const sortSteps = (keys) => [...keys].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** Each step's state in a run's report. A pass that needed its retry is no pass here. */
export function stepStates(report) {
  const states = new Map();
  for (const { step, state } of testsOf(report)) {
    if (!step) continue;
    const now = state === 'flaky' ? 'failed' : state;
    const had = states.get(step);
    states.set(step, ['failed', 'passed'].find((s) => had === s || now === s) ?? 'skipped');
  }
  return states;
}

export function liveSteps(journeys) {
  const list = Array.isArray(journeys) ? journeys : [];
  return new Set(list.filter((j) => !j.deferred).flatMap((j) => (j.steps ?? []).filter((s) => !s.deferred).map((s) => `${j.id}#${s.n}`)));
}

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
    const what = was ? `turned from ${was.state} into unbuilt` : 'added as unbuilt';
    let passes = passedIn.get(step) ?? [];
    if (e.strengthenedBy !== undefined && e.strengthenedIn !== undefined) {
      no(`${what} names both strengthenedBy and strengthenedIn; name one`, step);
      continue;
    }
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
        const isOnMain = onMain(c);
        if (isOnMain === undefined) no(`${what} after commit ${c.slice(0, 7)}, but whether it is on main couldn't be read`, step);
        else if (!isOnMain) {
          no(`${what} after commit ${c.slice(0, 7)}, which is not on main`, step);
          continue;
        }
      }
      const missing = ['blocker', 'lane', 'lastPassedRun'].filter((k) => e[k] === undefined || e[k] === '');
      if (missing.length) no(`${what} after a stricter test, without ${missing.join(', ')}`, step);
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
      const kept = [];
      for (const n of here ? [] : passes) {
        const has = contains(c, n);
        if (has === undefined)
          no(`${what} after commit ${c.slice(0, 7)}, but whether run ${n} (where it passed) has that commit couldn't be read`, step);
        else if (has) kept.push(n);
      }
      passes = kept;
    } else {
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

export function runsToRead(runs, base, head, landedAt) {
  const before = byStep(base?.steps);
  const all = (head?.steps ?? []).filter((e) => e.state === 'unbuilt' && before.get(e.step)?.state !== 'unbuilt');
  const added = all.filter((e) => e.strengthenedIn === undefined || e.strengthenedBy !== undefined);
  if (all.length && !added.length) return runs.filter((r) => r.number === head?.run?.number);
  if (!added.length || added.some((e) => !FULL_SHA.test(String(e.strengthenedBy ?? '')))) return runs;
  const dates = added.map((e) => Date.parse(String(landedAt(e.strengthenedBy) ?? '')));
  if (dates.some((d) => !Number.isFinite(d))) return runs;
  const from = Math.min(...dates);
  return runs.filter((r) => !(Date.parse(String(r.created_at ?? '')) < from));
}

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
      contains = (sha, n) => {
        const r = gh(['api', `repos/${o.repo}/compare/${sha}...${shaOf.get(n)}`, '--jq', '.status'], { allowFail: true });
        const status = r.status === 0 ? r.stdout.trim() : '';
        return status ? ['ahead', 'identical'].includes(status) : undefined;
      };
      const mainSha = execFileSync('git', ['rev-parse', o.baseRef], { encoding: 'utf8' }).trim();
      onMain = (sha) => {
        const r = gh(['api', `repos/${o.repo}/compare/${sha}...${mainSha}`, '--jq', '.status'], { allowFail: true });
        const status = r.status === 0 ? r.stdout.trim() : '';
        return status ? ['ahead', 'identical'].includes(status) : undefined;
      };
      // External: GitHub's commit API returns at most 300 files per commit.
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

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  process.exit(await main());
}
