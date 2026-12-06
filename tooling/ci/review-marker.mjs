#!/usr/bin/env node
/**
 * Merge-seal step: no pull request is sealed while the `CI review` job (.github/workflows/ci-review.yml) has a FAIL on
 * its exact head, in its `Verdict` or its `Test verdict` step (failOnly; project-state decision PR #4482). One that
 * changes gate-file paths, or draws a Customer room, is sealed only when that job passed its `Verdict` step there, and
 * one that changes a journey test or shared test code only when the same job passed its `Test verdict` step there
 * (JUDGE_CHECK; one model call answers both).
 *
 *   HEAD_SHA=... REPO=owner/name PR_NUMBER=... node tooling/ci/review-marker.mjs
 *   (CI sets GH_TOKEN; run by hand, it reads through the logged-in gh: github-fetch.mjs)
 *
 * What counts (ciReviewVerdict), read from GitHub's Actions API, never from a comment or a status: a workflow run of
 * exactly REVIEW_WORKFLOW, started by `pull_request_target` (so GitHub ran the default branch's copy of the file and
 * of its brief, whatever the pull request changes), whose head is this exact sha, with a job named REVIEW_JOB whose
 * step VERDICT_STEP concluded success. A comment (`Independent review: PASS <sha>`, from any login, the shared one
 * included), a commit status of any name, a check run created through the API, a run of a branch's copy of the file
 * (event `pull_request` or `workflow_dispatch`) and a verdict on another head count for nothing. A FAIL stands for its
 * head and for every head with the same code: when any attempt of any such run on this head, or on any other head on
 * any branch whose commit has the same tree, failed its VERDICT_STEP, nothing else counts. So re-running the
 * job, reopening the pull request or pushing an empty or message-only commit can't ask again until it passes; a head
 * that changes the code is reviewed afresh. (Failure it prevents: #7078 merged 12 minutes before its review, OWNER 154
 * (a); and a PASS comment from the one login every agent shares said nothing about who reviewed.)
 *
 * The seal waits up to REVIEW_WAIT_MS for the review before it fails, and the review run's last job (`Start the seal`,
 * journey-seal.mjs START_JOB) re-runs the seal on its head once every input there has finished, so nobody re-runs it by
 * hand. Same requirement, later verdict: a head without the
 * review still fails.
 *
 * Only gate-file and Customer-room changes need its PASS (owner decision 2026-10-22; for rooms, AGENTS.md's design change and
 * its pictures' review; no look picture is stored any more, #12937). Money and security code no longer does (owner decision
 * 2026-11-06): like every other pull request, it is sealed on its checks and on no FAIL. On a merge queue's commit (`merge_group`) the
 * same rule is applied to every pull request in the group, each against its own head, without waiting (sealMergeGroup).
 * The seal runs the default branch's copy of this file, so a pull request cannot change which of its files need the
 * review. A pull request that edits the workflow itself touches .github/workflows/, a gate file, which always needs the review.
 */
import { runJobs } from './run-jobs.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { reachesLook } from './look-paths.mjs';
import { judgeReason } from './test-judge.mjs';
import { httpMessage, titleFor } from './api-budget.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

/** How long the seal waits for the review before it fails, and how often it looks. ci.yml's merge-seal timeout covers it. */
const REVIEW_WAIT_MS = 20 * 60_000;
const REVIEW_POLL_MS = 60_000; // each poll reads the head's and the branch's lists, the tree index and its review runs

/** The status the retired sign-off workflow posted (review-signoff.yml, retired in U4 C5). Nothing counts it: the seal
 *  reads only the CI review's Verdict (ci-review.test.mjs plants one to prove it). */
export const STATUS_CONTEXT = 'Independent review';

/** The one workflow, job and step whose result seals a head (AGENTS.md, "Where a mistake costs more"). */
export const REVIEW_WORKFLOW = '.github/workflows/ci-review.yml';
export const REVIEW_JOB = 'CI review';
export const VERDICT_STEP = 'Verdict';
/**
 * The two verdicts the seal reads from REVIEW_WORKFLOW's one job, REVIEW_JOB, made from one model call per head (U4,
 * project-state #1574: "Fold the AI test judge into the one CI review, so a PR has one AI judge"): the review's part
 * (gate files and Customer rooms, reviewReason) in its `Verdict` step, and the test part (journey tests and shared test
 * code, test-judge.mjs judgeReason) in its `Test verdict` step. They stay two steps so each PASS is needed only where it
 * always was (requiredChecks); a FAIL in either blocks every change (failOnly). Both are
 * in one run, so the tree index and "a FAIL stands for its code" cover both. (Failure the test part prevents: proof
 * v2's post-merge reach reads voided 545 proofs over one harness change that altered nothing the tests observe;
 * project-state product/E1-RESULT.md.)
 */
export const REVIEW_CHECK = { job: REVIEW_JOB, step: VERDICT_STEP, label: 'CI review' };
export const TEST_VERDICT_STEP = 'Test verdict';
/** The retired `Test judge` job, whose FAIL on the same code still stands (never its pass): ciReviewVerdict. */
export const JUDGE_JOB = 'Test judge';
export const JUDGE_CHECK = {
  job: REVIEW_JOB,
  step: TEST_VERDICT_STEP,
  label: 'test judge',
  standingFails: [{ job: JUDGE_JOB, step: VERDICT_STEP }],
};
/**
 * The step REVIEW_JOB runs instead of its verdicts when the reviewer call failed for a reason that is not the change
 * (reviewer-error.mjs classify `down`; project-state OWNER 289 point 11: "No PR merges without its judge."): the job
 * then concludes success with its verdict steps skipped, which `passed` below never reads as a pass (no verdict step
 * concluded success), and the seal waits for the judge as for a review still running (journey-seal.mjs inputsGoing).
 */
export const JUDGE_DOWN_STEP = 'Judge down';
/** The verdict steps of REVIEW_JOB: a FAIL in one never voids the other's PASS. */
export const VERDICT_STEPS = [VERDICT_STEP, TEST_VERDICT_STEP];
/** Whether a REVIEW_JOB job ended with the judge down: its Judge down step ran and no verdict step concluded. */
export const isJudgeDown = (job) =>
  job?.name === REVIEW_JOB &&
  job?.status === 'completed' &&
  (job.steps ?? []).some((s) => s?.name === JUDGE_DOWN_STEP && s?.conclusion === 'success') &&
  !(job.steps ?? []).some((s) => VERDICT_STEPS.includes(s?.name) && ['success', 'failure'].includes(s?.conclusion));
/**
 * Whether a REVIEW_JOB job actually ran: not skipped and with steps. A title or body edit starts a CI review run whose
 * job is skipped by its `if:` (0 steps; head e1d3ad61, run 42803694870), so the newest run on a head may hold no review.
 */
export const reviewRan = (job) => job?.name === REVIEW_JOB && job?.conclusion !== 'skipped' && (job?.steps ?? []).length > 0;
/**
 * A seal on a pull request that has already merged has nothing left to judge: it can't merge again or be reopened.
 * Such seals ran, red, in 12 of the 66 failed seals from 04:46 to 13:54 UTC on 12 Nov 2026: an older red seal re-run
 * by the green verdict that merged the pull request (clearOlderReds), or an edit just after the merge, judged it
 * seconds later, when GitHub had already emptied the CI review run's `pull_requests` (so its PASS no longer counted,
 * passedRun) and the named steps' check refused a closed pull request. Given the pull request as read now and the
 * pull requests GitHub lists on `sha` (`/commits/{sha}/pulls`): the line that says so, or null when it isn't merged,
 * its head is not `sha`, or another open pull request has this head (a green check on the commit would count for that
 * one too). Pure.
 */
