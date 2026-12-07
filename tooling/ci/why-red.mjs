#!/usr/bin/env node
/**
 * WHY RED — one short answer to "why are this PR's checks not green?", for agents that pay for every line they read.
 *
 *   node tooling/ci/why-red.mjs 6064            a PR number (its current head)
 *   node tooling/ci/why-red.mjs <40-char sha>   one commit
 *   node tooling/ci/why-red.mjs --orphans       every open PR nobody has pushed to since its CI run went stale
 *
 * The repository is `-R owner/name` (or `--repo`), else the current checkout's `origin`, else INTAFACED/intafaced: from a
 * project-state or claude-hub worktree, `node ~/code/intafaced/tooling/ci/why-red.mjs <PR>` reads that repository's PR.
 *
 * Measured on 2026-10-23 across ten thread transcripts: a red CI took 7 to 10 calls and 30-40K characters to explain,
 * because the tail of a job log is runner cleanup (Postgres checkpoints, git), so threads fetched 3,000 and then 40,000
 * lines. The errors are already on GitHub as annotations (vitest's FAIL lines, the type errors and failed gates CI now
 * prints). This reads those, plus the job steps where a red job left none, and prints one verdict:
 *
 *   GREEN    every check passed on the head.
 *   RUNNING  some checks have not finished; the lines say which.
 *   REVIEW   every check is green except the merge seal, which only waits for the independent review of this head.
 *   RESEAL   the review is in but the seal stayed red and the sign-off workflow could not re-run it: re-run it once.
 *   RED      the lines say what failed.
 *   SUPERSEDED  a newer push to the PR cancelled this head's run.
 *   JUDGE DOWN  every red check stopped on GitHub's spent hourly API budget (api-budget.mjs): nothing to fix; re-run
 *               them once after the reset, never a push (project-state AGENTS.md, "How work flows" 7).
 *
 * Before the verdict, a STALE line names any run on the head whose current attempt started more than three hours after the
 * run was made: a re-run tests the merge commit made then, against main as it was then (30 Oct: #6831, #6832 and #6834
 * re-ran runs from before the pause and hung or failed).
 *
 * `--orphans` lists every open PR whose head's newest CI run was made more than three hours ago and was re-run more than
 * three hours after that, in a job other than the seal: nobody has pushed to it, and the re-run tests an old merge commit.
 * #6831, #6832 and #6834 sat 10.8 hours like that after their author sessions ended at the pause; this names them in one
 * call.
 *
 * A red "Real-app journeys" check on a PR also gets its steps from the run's merged report (the `real-app-journeys`
 * artifact): per failed step, the test line it stopped on and what Playwright said there. CI keeps no trace (`--trace
 * off`: a trace would carry the TEST session into a public artifact), so the report is the record. A step is marked a
 * hypothesis unless the PR's previous head with a journeys run failed it too; when that head was red, a PREMISE line says
 * to test what both fixes assumed before the next push (pstack attack-the-premise; on #8802 J-portfolio-01 #5 failed on
 * three heads in a row at three different lines), and a LAST GREEN line names the PR's newest head where the check passed.
 *
 * A red journey step the seal passed over as main's (red on main's newest run too, outside this PR's area: the seal's
 * notice, journey-seal.mjs mainsNotices) gets a MAIN'S line: not the builder's to fix (project-state#4141). When every
 * red is such a step, the verdict is MAIN'S, not RED.
 *
 * A red job whose annotations name no file and line also gets its failed step's own lines from the job log (logLines):
 * the lines that say fail, error or refused, then the step's last lines. Builders read raw job logs 854 times in 14 days
 * (21 Nov to 5 Dec), 30 of them within three calls of this script, and gh 2.105 refused 159 of those reads for the log's
 * terminal colour codes; this reads the log once with `--allow-escape-sequences` and strips them.
 *
 * Read only: it changes no check and no result. A 403 or 429 from GitHub stops it (tooling/scripts/gate-gh.mjs), never
 * retried: the lines read before it are printed, then a REFUSED line with GitHub's words and, for the spent hourly budget,
 * its reset time (`gh api rate_limit`, which costs no call).
 */
import { runJobsSync } from './run-jobs.mjs';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { ghJson, makeGh } from '../scripts/gate-gh.mjs';
import { BUDGET_TITLE, isBudgetText } from './api-budget.mjs';
import { MAINS_TITLE } from './journey-seal.mjs';

export const SEAL = 'CI merge seal';
/** The App that posts the seal's verdict too (seal-app-check.mjs APP_SLUG). */
const SEAL_APP_SLUG = 'intafaced-merge-seal';
export const REVIEW_STATUS = 'Independent review';
export const RERUN_STATUS = 'Seal re-run'; // the retired review-signoff.mjs posted it red when it could not re-run the seal; old heads may still carry it
export const REVIEW_MISSING = 'Review sign-off missing'; // the annotation title review-marker.mjs prints
export const JOURNEYS = 'Real-app journeys'; // the scoreboard job: its run's `real-app-journeys` artifact holds report.json
const MAX_LINES = 8;
const MAX_STEPS = 4;
const HISTORY = 10; // earlier heads read for the previous journeys run and the last green one
const WIDTH = 200;