export function mergedNothingToSeal(pull, sha, onSha) {
  if (!pull?.merged_at || pull?.head?.sha !== sha || !Array.isArray(onSha)) return null;
  if (onSha.some((p) => p?.state === 'open' && Number(p?.number) !== Number(pull.number))) return null;
  return `#${pull.number} merged at ${pull.merged_at}; a merged pull request has nothing left to seal`;
}
/** The only base a review counts for: a review of a pull request into another branch reviewed another diff. */
export const REVIEW_BASE = 'main';
const SHA40 = /^[0-9a-f]{40}$/;
/**
 * The tree index: every CI review run uploads an artifact named REVIEW_INDEX_PREFIX + its head's tree sha, before it
 * reviews (ci-review.yml "Index this head's tree"). The seal finds the runs on other heads with its head's tree by that
 * name, one keyed read, instead of listing every run of the workflow (a list GitHub cuts at 1,000).
 */
export const REVIEW_INDEX_PREFIX = 'ci-review-tree-';
export const reviewIndexName = (tree) => `${REVIEW_INDEX_PREFIX}${tree}`;
/**
 * Runs made while the default branch's REVIEW_WORKFLOW didn't index its head have no index artifact, so the seal reads
 * them as a window: every pull_request_target run of REVIEW_WORKFLOW created before INDEX_MARGIN_MS after the index last
 * went live (readIndexLive). That moment comes from the default branch's own history of the workflow file, read on
 * every seal: the commit that began the newest unbroken run of versions that index before the review (indexesFirst).
 * So a revert of the index step, and a later restore, moves the window's end past every run made in between; no number
 * or date is kept here to update by hand (#7146 review, finding 2). The window's start is the workflow's own
 * `created_at`. It is read in time slices when it holds more than GitHub lists for one filter.
 */
/** Overlap after the index went live: a run started by an event just before it may be created a little later. */
export const INDEX_MARGIN_MS = 6 * 60 * 60_000;
/**
 * The most an index artifact is kept (GitHub's default artifact retention); the seal uses the shorter of this and the
 * retention the head's own index artifacts show. A FAIL's index can expire, so a head whose merge base with the default
 * branch is older than that fails closed (readReviewRuns): the same diff on the same code needs a base that old.
 */
export const INDEX_KEEP_MS = 90 * 24 * 60 * 60_000;

/**
 * Whether a version of REVIEW_WORKFLOW indexes its head before any verdict: the index step runs unconditionally, its
 * upload follows (skipped only when an earlier attempt's index exists) and fails on a missing file, and both come
 * before the diff is read, with no other condition or quiet failure in between. ci-review.test.mjs holds the default
 * branch's copy to it; readIndexLive reads it over the file's history.
 */