const GREEN = new Set(['success', 'neutral', 'skipped']);
const STALE_MS = 3 * 60 * 60_000;

/** The Actions run id a check run belongs to, from its details URL, or null for another app's check. */
export function runIdOf(check) {
  return /\/actions\/runs\/(\d+)/.exec(check?.details_url ?? '')?.[1] ?? null;
}

/**
 * One line per pull_request run, red or running in a job other than the seal, whose current attempt started more than
 * STALE_MS after the run was made. The sign-off workflow's own re-run of the seal never counts (it reads only the
 * jobs' results), and a prompt confirmation re-run (AGENTS.md, "How work flows" 8) is not stale.
 */
export function staleLines(runs = {}, checks = []) {
  const out = [];
  for (const [id, r] of Object.entries(runs)) {
    if (!r || r.event !== 'pull_request' || !(r.run_attempt > 1)) continue;
    if (!(Date.parse(r.run_started_at) - Date.parse(r.created_at) > STALE_MS)) continue;
    const jobs = checks.filter((c) => runIdOf(c) === id && c.name !== SEAL && (c.status !== 'completed' || !GREEN.has(c.conclusion)));
    if (jobs.length === 0) continue;
    out.push(
      `STALE    run ${id} is attempt ${r.run_attempt} of a run made ${r.created_at}: it tests the merge commit made then, against main as it was then (AGENTS.md, How work flows 4, says when to merge main).`,
    );
  }
  return out;
}

/**
 * One line per open PR whose head's newest pull_request CI run was made more than STALE_MS before `now` and whose current
 * attempt started more than STALE_MS after the run was made and re-ran a job other than the seal: nobody has pushed that
 * head since, and the re-run tests an old merge commit. A prompt confirmation re-run and the sign-off workflow's re-run
 * of the seal are not orphans, the same rule staleLines keeps. `prs` are `{ number, title, headSha }`; `runs` maps a head
 * sha to `{ run, jobs }` (jobs: that attempt's jobs), `null` when the head has no CI run, or `undefined` when it could not
 * be read, which is named, never passed as fine.
 */
export function orphanLines(prs = [], runs = {}, now = Date.now()) {
  const out = [];
  const unread = [];
  for (const pr of prs) {
    if (runs[pr.headSha] === undefined) {
      unread.push(pr.number);
      continue;
    }
    const { run: r, jobs = [] } = runs[pr.headSha] ?? {};
    if (!r || !(r.run_attempt > 1) || !(now - Date.parse(r.created_at) > STALE_MS)) continue;
    if (!(Date.parse(r.run_started_at) - Date.parse(r.created_at) > STALE_MS)) continue;
    if (!jobs.some((j) => j.run_attempt === r.run_attempt && j.name !== SEAL)) continue;
    const hours = ((now - Date.parse(r.created_at)) / 3_600_000).toFixed(1);
    out.push(
      `ORPHAN   #${pr.number} CI run ${r.id} was made ${hours}h ago (${r.created_at}) and re-run as attempt ${r.run_attempt} with no push since. ${pr.title}`.slice(
        0,
        WIDTH,
      ),
    );
  }
  if (unread.length > 0) out.push(`UNREAD   the CI runs of #${unread.join(', #')} could not be read: run --orphans again.`);
  else if (out.length === 0) out.push('NO ORPHANS: no open PR has an old CI run that was re-run with no push since.');
  return out;
}

/** The open PRs and, for each head, its newest CI run and that attempt's jobs, read with `gh api` (REST only). */
export function collectOrphans(gh, repo) {
  const prs = [];
  for (let page = 1; ; page++) {
    const batch = ghJson(gh, ['api', `repos/${repo}/pulls?state=open&per_page=100&page=${page}`]);
    prs.push(...batch.map((p) => ({ number: p.number, title: p.title, headSha: p.head.sha })));
    if (batch.length < 100) break;
  }
  const read = (path) => {
    const r = gh(['api', path], { allowFail: true });
    return r.status === 0 ? JSON.parse(r.stdout) : undefined;
  };
  // The CI workflow's recent pull_request runs in one listing (newest first), then one read per head it did not cover.
  const newest = {};
  const listed = read(`repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&per_page=100`);
  for (const w of listed?.workflow_runs ?? []) newest[w.head_sha] ??= w;
  const runs = {};
  for (const { headSha } of prs) {
    let run = newest[headSha];
    if (!run) {
      const one = read(`repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&head_sha=${headSha}&per_page=1`);
      if (one === undefined) continue; // unread: orphanLines names it
      run = one.workflow_runs?.[0] ?? null;
    }
    if (!run) {
      runs[headSha] = null;
      continue;
    }
    // Only a candidate needs its attempt's jobs, to tell a re-run of the tests from the sign-off workflow's seal re-run.
    const candidate = run.run_attempt > 1 && Date.parse(run.run_started_at) - Date.parse(run.created_at) > STALE_MS;
    if (!candidate) {
      runs[headSha] = { run, jobs: [] };
      continue;
    }
    const jobs = runJobsSync(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, read);
    if (jobs !== null) runs[headSha] = { run, jobs };
  }
  return { prs, runs };
}

/** One annotation as one short line, or null for runner boilerplate that names nothing. */
export function annotationLine(a) {
  if (a.annotation_level !== 'failure') return null;
  let msg = String(a.message ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!msg || /^Process completed with exit code \d+\.?$/.test(msg)) return null;
  // turbo's "command (/home/runner/.../services/svc-support) .../pnpm run typecheck exited (1)"
  const cmd = /^command \(.*\/([^/)]+)\) .*\brun (\S+) exited \((\d+)\)$/.exec(msg);
  if (cmd) msg = `${cmd[1]}: ${cmd[2]} failed (exit ${cmd[3]})`;
  const where = a.path && a.path !== '.github' ? `${a.path}${a.start_line ? `:${a.start_line}` : ''} ` : '';
  const title = a.title && !msg.startsWith(a.title) ? `${a.title}: ` : '';
  return `${where}${title}${msg}`.slice(0, WIDTH);
}

/**
 * One check run per name, the newest. A workflow that ran twice on a head (a re-run, or a re-triggered event) leaves
 * both runs in the list, and the older red one no longer counts.
 */
export function latestPerName(checks) {
  const newest = new Map();
  const key = (c) => [c.started_at ?? '', c.id];
  for (const c of checks) {
    const seen = newest.get(c.name);
    const [ct, ci] = key(c);
    const [st, si] = seen ? key(seen) : ['', -1];
    if (!seen || ct > st || (ct === st && ci > si)) newest.set(c.name, c);
  }
  return [...newest.values()];
}

/**
 * A red check stopped on the spent hourly API budget alone: it has error lines (annotationLine) and every one says so
 * (api-budget.mjs). One line of its own beside them (a test that failed, a step not proven) keeps it a plain red.
 */
export function budgetRed(anns = []) {
  const said = anns.filter((a) => annotationLine(a));
  // By the title our own checks write alone: a test failure that quotes GitHub's words is the change's own red (review R1).
  const isBudget = (a) => a.title === BUDGET_TITLE;
  return said.length > 0 && said.every(isBudget);
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'); // terminal colour codes in Playwright's messages

const STAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/; // each job-log line's timestamp
// A line that says what failed, strongest first: a test runner's FAIL, an error or a traceback, then any line naming a failure.
const SAYS_HARD =
  /^(FAIL\b|FAILED\b|not ok\b|[✗✖✘×]|[1-9]\d* failed\b|Traceback\b|File ".+", line \d+|[\w.]*(Error|Exception)\b|error(\[[\w-]+\])?:|thread '.*' panicked)/;
const SAYS = /\b(fail(s|ed|ing|ure|ures)?|errors?|refus\w*|missing|exceeded|denied|cannot|could not|unable|expected)\b/i;
const PASSED = /^(PASS\b|pass\b|ok\b|[✓√])/; // a passing test's line, even when its title says "refuses"
const TAIL = 3;

/**
 * A failed job's own lines from its log: the step that ended in `Process completed with exit code`, from the end of
 * its command's echo to that line, each line once, timestamps and colour codes off. Lines that say what failed (SAYS_HARD
 * first, then SAYS) and the step's last TAIL lines, never a passing test's line or a `…: 0` count, in log order,
 * at most MAX_LINES. Empty when the log has no failed step.
 */
export function logLines(log) {
  const lines = String(log ?? '')
    .split('\n')
    .map((l) => l.replace(STAMP, '').replace(ANSI, '').trim());
  let end = lines.findIndex((l) => l.startsWith('##[error]Process completed with exit code'));
  if (end < 0) end = lines.findIndex((l) => l.startsWith('##[error]'));
  if (end < 0) return [];
  let start = 0;
  for (let i = end - 1; i >= 0; i--)
    if (lines[i].startsWith('##[group]Run ')) {
      start = i;
      break;
    }
  const echoEnd = lines.findIndex((l, i) => i > start && i < end && l === '##[endgroup]');
  const body = [...new Set(lines.slice(echoEnd >= 0 ? echoEnd + 1 : start, end).filter((l) => l && !l.startsWith('##[')))];
  const quiet = (l) => PASSED.test(l) || /:\s*\**0\**\.?$/.test(l); // a pass, or a count of none
  const pick = (re) => body.flatMap((l, i) => (re.test(l) && !quiet(l) ? [i] : []));
  // A weak match longer than a line of output is prose (the journeys verdict explains each section), not a failure.
  const weak = pick(SAYS).filter((i) => body[i].length <= WIDTH * 0.8);
  const said = [...new Set([...pick(SAYS_HARD), ...weak])].slice(0, MAX_LINES - TAIL);
  const tail = pick(/./).slice(-TAIL);
  return [...new Set([...said, ...tail])].sort((a, b) => a - b).map((i) => body[i].slice(0, WIDTH));
}

/**
 * Each failed journey step in a Playwright JSON report: its title, the repo path and line it stopped on, that source
 * line, and what Playwright said (the error's first line, its Expected, Received and Locator). A timed-out step names
 * the action it was waiting on, from the error that carries a location. `null` for no report.
 */
export function journeyFailures(report) {
  if (!report) return null;
  const out = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? [])
      for (const t of spec.tests ?? []) {
        if (t.status !== 'unexpected') continue;
        const errors = (t.results?.at(-1)?.errors ?? []).map((e) => ({ ...e, message: String(e.message ?? '').replace(ANSI, '') }));
        const at = errors.find((e) => e.location) ?? errors[0];
        const lines = (at?.message ?? '').split('\n');
        // Expected and Received before the Locator: a long locator would push them past WIDTH.
        const part = (re) => lines.filter((l) => re.test(l)).map((l) => l.replace(/\s+/g, ' '));
        const said = [
          lines[0].replace(/^Error: /, ''),
          ...part(/^Expected[\w ]*:/),
          ...part(/^Received[\w ]*:/),
          ...part(/^Locator:/),
        ].join('; ');
        const timedOut = errors.some((e) => /^Test timeout of \d+ms exceeded/.test(e.message)) && at !== errors[0];
        out.push({
          title: spec.title,
          file: (at?.location?.file ?? spec.file ?? '').replace(/^.*?\/(?=(apps|services|packages|tooling)\/)/, ''),
          line: at?.location?.line ?? null,
          source: /^> *\d+ \| (.*)$/m.exec(at?.message ?? '')?.[1]?.trim() ?? '',
          said: `${timedOut ? 'timed out waiting on: ' : ''}${said}`,
        });
      }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return out;
}