export function indexesFirst(text) {
  const wf = String(text ?? '');
  const at = (name) => wf.indexOf(`- name: ${name}\n`);
  const [index, upload, diff, verdict] = ["Index this head's tree", 'Upload the tree index', 'Read the diff', 'Verdict'].map(at);
  if (!(index > 0 && upload > index && diff > upload && verdict > diff)) return false;
  // All four in one job (no job key between them), so the verdict can't run where the index didn't.
  if (/\n  [\w-]+:[ \t]*(#.*)?\n/.test(wf.slice(index, verdict))) return false;
  const own = wf.slice(index, wf.indexOf('\n      - ', index + 1));
  if (/\n\s+if:|continue-on-error/.test(own)) return false;
  if (!/\n\s+run: node tooling\/ci\/ci-review\.mjs index "\$RUNNER_TEMP\/index"(\n|$)/.test(own)) return false;
  const step = wf.slice(upload, diff);
  if (!/if: steps\.index\.outputs\.exists != 'true'/.test(step)) return false;
  if (!/\n\s+uses: actions\/upload-artifact@[0-9a-f]{40}\b/.test(step)) return false;
  if (!/name: \$\{\{ steps\.index\.outputs\.name \}\}/.test(step) || !/if-no-files-found: error/.test(step)) return false;
  return !/\n\s+if:|continue-on-error/.test(wf.slice(index, diff).replace(/if: steps\.index\.outputs\.exists != 'true'/g, ''));
}

/**
 * The CI review's verdict on head `sha`, from GitHub's Actions API. `runs` are the workflow runs listed for
 * REVIEW_WORKFLOW at this head; `attempts(run)` gives, for one run, the jobs of each of its attempts (arrays of
 * GitHub's job objects with `steps`). `runs` may also hold runs on other heads (any branch), and `tree(sha)`
 * gives a commit's tree sha (one GET per head): a FAIL on another head with the same tree stands here too, so an empty
 * commit can't ask again. Pure apart from `attempts` and `tree`, so review-marker.test.mjs and ci-review.test.mjs run offline.
 * `base` is the pull request's base now: anything but REVIEW_BASE is no verdict. A passing run counts only when its
 * `pull_requests` names a pull request into REVIEW_BASE (`number`, when given, must be this one): a PASS reviewed
 * against a side branch saw only the diff from that branch, so retargeting the pull request to main can't carry it.
 * A FAIL stands whatever its base.
 * Returns { ok, state, why }: state is `pass`, `fail` (a FAIL verdict stands for this head), `pending` or `none`.
 */
export async function ciReviewVerdict({ sha, runs, attempts, tree, base, number, check = REVIEW_CHECK }) {
  const { job: JOB, step: STEP, label } = check;
  // A FAIL counts in the check's own step, and in a retired job's step it replaced (standingFails); a pass only in its own.
  const failPairs = [{ job: JOB, step: STEP }, ...(check.standingFails ?? [])];
  const failedIn = (job) =>
    failPairs.some((p) => job?.name === p.job && (job.steps ?? []).find((s) => s?.name === p.step)?.conclusion === 'failure');
  // A pass: the job finished, its step passed, and the job concluded success, or failed only in its other verdict step
  // (a FAIL that blocks only its own concern). Any other failed step (the read, the call, the seal re-run) voids it.
  const passed = (job, step) =>
    job.status === 'completed' &&
    step?.conclusion === 'success' &&
    (job.conclusion === 'success' ||
      (job.conclusion === 'failure' &&
        (job.steps ?? []).every((s) => s?.conclusion !== 'failure' || (s?.name !== STEP && VERDICT_STEPS.includes(s?.name)))));
  const want = String(sha ?? '').toLowerCase();
  if (!SHA40.test(want)) return { ok: false, state: 'none', why: `"${sha}" is not a full head sha` };
  if (base !== REVIEW_BASE)
    return {
      ok: false,
      state: 'none',
      why: `the pull request's base is ${base ?? 'unknown'}, not ${REVIEW_BASE}: only a pull request into ${REVIEW_BASE} is sealed`,
    };
  const intoMain = (r) =>
    (r?.pull_requests ?? []).some((p) => p?.base?.ref === REVIEW_BASE && (number == null || Number(p?.number) === Number(number)));
  const headOf = (r) => String(r?.head_sha ?? '').toLowerCase();
  const ours = (runs ?? []).filter((r) => r?.path === REVIEW_WORKFLOW && r?.event === 'pull_request_target');
  const own = ours.filter((r) => headOf(r) === want);
  const others = ours.filter((r) => SHA40.test(headOf(r)) && headOf(r) !== want);
  // A FAIL on another head with the same code (the same tree) stands for this head too. Fails closed: without a tree
  // reader, runs on other heads are no verdict, never ignored.
  if (others.length > 0) {
    if (typeof tree !== 'function')
      return {
        ok: false,
        state: 'none',
        why: `${others.length} ${label} run(s) on other heads, and no tree reader to tell whether they reviewed the same code`,
      };
    const mine = await tree(want);
    for (const run of others) {
      const theirs = headOf(run);
      const listed = String(run?.head_commit?.tree_id ?? '').toLowerCase();
      if (!mine || (SHA40.test(listed) ? listed : await tree(theirs)) !== mine) continue;
      for (const [i, jobs] of (await attempts(run)).entries()) {
        for (const job of jobs ?? []) {
          if (String(job.head_sha ?? theirs).toLowerCase() !== theirs) continue;
          if (failedIn(job))
            return {
              ok: false,
              state: 'fail',
              why: `run ${run.id} attempt ${i + 1}: the ${label} found blocking findings on ${theirs}, which has the same tree (${mine}) as ${want}; a FAIL stands for the same code, so push a fix that changes it`,
            };
        }
      }
    }
  }
  const ignored = (runs ?? []).length - own.length;
  if (own.length === 0)
    return {
      ok: false,
      state: 'none',
      why: `no ${REVIEW_WORKFLOW} run started by pull_request_target on ${want}${ignored ? ` (${ignored} other run(s) ignored)` : ''}`,
    };
  let passedIn = null;
  let pending = false;
  let down = null;
  for (const run of own) {
    for (const [i, jobs] of (await attempts(run)).entries()) {
      for (const job of jobs ?? []) {
        if (String(job.head_sha ?? want).toLowerCase() !== want) continue;
        if (failedIn(job))
          return {
            ok: false,
            state: 'fail',
            why: `run ${run.id} attempt ${i + 1}: the ${label} found blocking findings on ${want}; a FAIL stands for its head, so push a fix`,
          };
        if (job.name !== JOB) continue; // a retired job's FAIL stands (above); only the check's own job passes
        if (!intoMain(run)) continue; // reviewed against another base: neither a pass nor pending here
        const step = (job.steps ?? []).find((s) => s?.name === STEP);
        if (job.status !== 'completed') pending = true;
        else if (passed(job, step)) passedIn ??= `run ${run.id} attempt ${i + 1}`;
        else if (isJudgeDown(job)) down = `run ${run.id} attempt ${i + 1}`;
      }
    }
  }
  if (passedIn) return { ok: true, state: 'pass', why: `${label} passed on ${want} (${passedIn})` };
  if (pending) return { ok: false, state: 'pending', why: `the ${label} on ${want} is still running` };
  // A down judge is no verdict: never a pass, and the seal waits for the judge (journey-seal.mjs inputsGoing).
  return down
    ? {
        ok: false,
        state: 'none',
        why: `the judge was down in ${down}, so ${want} has no ${label} verdict yet; the review re-runs when the judge is back`,
      }
    : {
        ok: false,
        state: 'none',
        why: `no ${label} on ${want} passed its ${STEP} step (it did not finish, or failed before a verdict; re-run it)`,
      };
}

/**
 * Why this change needs the independent review, or null when it does not: a gate file (gate-files.mjs GATE_PATHS)
 * or a change that draws a Customer room or kit part (look-paths.mjs reachesLook), whose review is
 * given the look gate's before and after pictures (REVIEW.md item 6; AGENTS.md: a design change merges "on its checks
 * and the independent review of those pictures"). Until this, #9910 merged over the review's FAIL on /bank's rows
 * (job 137281761301, 22 Nov 2026): the pictures were judged and the verdict was not read. Money and security code alone
 * does not (owner decision 2026-11-06). An empty file list fails closed.
 */
export function reviewReason(files) {
  if (files.length === 0) return 'no changed files could be read for this head';
  const gate = gateFilesTouched(files);
  if (gate.length > 0) return `gate file: ${gate[0].file}`;
  const room = files.find(drawsRoom);
  if (room) return `draws a Customer room: ${room}`;
  return null;
}

/** A test draws no room: a test-only change needs its own judge's PASS (JUDGE_CHECK), not the review's. */
const TEST_PATH = /(^|\/)tests?\/|\.(test|spec|pw)\.[cm]?[jt]sx?$/;
/** Whether a changed path draws a Customer room or kit part: the look gate runs for it (reachesLook) and it is not a test. */
export const drawsRoom = (f) => reachesLook([f]) && !TEST_PATH.test(f);

/** The verdicts a change needs, each with why: the CI review's two parts, its review and its test part (none when neither applies). */
export function requiredChecks(files) {
  const out = [];
  const review = reviewReason(files);
  if (review) out.push({ check: REVIEW_CHECK, reason: review });
  const judge = judgeReason(files);
  if (judge) out.push({ check: JUDGE_CHECK, reason: judge });
  return out;
}

/** The pull request GitHub's squash merge appends to a commit's first line, `<title> (#123)`, or null. */
export function squashPrNumber(message) {
  const m = /\(#(\d+)\)\s*$/.exec(String(message ?? '').split('\n')[0]);
  return m ? Number(m[1]) : null;
}

/** The pull request a merge queue branch names (`refs/heads/gh-readonly-queue/main/pr-123-<base sha>`), or null. */
export function queueRefPr(ref) {
  const m = /(?:^|\/)gh-readonly-queue\/.+\/pr-(\d+)-[0-9a-f]{40}$/.exec(String(ref ?? ''));
  return m ? Number(m[1]) : null;
}

/**
 * The pull requests in a merge group, oldest first: the queue squashes each one into one commit between the group's base
 * and its head (the repository allows squash merges only). Null when the group cannot be read whole: a commit names no
 * pull request (another merge method), a number repeats, the list is empty or at GitHub's compare cap of 250, or the
 * queue's own branch does not name the last one (the group's head). The seal then fails closed and the queue drops the group.
 */
export function groupPulls(commits, headRef) {
  const list = commits ?? [];
  if (list.length === 0 || list.length >= 250) return null;
  const numbers = list.map((c) => squashPrNumber(c?.commit?.message));
  if (numbers.some((n) => n === null) || new Set(numbers).size !== numbers.length) return null;
  const named = queueRefPr(headRef);
  if (named === null || numbers.at(-1) !== named) return null;
  return numbers;
}

/**
 * One look for the review of a pull request's head, the same for its own seal and for the merge queue's: the CI
 * review's verdict on that exact head (ciReviewVerdict). `io.reviewRuns(sha, branch)` lists REVIEW_WORKFLOW's runs at
 * the head and on the pull request's branch, `io.attempts(run)` the jobs of each attempt, `io.tree(sha)` a commit's tree.
 * Returns { ok, state, why }.
 */
/**
 * Whether a verdict a change needs is missing only because the judge was down on its head: the seal then stops waiting
 * for it (the catch-up re-runs the review and the seal when the judge is back). A change that needs no verdict merges
 * without one, the judge up or down (owner decisions of 2026-10-22 and 2026-11-06; project-state OWNER 302). Returns that
 * need, or null when the head's CI review was not down.
 */
export const judgeDownNeed = (verdict) =>
  verdict?.state === 'none' && /the judge was down in run/.test(String(verdict.why ?? ''))
    ? { check: REVIEW_CHECK, reason: 'the judge was down on this head, and this change needs its verdict' }
    : null;

/** A sign-off missing because the judge was down says so in its title, never a red that reads as the change's own (OWNER 289 point 11). */
export const missingTitle = (why) =>
  /the judge was down in run/.test(String(why ?? ''))
    ? 'judge down: CI review (no verdict yet; the review re-runs when the judge is back)'
    : 'Review sign-off missing';

/** Why a sign-off is missing, as the seal prints it: a draft's review never ran, so re-running it can't help. */
export const missingWhy = (why, pull) =>
  pull?.draft
    ? `this pull request is a draft and the CI review skips drafts (${REVIEW_WORKFLOW}): run \`gh pr ready ${pull.number}\``
    : why;

/**
 * The merge bar (project-state decision PR #4482, after Theo's t3code ruleset and poteto's worker brief): a pull
 * request merges when CI's jobs pass, its own journeys pass and the CI review gives no FAIL on its head. So each verdict
 * part a change needs no PASS from (requiredChecks) still holds it on a FAIL, or while that part is still running.
 * Before this, a review FAIL held only gate files, Customer rooms and test changes. Returns those parts. Pure.
 */
export const failOnly = (needs) => [REVIEW_CHECK, JUDGE_CHECK].filter((c) => !(needs ?? []).some((n) => n.check === c));

/**
 * Reads each verdict part through `look(check)` until it is settled or `deadline` passes: a needed one (`needs`) holds
 * until it passes, a failOnly one only on a FAIL or while it runs. A FAIL stands for its code, so waiting stops at one;
 * so does a needed part missing only because the judge is down (judgeDownNeed: the catch-up re-runs the seal). Returns
 * `holding` (each part still holding, `reason` set for a needed one) and `last` (each part's last verdict, by label).
 */
export async function awaitReview({
  needs,
  look,
  deadline = Date.now() + REVIEW_WAIT_MS,
  pollMs = REVIEW_POLL_MS,
  now = Date.now,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  log = console.log,
}) {
  const open = new Map([...needs, ...failOnly(needs).map((check) => ({ check, reason: null }))].map((n) => [n.check.label, n]));
  const last = new Map();
  for (let attempt = 1; ; attempt++) {
    let failed = false;
    for (const [label, { check, reason }] of open) {
      const verdict = await look(check);
      last.set(label, verdict);
      if (verdict.ok) log(verdict.why);
      if (verdict.ok || (!reason && verdict.state !== 'fail' && verdict.state !== 'pending')) open.delete(label);
      else if (verdict.state === 'fail') failed = true;
    }
    const allDown = [...open.values()].every(({ check, reason }) => reason && judgeDownNeed(last.get(check.label)));
    if (open.size === 0 || failed || allDown || now() + pollMs > deadline) break;
    if (attempt === 1)
      log(
        `${[...open.keys()].map((l) => last.get(l).why).join('; ')}; waiting up to ${Math.round((deadline - now()) / 60_000)} min, checking every ${pollMs / 1000}s`,
      );
    await sleep(pollMs);
  }
  return { holding: [...open.values()], last };
}

export async function lookForSignoff({ sha, io, branch, base, number, check = REVIEW_CHECK }) {
  return ciReviewVerdict({
    sha,
    base,
    number,
    check,
    runs: await io.reviewRuns(sha, branch),
    attempts: (run) => io.attempts(run),
    tree: io.tree && ((s) => io.tree(s)),
  });
}

/**
 * The seal on a merge queue's commit (`merge_group`). The commit is new, so no review ran on it; what was
 * reviewed is each queued pull request's own head. Every pull request in the group is held to the rule its own seal
 * applied (reviewReason): one that needs the independent review must carry a passing CI review for its current head,
 * or the group fails. Nothing waits: the queue only takes a pull request whose required
 * checks passed (the seal included), so a missing review here means something changed, and waiting would stall the
 * queue. `io` reads GitHub (injected so the tests run offline); `dryRun` also reads pull requests already closed.
 * Returns { ok, lines }.
 */
export async function sealMergeGroup({ commits, headRef, io, dryRun = false }) {
  const lines = [];
  const numbers = groupPulls(commits, headRef);
  if (!numbers) {
    const firsts = (commits ?? []).map((c) => String(c?.commit?.message ?? '').split('\n')[0]);
    return {
      ok: false,
      lines: [
        `the merge group could not be read whole (queue branch ${headRef}; commits: ${JSON.stringify(firsts).slice(0, 600)}); every commit must be one squashed pull request "<title> (#N)"`,
      ],
    };
  }
  let ok = true;
  for (const n of numbers) {
    const pull = await io.pull(n);
    const sha = String(pull?.head?.sha ?? '');
    if (!/^[0-9a-f]{40}$/.test(sha)) {
      ok = false;
      lines.push(`#${n}: its head could not be read`);
      continue;
    }
    if (pull.state !== 'open' && !dryRun) {
      ok = false;
      lines.push(`#${n}: is ${pull.state}, not a queued pull request`);
      continue;
    }
    const needs = requiredChecks(await io.files(n, sha));
    if (needs.length === 0) {
      lines.push(`#${n} (${sha}): independent review not required`);
      continue;
    }
    for (const { check, reason } of needs) {
      const verdict = await lookForSignoff({ sha, io, branch: pull?.head?.ref, base: pull?.base?.ref, number: n, check });
      if (verdict.ok) {
        lines.push(`#${n} (${sha}): ${reason}; ${verdict.why}`);
        continue;
      }
      ok = false;
      lines.push(`#${n} (${sha}): ${reason}; no passing ${check.label} for this head (${verdict.why})`);
    }
  }
  return { ok, lines };
}

/**
 * A `CI review` job object as GitHub's jobs API returns it, with its Verdict step's conclusion and, when `tests` is
 * given, its Test verdict step's (without it, a job from before the test part was folded in).
 */
export function reviewJob(sha, verdict = 'success', { status = 'completed', tests } = {}) {
  const done = status === 'completed';
  const steps = [
    { name: 'Review', status, conclusion: done ? 'success' : null },
    { name: VERDICT_STEP, status, conclusion: done ? verdict : null },
  ];
  if (tests !== undefined) steps.push({ name: TEST_VERDICT_STEP, status, conclusion: done ? tests : null });
  return {
    name: REVIEW_JOB,
    head_sha: sha,
    status,
    conclusion: done ? (steps.every((s) => s.conclusion === 'success') ? 'success' : 'failure') : null,
    steps,
  };
}

/** GET a GitHub API path; any failure ends the seal (fail closed), except a 404 when `missingOk` (then null). */
async function api(path, token, { missingOk = false } = {}) {
  const res = await githubFetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
  });
  if (missingOk && res.status === 404) return null;
  if (!res.ok) {
    const msg = httpMessage(path, res);
    const title = titleFor(msg, '');
    console.error(
      `::error${title ? ` title=${title}` : ''}::could not read ${path} (${msg.slice(msg.indexOf('HTTP'))}); sealing fails closed`,
    );
    process.exit(1);
  }
  return res.json();
}

/** A GraphQL read; throws on any HTTP error or GraphQL error, so its caller decides (readIndexLive reads over REST). */
async function graphql(query, variables, token) {
  const res = await githubFetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(httpMessage('/graphql', res));
  const out = await res.json();
  if (!out?.data || out?.errors?.length) throw new Error(`GraphQL: ${JSON.stringify(out?.errors ?? 'no data').slice(0, 300)}`);
  return out.data;
}

/**
 * Every path the pull request touches, both sides of a rename. More than GitHub lists returns [] (fail closed). The
 * files endpoint shows the pull request's current head, so the list counts only when that head is HEAD_SHA before and
 * after the read; otherwise [] (fail closed), and the newer head gets its own seal run.
 */
async function readChangedFiles(repo, number, sha, token) {
  const headIs = async () => (await api(`/repos/${repo}/pulls/${number}`, token)).head?.sha === sha;
  if (!(await headIs())) return [];
  const files = [];
  for (let page = 1; page <= 30; page++) {
    const batch = await api(`/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`, token);
    for (const f of batch) files.push(f.filename, ...(f.previous_filename ? [f.previous_filename] : []));
    if (batch.length < 100) return (await headIs()) ? files : [];
  }
  return [];
}

/** The commits between a merge group's base and head, oldest first (at most 250: groupPulls refuses the cap). */
async function readGroupCommits(repo, base, head, token) {
  const out = [];
  for (let page = 1; page <= 3; page++) {
    const cmp = await api(`/repos/${repo}/compare/${base}...${head}?per_page=100&page=${page}`, token);
    out.push(...(cmp.commits ?? []));
    if ((cmp.commits ?? []).length < 100) break;
  }
  return out;
}

/**
 * What a seal process keeps between polls, per API reader: trees, merge bases, the window's bounds, the closed window
 * (whole, for every head: each head filters it by its own tree), and the runs a tree's index named that hold no verdict
 * for that tree (keyed by tree and run, so one head's dropped run is never another head's).
 */
const caches = new WeakMap();
const cacheFor = (get) => {
  if (!caches.has(get)) caches.set(get, { trees: new Map(), bases: new Map(), live: new Map(), window: new Map(), foreign: new Map() });
  return caches.get(get);
};

/** A list GitHub can't give whole under one filter (more than 1,000), with the count it reported. */
class TooMany extends Error {
  constructor(what, total) {
    super(`${what}: more than 1,000 listed${total ? ` (${total})` : ''}, not whole; the seal fails closed`);
    this.total = total;
  }
}

/** One page of a GitHub list: an object holding an array under `key` and a whole, non-negative `total_count`, or a throw. */
function pageOf(what, r, key) {
  if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new Error(`${what}: no readable answer; the seal fails closed`);
  if (!Array.isArray(r[key])) throw new Error(`${what}: not a list; the seal fails closed`);
  if (!Number.isSafeInteger(r.total_count) || r.total_count < 0) throw new Error(`${what}: no readable total_count; the seal fails closed`);
  return { batch: r[key], total: r.total_count };
}

/**
 * The runs the verdict needs, each list read whole or the seal fails (a list cut short, a page that isn't a list with a
 * count, or more than GitHub lists for a filter, throws; it never passes as a partial or empty one). `get` is the API
 * reader (tests pass their own).
 *   1. REVIEW_WORKFLOW's runs at this head, every event (ciReviewVerdict keeps only pull_request_target's).
 *   2. Its pull_request_target runs on the pull request's branch: an empty commit after a FAIL.
 *   3. The runs the tree index names for this head's tree, on any head and any branch: the same code pushed again as a
 *      new branch and pull request. One keyed read (the artifacts named reviewIndexName(tree)), then each named run
 *      not already listed. The index only points: ciReviewVerdict checks each run's workflow, event, tree and attempts.
 *   4. Its pull_request_target runs created before the index last went live (readIndexLive), which have no index: a
 *      window that stops growing then, read on every poll and in time slices if it ever holds more than 1,000.
 * An index artifact expires, so a FAIL older than the index keeps it could drop out of list 3. The same diff on the
 * same code needs a merge base as old as that FAIL's, so a head whose merge base with REVIEW_BASE is older than the
 * index keeps fails closed: update the branch (#7146 review, finding 1).
 * Nothing reads every run of the workflow, so the seal keeps working however many runs the repository has (before,
 * a list of every pull_request_target run failed every seal closed once it passed 1,000; #7132 finding 2).
 */
export async function readReviewRuns(repo, sha, token, branch, get = api, now = Date.now) {
  const file = REVIEW_WORKFLOW.split('/').pop();
  const cache = cacheFor(get);
  const out = new Map();
  // One filtered list, every page, whole or throw. `key` names the list in the result (`workflow_runs`, `artifacts`).
  const whole = async (what, path, key) => {
    const all = [];
    let total = 0;
    for (let page = 1; ; page++) {
      if (page > 10) throw new TooMany(what, total);
      const { batch, total: count } = pageOf(what, await get(`${path}&per_page=100&page=${page}`, token), key);
      total = Math.max(total, count);
      if (total > 1000) throw new TooMany(what, total);
      all.push(...batch);
      // Ten full pages are never taken as whole, even when the count says 1,000: GitHub may cap the count too. The
      // window is then read in slices instead (readWindow); a head's own list fails closed.
      if (batch.length < 100) break;
    }
    if (all.length < total) throw new Error(`${what}: ${all.length} of ${total} read, not whole; the seal fails closed`);
    return all;
  };
  const runs = (q) =>
    whole(`${file} runs (${decodeURIComponent(q)})`, `/repos/${repo}/actions/workflows/${file}/runs?${q}`, 'workflow_runs');
  // A run a list or the index named, read again by id: one GitHub can't give back is unreadable, never no evidence.
  const byId = async (id, why) => {
    const run = await get(`/repos/${repo}/actions/runs/${id}`, token, { missingOk: true });
    if (run?.id !== id) throw new Error(`run ${id} (${why}) could not be read; the seal fails closed`);
    return run;
  };
  // The merge base first: a head too stale to seal fails before any list is read.
  const based = await readMergeBase(repo, sha, token, get);
  const stale = (keep) => {
    if (based < now() - keep)
      throw new Error(
        `${sha}'s merge base with ${REVIEW_BASE} is from ${new Date(based).toISOString()}, older than the ${Math.floor(keep / 86_400_000)} days the tree index keeps a CI review's FAIL, so a FAIL on this code may no longer be found; the seal fails closed. Update the branch from ${REVIEW_BASE}`,
      );
  };
  stale(INDEX_KEEP_MS);
  for (const q of [`head_sha=${sha}`, ...(branch ? [`event=pull_request_target&branch=${encodeURIComponent(branch)}`] : [])])
    for (const run of await runs(q)) out.set(run.id, run);

  const tree = await readTree(repo, sha, token, get);
  // A run whose commit has another tree, on another head, holds no verdict for this head (ciReviewVerdict skips it).
  const otherCode = (r) => {
    const t = String(r?.head_commit?.tree_id ?? '').toLowerCase();
    return SHA40.test(t) && t !== tree && String(r?.head_sha ?? '').toLowerCase() !== sha.toLowerCase();
  };

  if (!cache.live.has(repo))
    cache.live.set(repo, await readIndexLive(repo, token, get, get === api ? (q, v) => graphql(q, v, token) : null));
  const bounds = cache.live.get(repo);
  if (!bounds.open && now() > bounds.end) {
    // The window has closed: its runs are listed once per seal, kept whole, and each head reads those on its own code
    // again by id on every poll, so a new attempt of one is seen. A run deleted since the listing is gone from a fresh
    // listing too (with its verdict, as when it was never there); one still listed and unreadable fails closed.
    if (!cache.window.has(repo)) cache.window.set(repo, await readWindow(runs, bounds, now));
    for (let fresh = false; ; fresh = true) {
      const mine = cache.window.get(repo).filter((r) => !otherCode(r) && !out.has(r.id));
      const read = await Promise.all(mine.map((r) => get(`/repos/${repo}/actions/runs/${r.id}`, token, { missingOk: true })));
      const gone = mine.filter((r, i) => read[i]?.id !== r.id);
      if (gone.length === 0) {
        for (const run of read) out.set(run.id, run);
        break;
      }
      if (fresh) throw new Error(`run ${gone[0].id} (in the window) could not be read; the seal fails closed`);
      cache.window.set(repo, await readWindow(runs, bounds, now));
    }
  } else for (const r of await readWindow(runs, bounds, now)) if (!otherCode(r)) out.set(r.id, r);

  const name = reviewIndexName(tree);
  const index = await whole(`the tree index ${name}`, `/repos/${repo}/actions/artifacts?name=${name}`, 'artifacts');
  for (const a of index) {
    const id = a?.workflow_run?.id;
    const seen = `${tree}:${id}`;
    if (a?.name !== name || !Number.isSafeInteger(id) || out.has(id) || cache.foreign.has(seen)) continue;
    // An artifact from a run of another repository (a fork's pull request) is no CI review here.
    const { repository_id: home, head_repository_id: from } = a.workflow_run;
    if (home != null && from != null && home !== from) continue;
    // A run of another workflow or event (an artifact of the same name planted by any other run), or a run on other
    // code, holds no verdict for this tree and never will: read once per seal, not every poll. A CI review run on this
    // code is read on every poll, so a new attempt of it is seen. A run the index names that can't be read fails closed.
    const run = await byId(id, `named by ${name}`);
    if (run.path !== REVIEW_WORKFLOW || run.event !== 'pull_request_target' || otherCode(run)) cache.foreign.set(seen, true);
    else out.set(id, run);
  }

  // How long this tree's index is kept: the shorter of INDEX_KEEP_MS and what GitHub set on the artifacts of CI review
  // runs here (an artifact planted by any other run, or a fork's, sets nothing).
  let keep = INDEX_KEEP_MS;
  for (const a of index) {
    const run = out.get(a?.workflow_run?.id);
    const { repository_id: home, head_repository_id: from } = a?.workflow_run ?? {};
    if (a?.name !== name || run?.path !== REVIEW_WORKFLOW || run?.event !== 'pull_request_target') continue;
    if (home != null && from != null && home !== from) continue;
    const kept = Date.parse(a?.expires_at ?? '') - Date.parse(a?.created_at ?? '');
    if (Number.isFinite(kept) && kept > 0) keep = Math.min(keep, kept);
  }
  stale(keep);
  return [...out.values()];
}

/**
 * When the head's merge base with REVIEW_BASE was committed (ms; one GET per head per reader). REVIEW_BASE only takes
 * merges GitHub makes, so its committer dates are GitHub's. Unreadable: the seal fails closed.
 */
async function readMergeBase(repo, sha, token, get) {
  const { bases } = cacheFor(get);
  if (!bases.has(sha)) {
    const cmp = await get(`/repos/${repo}/compare/${REVIEW_BASE}...${sha}?per_page=1`, token);
    const at = Date.parse(cmp?.merge_base_commit?.commit?.committer?.date ?? '');
    if (!Number.isFinite(at)) throw new Error(`the merge base of ${sha} with ${REVIEW_BASE} could not be read; the seal fails closed`);
    bases.set(sha, at);
  }
  return bases.get(sha);
}

/**
 * The window's bounds, from GitHub's records (ms since the epoch). `start` is the workflow's `created_at` (no run of it
 * is older). `end` is INDEX_MARGIN_MS after the index last went live: REVIEW_BASE's commits to REVIEW_WORKFLOW, newest
 * first, each version read at its commit, back to the newest one that doesn't index first (indexesFirst; a deleted file
 * doesn't); the commit after it began the unbroken run of indexing versions, and its pull request's `merged_at` is when.
 * Each indexing version must be GitHub's merge of a pull request into the base, or the window stays `open`, as it does
 * when the newest version doesn't index: every run up to now, with a warning. Any unreadable list or version fails
 * closed.
 */
export async function readIndexLive(repo, token, get = api, graph = null) {
  const workflow = await get(`/repos/${repo}/actions/workflows/${REVIEW_WORKFLOW.split('/').pop()}`, token);
  const start = Date.parse(workflow?.created_at ?? '');
  if (!Number.isFinite(start)) throw new Error(`${REVIEW_WORKFLOW}: no readable created_at; the seal fails closed`);
  // One GraphQL read of the versions, 20 a page, instead of two REST reads per edit since the index went live: 74 calls
  // of the workflow token's hourly budget on every seal by 22 Nov 2026, the most of any seal step, and growing with each
  // edit to the workflow (project-state#3718). Any answer it can't read whole falls back to the REST walk, which decides
  // as before, so this read is never the cause of a seal's verdict.
  if (graph) {
    try {
      return liveBounds(start, await walkIndexed(graphVersions(repo, graph)));
    } catch (e) {
      console.log(`${REVIEW_WORKFLOW}'s history by GraphQL unread (${String(e.message).split('\n')[0].slice(0, 200)}); read over REST`);
    }
  }
  return liveBounds(start, await walkIndexed(restVersions(repo, token, get)));
}

const liveBounds = (start, beganAt) =>
  beganAt === null ? { start, open: true } : { start, end: Math.max(start, beganAt) + INDEX_MARGIN_MS, open: false };

/** The versions of REVIEW_WORKFLOW on REVIEW_BASE, newest first, read over REST: a page of commits, then each one's text and pull requests when asked. */
async function* restVersions(repo, token, get) {
  for (let page = 1; ; page++) {
    if (page > 50) throw new Error(`${REVIEW_WORKFLOW}: no version without the index in 5,000 commits; the seal fails closed`);
    const batch = await get(
      `/repos/${repo}/commits?sha=${REVIEW_BASE}&path=${encodeURIComponent(REVIEW_WORKFLOW)}&per_page=100&page=${page}`,
      token,
    );
    if (!Array.isArray(batch)) throw new Error(`${REVIEW_WORKFLOW}'s commits on ${REVIEW_BASE}: not a list; the seal fails closed`);
    for (const c of batch)
      yield {
        sha: c?.sha,
        parents: Array.isArray(c?.parents) ? c.parents.length : null,
        text: async () => {
          const f = await get(`/repos/${repo}/contents/${REVIEW_WORKFLOW}?ref=${c.sha}`, token, { missingOk: true });
          if (f !== null && typeof f?.content !== 'string')
            throw new Error(`${REVIEW_WORKFLOW} at ${c.sha}: no readable content; the seal fails closed`);
          return f === null ? null : Buffer.from(f.content, 'base64').toString('utf8');
        },
        pulls: async () => {
          const pulls = await get(`/repos/${repo}/commits/${c.sha}/pulls`, token);
          if (!Array.isArray(pulls)) throw new Error(`the pull requests of ${c.sha}: not a list; the seal fails closed`);
          return pulls.map((x) => ({ merge: x?.merge_commit_sha, base: x?.base?.ref, mergedAt: x?.merged_at }));
        },
      };
    if (batch.length < 100) break;
  }
}

/** The GraphQL read of REVIEW_WORKFLOW's versions on a branch: each commit, its parent count, the file's text there and its pull requests. */
export const INDEX_HISTORY_QUERY = `query($owner: String!, $name: String!, $ref: String!, $path: String!, $after: String) {
  repository(owner: $owner, name: $name) { object(expression: $ref) { ... on Commit {
    history(path: $path, first: 20, after: $after) { pageInfo { hasNextPage endCursor } nodes {
      oid parents { totalCount } file(path: $path) { object { ... on Blob { text isTruncated } } }
      associatedPullRequests(first: 10) { nodes { mergeCommit { oid } baseRefName mergedAt } } } } } } } }`;

/** restVersions' versions from INDEX_HISTORY_QUERY's pages; anything not read whole throws (readIndexLive then reads over REST). */
async function* graphVersions(repo, graph) {
  const [owner, name] = repo.split('/');
  let after = null;
  for (let page = 1; ; page++) {
    if (page > 250) throw new Error(`${REVIEW_WORKFLOW}: no version without the index in 5,000 commits`);
    const h = (await graph(INDEX_HISTORY_QUERY, { owner, name, ref: REVIEW_BASE, path: REVIEW_WORKFLOW, after }))?.repository?.object
      ?.history;
    if (!Array.isArray(h?.nodes) || typeof h?.pageInfo?.hasNextPage !== 'boolean') throw new Error('the history is not a list');
    for (const n of h.nodes) {
      const blob = n?.file?.object;
      if (n?.file != null && (typeof blob?.text !== 'string' || blob?.isTruncated !== false)) throw new Error(`no whole text at ${n?.oid}`);
      const prs = n?.associatedPullRequests?.nodes;
      if (!Array.isArray(prs) || !Number.isSafeInteger(n?.parents?.totalCount)) throw new Error(`no parents or pull requests at ${n?.oid}`);
      yield {
        sha: n.oid,
        parents: n.parents.totalCount,
        text: async () => (n.file == null ? null : blob.text),
        pulls: async () => prs.map((p) => ({ merge: p?.mergeCommit?.oid, base: p?.baseRefName, mergedAt: p?.mergedAt })),
      };
    }
    if (!h.pageInfo.hasNextPage) break;
    after = h.pageInfo.endCursor;
  }
}

/**
 * Newest first, ending at the first version that doesn't index: each indexing version must be a commit GitHub made when
 * it merged a pull request into REVIEW_BASE (one parent, named as that pull request's merge commit), and the time is
 * that pull request's `merged_at`, GitHub's record, never a committer date an author could set. Anything else leaves the
 * window open (null). `versions`: restVersions or graphVersions. Returns the time it went live, or null.
 */
async function walkIndexed(versions) {
  let began = null;
  let beganAt = null;
  let unconfirmed = null;
  let seen = 0;
  for await (const v of versions) {
    seen++;
    if (!SHA40.test(String(v?.sha ?? ''))) throw new Error(`${REVIEW_WORKFLOW}: a commit with no readable sha; the seal fails closed`);
    const text = await v.text();
    if (text === null || !indexesFirst(text)) break;
    let at = null;
    if (v.parents === 1) {
      const p = (await v.pulls()).find((x) => x?.merge === v.sha && x?.base === REVIEW_BASE);
      const t = Date.parse(p?.mergedAt ?? '');
      if (Number.isFinite(t)) at = t;
    }
    if (at === null) {
      unconfirmed = v.sha;
      break;
    }
    began = v;
    beganAt = at;
  }
  if (seen === 0) throw new Error(`${REVIEW_WORKFLOW}: no commits on ${REVIEW_BASE}; the seal fails closed`);
  if (!began || unconfirmed) {
    console.log(
      unconfirmed
        ? `::warning title=Tree index time unconfirmed::${REVIEW_WORKFLOW} at ${unconfirmed} isn't a pull request's merge into ${REVIEW_BASE} by GitHub, so when the index went live can't be read from GitHub's record; the seal reads every CI review run up to now, in slices.`
        : `::warning title=Tree index not live::${REVIEW_BASE}'s ${REVIEW_WORKFLOW} doesn't index its head before the review, so the seal reads every CI review run up to now, in slices.`,
    );
    return null;
  }
  return beganAt;
}

/**
 * The window (readReviewRuns list 4): pull_request_target runs created before `end` (readIndexLive; now, while the
 * window is open). One list when GitHub can give it whole; otherwise halves of [start, end), each read whole or halved
 * again, down to a single second. The halves meet at whole seconds and cover the range, and every slice is read whole,
 * so no run is missed; a single second holding more than GitHub lists fails the seal closed.
 */
async function readWindow(runs, { start, end, open }, now) {
  const at = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const stop = Math.floor((open ? now() : end) / 1000) * 1000;
  try {
    return await runs(`event=pull_request_target&created=${encodeURIComponent(`<${at(stop)}`)}`);
  } catch (e) {
    if (!(e instanceof TooMany)) throw e;
    const found = new Map();
    const slice = async (from, to) => {
      try {
        for (const run of await runs(`event=pull_request_target&created=${encodeURIComponent(`${at(from)}..${at(to)}`)}`))
          found.set(run.id, run);
      } catch (inner) {
        if (!(inner instanceof TooMany) || to <= from) throw inner;
        const mid = from + Math.floor((to - from) / 2000) * 1000;
        await slice(from, mid);
        await slice(mid + 1000, to);
      }
    };
    await slice(Math.floor(start / 1000) * 1000 - 1000, stop - 1000);
    return [...found.values()];
  }
}

/**
 * A commit's tree sha (one GET per head per reader, kept for the seal's later polls). Any failure ends the seal (fail
 * closed). ci-review.mjs names the tree index with this same reader, so the name written and the name read agree.
 */
export async function readTree(repo, sha, token, get = api) {
  const { trees } = cacheFor(get);
  if (!trees.has(sha)) {
    const t = String((await get(`/repos/${repo}/git/commits/${sha}`, token))?.tree?.sha ?? '');
    if (!SHA40.test(t)) throw new Error(`the tree of ${sha} could not be read; the seal fails closed`);
    trees.set(sha, t);
  }
  return trees.get(sha);
}

/** The jobs of every attempt of one run, oldest attempt first, so a FAIL in an earlier attempt is seen. */
async function readAttempts(repo, run, token) {
  const out = [];
  for (let n = 1; n <= Math.max(1, Number(run.run_attempt) || 1); n++) {
    out.push((await runJobs(`/repos/${repo}/actions/runs/${run.id}/attempts/${n}/jobs`, (p) => api(p, token))) ?? []);
  }
  return out;
}

/**
 * `merge_group`: MERGE_GROUP_BASE_SHA, MERGE_GROUP_HEAD_SHA and MERGE_GROUP_HEAD_REF from the event. The dry run reads the
 * same way for any two commits of main and a queue branch name, and reads closed pull requests too:
 *   REPO=owner/name node tooling/ci/review-marker.mjs --merge-group-dry-run <base sha> <head sha> <pr of head>
 */
async function mainMergeGroup({ repo, token, base, head, headRef, dryRun }) {
  const io = {
    pull: (n) => api(`/repos/${repo}/pulls/${n}`, token),
    files: (n, sha) => readChangedFiles(repo, n, sha, token),
    reviewRuns: (sha, branch) => readReviewRuns(repo, sha, token, branch),
    attempts: (run) => readAttempts(repo, run, token),
    tree: (sha) => readTree(repo, sha, token),
  };
  const commits = await readGroupCommits(repo, base, head, token);
  const { ok, lines } = await sealMergeGroup({ commits, headRef, io, dryRun });
  console.log(`merge group ${base.slice(0, 10)}..${head.slice(0, 10)} (${headRef})${dryRun ? ', dry run' : ''}:`);
  for (const l of lines) console.log(`  ${l}`);
  if (!ok) {
    console.error(
      `::error title=Review sign-off missing in the merge group::${lines.filter((l) => !/not required|found$/.test(l)).join('; ')}. Each queued pull request that needs the independent review must carry a passing CI review for its own head (AGENTS.md, "Where a mistake costs more").`,
    );
    process.exit(1);
  }
  console.log('every pull request in the merge group carries the review its own seal requires');
}

async function main() {
  const dry = process.argv.indexOf('--merge-group-dry-run');
  if (dry > 0) {
    const [base, head, pr] = process.argv.slice(dry + 1).filter((a) => !a.startsWith('--'));
    const { REPO } = process.env;
    const GH_TOKEN = githubToken();
    if (!REPO || !base || !head || !pr) {
      console.error('usage: REPO=owner/name review-marker.mjs --merge-group-dry-run <base sha> <head sha> <pr of head>');
      process.exit(1);
    }
    const headRef = `refs/heads/gh-readonly-queue/main/pr-${pr}-${base}`;
    return mainMergeGroup({ repo: REPO, token: GH_TOKEN, base, head, headRef, dryRun: true });
  }
  if (process.env.MERGE_GROUP_HEAD_SHA) {
    const { REPO, MERGE_GROUP_BASE_SHA: base, MERGE_GROUP_HEAD_SHA: head, MERGE_GROUP_HEAD_REF: headRef } = process.env;
    const GH_TOKEN = githubToken();
    if (!REPO || !base || !headRef) {
      console.error('::error::review-marker on a merge group needs REPO, MERGE_GROUP_BASE_SHA and MERGE_GROUP_HEAD_REF');
      process.exit(1);
    }
    return mainMergeGroup({ repo: REPO, token: GH_TOKEN, base, head, headRef, dryRun: false });
  }
  const { HEAD_SHA, REPO, PR_NUMBER } = process.env;
  const GH_TOKEN = githubToken();
  if (!HEAD_SHA || !REPO) {
    console.error('::error::review-marker needs HEAD_SHA and REPO');
    process.exit(1);
  }
  let needs = [{ check: REVIEW_CHECK, reason: 'not a pull request' }];
  // The pull request's branch, so a FAIL on an earlier head with the same tree is read too, and its base now. A pull
  // request into any branch but main is never sealed, so a green seal can't sit on a head that is later pointed at
  // main (the seal doesn't re-run on a retarget; the CI review does, and re-runs a red seal when it passes).
  const pull = PR_NUMBER ? await api(`/repos/${REPO}/pulls/${PR_NUMBER}`, GH_TOKEN) : null;
  const branch = String(pull?.head?.ref ?? '') || undefined;
  if (PR_NUMBER && pull?.merged_at) {
    const merged = mergedNothingToSeal(pull, HEAD_SHA, await api(`/repos/${REPO}/commits/${HEAD_SHA}/pulls?per_page=100`, GH_TOKEN));
    if (merged) return console.log(merged);
  }
  if (PR_NUMBER && pull?.base?.ref !== REVIEW_BASE) {
    console.error(
      `::error title=Not into ${REVIEW_BASE}::The seal passes only a pull request into ${REVIEW_BASE}; this one's base is ${pull?.base?.ref ?? 'unreadable'}. Point it at ${REVIEW_BASE}, then re-run this seal.`,
    );
    process.exit(1);
  }
  if (PR_NUMBER) {
    // A change that needs no PASS merges without one, the judge up or down (project-state OWNER 302, 12 Nov 2026:
    // "While the reviewer is down, a product pull request that it can only advise on merges on its tests and its
    // journey; the reviewer reads it when it is back and anything it finds becomes a fix."; judge-down.mjs catchUpTargets),
    // but never over a FAIL (failOnly).
    needs = requiredChecks(await readChangedFiles(REPO, PR_NUMBER, HEAD_SHA, GH_TOKEN));
    for (const { check, reason } of needs) console.log(`${check.label} required (${reason})`);
  }
  const io = {
    reviewRuns: (sha) => readReviewRuns(REPO, sha, GH_TOKEN, branch),
    attempts: (run) => readAttempts(REPO, run, GH_TOKEN),
    tree: (sha) => readTree(REPO, sha, GH_TOKEN),
  };
  const look = (check) =>
    lookForSignoff({ sha: HEAD_SHA, io, base: PR_NUMBER ? pull?.base?.ref : REVIEW_BASE, number: PR_NUMBER || undefined, check });
  const { holding, last } = await awaitReview({ needs, look });
  if (holding.length === 0) {
    if (needs.length === 0)
      console.log(
        'no CI review PASS required (no gate file, Customer room, journey test or shared test code changed: owner decisions 2026-10-22 and 2026-11-06; the test judge, E1), and no CI review FAIL on this head',
      );
    return;
  }
  for (const { check, reason } of holding)
    console.error(
      reason
        ? `::error title=${missingTitle(last.get(check.label)?.why)}::No passing ${check.label} on ${HEAD_SHA}. This change needs one (${reason}): ${missingWhy(last.get(check.label)?.why, pull)}. The ${check.label} job runs on every push to an in-repo pull request (${REVIEW_WORKFLOW}) and re-runs this seal when it passes (AGENTS.md, "Where a mistake costs more"); a comment or a status counts for nothing.`
        : `::error title=${last.get(check.label)?.state === 'fail' ? `${check.label} FAIL` : `${check.label} still running`}::${last.get(check.label)?.why}. A ${check.label} FAIL holds every pull request (project-state decision PR #4482: CI's jobs, the pull request's own journeys and no CI review FAIL); fix what it found and push.`,
    );
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    // Every unreadable list or bound ends here: the seal fails closed and says why.
    console.error(`::error title=${titleFor(e.message, 'Review sign-off unreadable')}::${e.message}`);
    process.exit(1);
  });