/**
 * The lines under a red journeys check: each failed step (hypothesis, or compared with the previous head's failure of
 * the same step), the PREMISE line when the PR's previous head with a journeys run was red, and the LAST GREEN head.
 * @param {{ failures: ReturnType<typeof journeyFailures>, prev?: { sha: string, conclusion: string, failures: any[] | null } | null,
 *   green?: string | null, read?: number }} j
 */
export function journeyLines({ failures, prev = null, green = null, read = 0 }) {
  const out = [];
  const cut = (l) => l.slice(0, WIDTH);
  if (failures === null) out.push('         the run kept no journeys report (shards cancelled, or the artifact expired): no step to name');
  for (const f of (failures ?? []).slice(0, MAX_STEPS)) {
    out.push(cut(`STEP     ${f.title}`));
    out.push(cut(`         ${f.file}:${f.line ?? '?'}: ${f.source}`));
    out.push(cut(`         ${f.said}`));
    const before = prev?.failures?.find((p) => p.title === f.title);
    out.push(
      cut(
        before
          ? `         compared: it failed on ${prev.sha.slice(0, 12)} too, at ${before.file}:${before.line ?? '?'}: ${before.said}`
          : "         hypothesis: where it stopped, not yet why (no earlier head's failure of this step to compare)",
      ),
    );
  }
  if ((failures?.length ?? 0) > MAX_STEPS) out.push(`         ... ${failures.length - MAX_STEPS} more steps failed`);
  if (prev?.conclusion === 'failure') {
    const same = (failures ?? []).filter((f) => prev.failures?.some((p) => p.title === f.title)).length;
    out.push(
      cut(
        `PREMISE  ${JOURNEYS} was red on the previous head ${prev.sha.slice(0, 12)} too${same ? ` (${same} of these steps)` : ''}: the fix since did not hold. Write down what both fixes assumed and test it before the next push.`,
      ),
    );
  }
  if (read > 0)
    out.push(
      green
        ? `LAST GREEN  ${JOURNEYS} passed on this PR at ${green.slice(0, 12)}`
        : `LAST GREEN  none: ${JOURNEYS} passed on none of the ${read} earlier heads read`,
    );
  return out;
}

/** The step ids (`J-x-01#3`) of a journeys report's failed steps, from their titles (`J-x-01 #3 …`); null for an untitled one. */
const stepOf = (title) => {
  const m = /^(J-[\w-]+) #(\d+)\b/.exec(String(title ?? ''));
  return m ? `${m[1]}#${m[2]}` : null;
};

/**
 * The seal's main's notices on its check (journey-seal.mjs mainsNotices), as step → { issue }: the reds the seal itself
 * passed over as main's. Nothing else names a red main's here.
 */
export function mainsSteps(annotations = []) {
  const out = new Map();
  for (const a of annotations) {
    if (a?.annotation_level !== 'notice' || !String(a.title ?? '').startsWith(MAINS_TITLE)) continue;
    const step = String(a.title).slice(MAINS_TITLE.length).trim();
    if (!/^J-[\w-]+#\d+$/.test(step)) continue;
    out.set(step, { issue: /#(\d+) tracks it/.exec(String(a.message ?? ''))?.[1] ?? null });
  }
  return out;
}

/**
 * One MAIN'S line per main's step: an armed, ready PR needs nothing (journeys-revive.mjs gives it a fresh head once main
 * loses the red); a draft or unarmed one merges main after main's fix lands.
 */
export function mainsLines(mains, pull = null) {
  const waits = pull && !pull.draft && pull.armed;
  const todo = waits
    ? 'the factory gives an armed PR a fresh head once main loses it (journeys-revive.mjs), nothing to do'
    : 'merge main after its fix lands';
  return [...mains].map(([step, { issue }]) =>
    `MAIN'S   ${step}: red on main too${issue ? ` (#${issue})` : ''}, not yours: don't fix it here; ${todo}`.slice(0, WIDTH),
  );
}

/** A run's merged journeys report (report.json in its `real-app-journeys` artifact), or null when it kept none. */
export function readJourneyReport(gh, repo, runId) {
  const dir = mkdtempSync(join(tmpdir(), 'why-red-'));
  try {
    const r = gh(['run', 'download', String(runId), '-R', repo, '-n', 'real-app-journeys', '-D', dir], { allowFail: true });
    return r.status === 0 ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : null;
  } catch (e) {
    if (e?.name === 'GitHubRefusalError') throw e;
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A head's finished journeys runs (success or failure), newest first; a cancelled PR run that a hand-run stood for is not one. */
function journeyRuns(gh, repo, sha) {
  const runs = ghJson(gh, ['api', `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?head_sha=${sha}&per_page=20`]);
  return (runs.workflow_runs ?? []).filter((r) => r.status === 'completed' && ['success', 'failure'].includes(r.conclusion));
}

/**
 * journeyLines' input for a red journeys check on PR `pr`: the failures of the head's red run that kept a report (the
 * check's own run first: a PR run whose shards were cancelled keeps none, while the hand-run on that head does), then
 * the PR's earlier heads newest first (at most HISTORY) for the nearest with a finished journeys run and the nearest
 * green one.
 */
export function collectJourneys(gh, repo, pr, sha, runId) {
  const reds = journeyRuns(gh, repo, sha)
    .filter((r) => r.conclusion === 'failure')
    .map((r) => String(r.id));
  let failures = null;
  for (const id of new Set([runId, ...reds].filter(Boolean))) if ((failures = journeyFailures(readJourneyReport(gh, repo, id)))) break;
  const shas = ghJson(gh, ['api', `repos/${repo}/pulls/${pr}/commits?per_page=100`]).map((c) => c.sha);
  const earlier = shas
    .slice(0, Math.max(0, shas.indexOf(sha)))
    .reverse()
    .slice(0, HISTORY);
  let prev = null;
  let green = null;
  let read = 0;
  for (const s of earlier) {
    read++;
    const run = journeyRuns(gh, repo, s)[0];
    if (!run) continue;
    prev ??= {
      sha: s,
      conclusion: run.conclusion,
      failures: run.conclusion === 'failure' ? journeyFailures(readJourneyReport(gh, repo, run.id)) : [],
    };
    if (run.conclusion === 'success') {
      green = s;
      break;
    }
  }
  return { failures, prev, green, read };
}

/**
 * The verdict and its lines.
 * @param {{ sha: string, checks: Array<{id:number,name:string,status:string,conclusion:string|null}>,
 *   annotations: Record<number, object[]>, failedSteps: Record<number, string[]>,
 *   statuses: Array<{context:string,state:string}> }} input
 */
export function summarize({
  sha,
  checks: all,
  annotations,
  failedSteps,
  statuses,
  runs,
  journeys = {},
  logs = {},
  pull = null,
  appSeal = null,
  sealed = true,
  refused = null,
}) {
  if (refused && all.length === 0) return [refused]; // refused before any check was read
  const checks = latestPerName(all);
  const out = [];
  const running = checks.filter((c) => c.status !== 'completed');
  // The seal last: its line reads after the jobs it follows.
  const red = checks
    .filter((c) => c.status === 'completed' && !GREEN.has(c.conclusion))
    .sort((a, b) => (a.name === SEAL) - (b.name === SEAL));
  const green = checks.length - running.length - red.length;
  out.push(`${sha.slice(0, 12)}: ${checks.length} checks, ${green} green, ${running.length} running, ${red.length} red`);

  const lines = new Map();
  for (const c of red) {
    const seen = new Set();
    for (const a of annotations[c.id] ?? []) {
      const l = annotationLine(a);
      if (l && !seen.has(l)) seen.add(l);
    }
    lines.set(c.id, [...seen]);
  }

  const seal = red.find((c) => c.name === SEAL);
  const others = red.filter((c) => c !== seal);
  // The reds the seal passed over as main's, from its own notices (any conclusion: a seal that passed leaves them too).
  const sealCheck = checks.find((c) => c.name === SEAL);
  const mains = mainsSteps(sealCheck ? annotations[sealCheck.id] : []);
  const sealOnlyReview =
    seal &&
    (annotations[seal.id] ?? []).some((a) => a.title === REVIEW_MISSING) &&
    lines.get(seal.id).every((l) => l.includes(REVIEW_MISSING));
  const rerunFailed = statuses.some((s) => s.context === RERUN_STATUS && s.state === 'failure');
  const reviewIn = statuses.some((s) => s.context === REVIEW_STATUS && s.state === 'success');
  const redStatuses = statuses.filter((s) => (s.state === 'failure' || s.state === 'error') && s.context !== RERUN_STATUS);

  for (const c of running) out.push(`RUNNING  ${c.name}`);
  for (const c of red) {
    if (c === seal && sealOnlyReview && others.length > 0) {
      out.push(`RED      ${c.name}: follows the red jobs above; this head also needs its independent review`);
      continue;
    }
    if (c === seal && sealOnlyReview) continue; // said once in the verdict
    out.push(`RED      ${c.name} (${c.conclusion})`);
    const ls = lines.get(c.id);
    for (const l of ls.slice(0, MAX_LINES)) out.push(`         ${l}`);
    if (ls.length > MAX_LINES) out.push(`         ... ${ls.length - MAX_LINES} more`);
    const said = logs[c.id] ?? [];
    if (ls.length === 0) {
      const steps = failedSteps[c.id] ?? [];
      out.push(
        steps.length
          ? `         no error lines; failed step: ${steps.join('; ')} (job ${c.id})${said.length ? ', its log says:' : ''}`
          : `         no error lines and no failed step (job ${c.id})`,
      );
    } else if (said.length) out.push(`         its log says (job ${c.id}):`);
    for (const l of said) out.push(`           ${l}`.slice(0, WIDTH));
    if (journeys[c.id]) {
      // The steps the verdict names red (`- J-x-01#3 …` in its log) first: the report also lists unbuilt steps' failures.
      const named = new Set(said.map((l) => /^- (J-[\w-]+#\d+)\b/.exec(l)?.[1]).filter(Boolean));
      const first = (f) => (named.has(stepOf(f.title)) ? 0 : 1);
      const failures = journeys[c.id].failures && [...journeys[c.id].failures].sort((a, b) => first(a) - first(b));
      out.push(...journeyLines({ ...journeys[c.id], failures }));
      const own = new Map([...mains].filter(([step]) => journeys[c.id].failures?.some((f) => stepOf(f.title) === step)));
      out.push(...mainsLines(own, pull));
    }
  }
  for (const s of redStatuses) out.push(`RED      status ${s.context}`);

  out.push(...staleLines(runs, checks));
  if (refused) {
    // The read stopped part-way: the lines above are what was read; nothing is retried (gate-gh.mjs).
    out.push(refused);
    return out;
  }
  // A repository with no merge seal (project-state, claude-hub) is green once its checks are.
  const sealSeen = !sealed || checks.some((c) => c.name === SEAL);
  const othersRunning = running.filter((c) => c.name !== SEAL);
  // A newer push to the same PR cancels this head's run (ci.yml concurrency): nothing on this head to fix.
  const superseded =
    others.length > 0 &&
    others.every(
      (c) => c.conclusion === 'cancelled' && (annotations[c.id] ?? []).some((a) => /higher priority waiting request/.test(a.message ?? '')),
    );
  // Every red stopped on the budget (none of its own beside it): a judge down, never a red to push for.
  const budgetOnly = red.length > 0 && redStatuses.length === 0 && red.every((c) => budgetRed(annotations[c.id]));
  // Every red is a journeys check whose every failed step the seal passed over as main's, and the seal is not red.
  const mainsOnly =
    !seal &&
    redStatuses.length === 0 &&
    others.length > 0 &&
    others.every((c) => journeys[c.id]?.failures?.length > 0 && journeys[c.id].failures.every((f) => mains.has(stepOf(f.title))));
  if (superseded) out.push("SUPERSEDED: a newer push cancelled this head's run; read the PR's current head instead.");
  else if (budgetOnly)
    out.push(
      "JUDGE DOWN: GitHub's hourly API budget was spent when these checks ran, so they stopped before judging. Nothing to fix in the code and nothing to push: re-run the failed jobs once after the reset (the lines name it when GitHub said; it comes within the hour): `gh run rerun <run> --failed`.",
    );
  else if (mainsOnly)
    out.push(
      "MAIN'S: every red step on this head is one the seal passed over as main's (the MAIN'S lines above): nothing of yours to fix; don't push for it.",
    );
  else if (redStatuses.length > 0 || others.length > 0 || (seal && !sealOnlyReview)) out.push('RED: fix what the lines above name.');
  else if (
    red.length === 0 &&
    running.length === 0 &&
    sealSeen &&
    appSeal &&
    !(appSeal.status === 'completed' && appSeal.conclusion === 'success')
  )
    out.push(
      `APP SEAL: every check passed, but the seal App's "${SEAL}" on this head is ${appSeal.status === 'completed' ? appSeal.conclusion : appSeal.status}; it is written by the newest "${SEAL}" workflow run on this head (merge-seal.yml), whose seal job, once re-run, writes it again (${appSeal.details_url ?? 'no link'} is the run that wrote this one).`,
    );
  else if (red.length === 0 && running.length === 0)
    out.push(sealSeen ? 'GREEN: every check passed on this head.' : `RUNNING: the "${SEAL}" has not reported on this head yet.`);
  else if (othersRunning.length > 0 || !seal)
    out.push(
      running.length === 1 && running[0].name === SEAL
        ? `RUNNING: every other check is green; the seal may be waiting for the independent review of this head.`
        : `RUNNING: ${running.length} check(s) not finished.`,
    );
  else if (rerunFailed)
    out.push(
      `RESEAL: the review is in, but the sign-off workflow could not re-run the seal ("${RERUN_STATUS}" is red); re-run the "${SEAL}" job once. Nothing to fix in the code.`,
    );
  else if (reviewIn)
    out.push(
      `REVIEW: an "${REVIEW_STATUS}" status is on this head, but the seal no longer reads statuses or comments (AGENTS.md, "Where a mistake costs more"): it waits for the "CI review" job's Verdict on this exact head, which runs on every push and re-runs the seal when it passes. Read that job: a FAIL there lists its findings; fix them and push. Nothing else to do.`,
    );
  else
    out.push(
      `REVIEW: every other check is green; the seal waits for the "CI review" job's Verdict on ${sha} (AGENTS.md, "Where a mistake costs more"), which runs on every push to an in-repo pull request and re-runs the seal when it passes. If that job failed its Verdict step, its summary lists the blocking findings: fix them and push a new head. If it failed before a verdict, re-run it once. A comment or a status counts for nothing.`,
    );
  return out;
}

/** The one line for a read GitHub refused part-way: its words and, for the spent hourly budget, when it resets. */
export function refusedLine(gh, message) {
  let reset = null;
  if (isBudgetText(message))
    try {
      const r = gh(['api', 'rate_limit'], { allowFail: true }); // costs no call, even with the budget spent
      reset = r.status === 0 ? Number(JSON.parse(r.stdout).resources?.core?.reset) : null;
    } catch {
      reset = null;
    }
  const at = Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString().slice(11, 16) : null;
  return isBudgetText(message)
    ? `REFUSED  GitHub's hourly API budget is spent${at ? ` until ${at} UTC` : ''}, so this read stopped part-way (the lines above are what it read). Not retried: run it again after the reset. GitHub said: ${message}`.slice(
        0,
        2 * WIDTH,
      )
    : `REFUSED  GitHub refused this read part-way (the lines above are what it read). Not retried: stop that call and report these words (AGENTS.md, GitHub and git). GitHub said: ${message}`.slice(
        0,
        2 * WIDTH,
      );
}

/** A failed job's own lines (logLines), or [] when its log can't be read. */
export function readLog(gh, repo, jobId) {
  const path = `repos/${repo}/actions/jobs/${jobId}/logs`;
  // gh 2.105 refuses a log with colour codes unless told; an older gh doesn't know the flag.
  let r = gh(['api', '--allow-escape-sequences', path], { allowFail: true });
  if (r.status !== 0 && /unknown flag/.test(r.stderr)) r = gh(['api', path], { allowFail: true });
  return r.status === 0 ? logLines(r.stdout) : [];
}

const MAX_LOGS = 6; // job logs read at most, one call each
export const DEFAULT_REPO = 'INTAFACED/intafaced';

/**
 * Everything summarize() needs, read with `gh api` (REST only). A refusal part-way (gate-gh.mjs) keeps what was read
 * and names the refusal in `refused`.
 */
export function collect(gh, repo, ref) {
  const res = {
    sha: String(ref),
    checks: [],
    annotations: {},
    failedSteps: {},
    statuses: [],
    runs: {},
    journeys: {},
    logs: {},
    pull: null,
    appSeal: null,
    sealed: repo === DEFAULT_REPO, // only intafaced has the merge seal
    refused: null,
  };
  try {
    read(gh, repo, ref, res);
  } catch (e) {
    if (e?.name !== 'GitHubRefusalError') throw e;
    res.refused = refusedLine(gh, e.message);
  }
  return res;
}

function read(gh, repo, ref, res) {
  const pr = /^[0-9a-f]{40}$/.test(ref) ? null : ghJson(gh, ['api', `repos/${repo}/pulls/${ref}`]);
  const sha = pr ? pr.head.sha : ref;
  res.sha = sha;
  res.pull = pr ? { draft: Boolean(pr.draft), armed: Boolean(pr.auto_merge) } : null;
  const { checks, annotations, failedSteps, runs, journeys, logs } = res;
  let seen = 0;
  for (let page = 1; ; page++) {
    const r = ghJson(gh, ['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`]);
    seen += r.check_runs.length;
    // The seal App's `CI merge seal` (seal-app-check.mjs) mirrors the Actions job's verdict and carries no annotations:
    // the job's own check run is the one read for the lines, and the App's newest is named when it is not green.
    checks.push(...r.check_runs.filter((c) => c.app?.slug !== SEAL_APP_SLUG));
    for (const c of r.check_runs.filter((c) => c.app?.slug === SEAL_APP_SLUG && c.name === SEAL))
      if (!res.appSeal || c.id > res.appSeal.id) res.appSeal = c;
    if (r.check_runs.length === 0 || seen >= r.total_count) break;
  }
  res.statuses = ghJson(gh, ['api', `repos/${repo}/commits/${sha}/status?per_page=100`]).statuses ?? [];
  for (const c of latestPerName(checks).filter((c) => c.status === 'completed' && !GREEN.has(c.conclusion))) {
    annotations[c.id] = ghJson(gh, ['api', `repos/${repo}/check-runs/${c.id}/annotations?per_page=50`]);
    if (!annotations[c.id].some((a) => annotationLine(a))) {
      // Only an Actions job has steps; another app's check run answers 404 here and keeps an empty list.
      const job = gh(['api', `repos/${repo}/actions/jobs/${c.id}`], { allowFail: true });
      const steps = job.status === 0 ? (JSON.parse(job.stdout).steps ?? []) : [];
      failedSteps[c.id] = steps.filter((s) => s.conclusion === 'failure').map((s) => s.name);
    }
  }
  // A seal that passed still leaves its main's notices (journey-seal.mjs mainsNotices).
  for (const c of latestPerName(checks).filter((c) => c.name === SEAL && c.status === 'completed' && !(c.id in annotations)))
    annotations[c.id] = ghJson(gh, ['api', `repos/${repo}/check-runs/${c.id}/annotations?per_page=50`]);
  // The runs behind the head's checks that are red or still running, to name a stale re-run.
  for (const c of latestPerName(checks).filter((c) => c.status !== 'completed' || !GREEN.has(c.conclusion))) {
    const id = runIdOf(c);
    if (!id || id in runs) continue;
    const r = gh(['api', `repos/${repo}/actions/runs/${id}`], { allowFail: true });
    runs[id] = r.status === 0 ? JSON.parse(r.stdout) : null; // a failed read is not asked again
  }
  // A red journeys check: its failed steps from the run's report, and on a PR the PR's earlier heads of that check.
  for (const c of latestPerName(checks).filter((c) => c.name === JOURNEYS && c.status === 'completed' && c.conclusion === 'failure'))
    if (/^\d+$/.test(String(ref))) journeys[c.id] = collectJourneys(gh, repo, ref, sha, runIdOf(c));
    else if (runIdOf(c)) journeys[c.id] = { failures: journeyFailures(readJourneyReport(gh, repo, runIdOf(c))) };
  // A failed Actions job whose lines name no file and line: its failed step's own log lines (for the journeys check, the
  // verdict's, which names the steps that turn it red among the report's failures).
  const located = (a) => annotationLine(a) && a.path && a.path !== '.github' && a.start_line;
  const bare = latestPerName(checks).filter(
    (c) =>
      ['failure', 'timed_out'].includes(c.conclusion) &&
      runIdOf(c) &&
      !budgetRed(annotations[c.id]) &&
      !(annotations[c.id] ?? []).some(located),
  );
  for (const c of bare.slice(0, MAX_LOGS)) logs[c.id] = readLog(gh, repo, c.id);
}

/** The repository a checkout's `origin` names on GitHub, or null. */
export function originRepo(cwd = process.cwd()) {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\s*$/.exec(url)?.[1] ?? null;
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const ri = args.findIndex((a) => a === '--repo' || a === '-R');
  const repo = ri >= 0 ? (args[ri + 1] ?? '') : (originRepo() ?? DEFAULT_REPO);
  const ref = args.find((a, i) => !a.startsWith('-') && (ri < 0 || i !== ri + 1));
  // The agents' gh (claude-hub machine/app/bin/gh) reads with the repository's own token when GH_REPO names it.
  process.env.GH_REPO ??= repo;
  const usage = () => {
    console.error('usage: why-red.mjs <PR number | 40-char sha> [-R owner/name] | --orphans [-R owner/name]');
    process.exit(2);
  };
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    usage();
  } else if (args.includes('--orphans')) {
    if (ref) usage();
    const { prs, runs } = collectOrphans(makeGh(), repo);
    for (const line of orphanLines(prs, runs)) console.log(line);
  } else {
    if (!ref || !/^(\d+|[0-9a-f]{40})$/.test(ref)) usage();
    for (const line of summarize(collect(makeGh(), repo, ref))) console.log(line);
  }
}
