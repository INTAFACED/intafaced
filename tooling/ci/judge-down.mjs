#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { REVIEW_JOB, VERDICT_STEPS, isJudgeDown, reviewRan } from './review-marker.mjs';
import { countCall } from './api-count.mjs';

export const CONTEXT = 'judge';
export const ISSUE_REPO = 'INTAFACED/project-state';
export const ISSUE_TITLE = 'Judge down: CI review';
export const LABEL = 'judge-down';
export const KEY_ISSUE_TITLE = 'CI review on its second key';
export const KEY_LABEL = 'reviewer-key';
export const CATCH_UP_CAP = 10;
export const JOBS_READ_CAP = 150;
const signInLines = (signInUrl) =>
  `Sign in: ${signInUrl || '(no SIGN_IN_URL set in ci-review.yml)'}. Then an agent makes a new key with the reviewer CLI's \`setup-token\` and sets it as the \`CLAUDE_CODE_OAUTH_TOKEN\` secret of the \`ci-review\` environment: https://github.com/INTAFACED/intafaced/settings/environments`;

/** External: The status description, at most GitHub's 140 characters. */
export const describe = (source, action) => `judge down: ${source}. One action: ${action}`.slice(0, 140);

export function times(now = new Date()) {
  const bali = new Date(now.getTime() + 8 * 3_600_000).toISOString().replace('T', ' ').slice(0, 16);
  return `${bali} Bali time (${now.toISOString().replace('T', ' ').slice(0, 16)} UTC)`;
}

export function issueBody({ source, line, action, signIn, signInUrl, runUrl, now = new Date() }) {
  return [
    `The judge is down: the ${source} reviewer call failed for a reason that is not the change, so no PR gets a verdict. A PR the review can stop (a gate file, a Customer room, a journey test or shared test code) waits; any other merges on its tests and its journeys (OWNER 302). Open PRs show the pending \`judge\` status, not a red check.`,
    '',
    `- **Error:** \`${String(line).replace(/`/g, "'")}\``,
    `- **Since:** ${times(now)}, ${runUrl}`,
    `- **One action:** ${action}`,
    ...(signIn ? [`- ${signInLines(signInUrl)}`] : []),
    '',
    `Later down runs add nothing here. The first CI review whose reviewer call succeeds closes this and re-runs the CI review on the oldest ${CATCH_UP_CAP} PR heads that have no verdict (open ones first, then those that merged while the judge was down), and each re-run that succeeds takes the next ${CATCH_UP_CAP} until none is left (tooling/ci/judge-down.mjs).`,
  ].join('\n');
}

export const isProofReadDown = (status) =>
  status?.state === 'pending' && String(status?.description ?? '').startsWith('judge down: proof read.');

export const hasVerdict = (job) =>
  (job?.steps ?? []).some((s) => VERDICT_STEPS.includes(s?.name) && ['success', 'failure'].includes(s?.conclusion));

export async function catchUpTargets({ pulls, runs, jobsOf, judgeOf, repo, skipSha, cap = CATCH_UP_CAP }) {
  const byHead = new Map();
  for (const r of runs ?? []) {
    if (r?.event !== 'pull_request_target' || r?.path !== '.github/workflows/ci-review.yml') continue;
    byHead.set(r.head_sha, [...(byHead.get(r.head_sha) ?? []), r]);
  }
  for (const list of byHead.values()) list.sort((a, b) => b.id - a.id);
  const heads = (pulls ?? [])
    .filter(
      (p) =>
        (p?.state === 'open' || p?.merged_at) && p?.base?.ref === 'main' && p?.head?.repo?.full_name === repo && p?.head?.sha !== skipSha,
    )
    .map((p) => ({ pull: p, runs: byHead.get(p.head.sha) ?? [] }))
    .filter((h) => h.runs[0]?.status === 'completed')
    .sort(
      (a, b) =>
        (a.pull.state === 'open' ? 0 : 1) - (b.pull.state === 'open' ? 0 : 1) ||
        String(a.runs[0].created_at).localeCompare(String(b.runs[0].created_at)) ||
        a.runs[0].id - b.runs[0].id,
    );
  const targets = [];
  let left = 0;
  let reads = 0;
  for (const h of heads) {
    let found = null;
    for (const run of h.runs) {
      if (reads >= JOBS_READ_CAP || run.status !== 'completed') break;
      reads++;
      const job = (await jobsOf(run)).find(reviewRan);
      if (job) {
        found = { run, job };
        break;
      }
    }
    if (reads >= JOBS_READ_CAP && !found) break;
    if (!found) continue;
    if (hasVerdict(found.job)) {
      if (h.pull.state !== 'open' || !judgeOf || reads >= JOBS_READ_CAP) continue;
      reads++;
      if (!isProofReadDown(await judgeOf(h.pull.head.sha))) continue;
    } else if (h.pull.state !== 'open' && !isJudgeDown(found.job)) continue;
    if (targets.length < cap) targets.push({ pull: h.pull, run: found.run });
    else left++;
  }
  return { targets, left };
}

export function catchUpTakers(runs, { runId, closedHere = false }) {
  if (closedHere) return [];
  const list = (runs ?? []).filter((r) => r?.event === 'pull_request_target' && r?.path === '.github/workflows/ci-review.yml');
  const own = list.find((r) => String(r?.id) === String(runId));
  if (!own) return [];
  const at = (r) => Date.parse(r?.run_started_at ?? r?.created_at ?? '') || 0;
  const after = (a, b) => at(a) > at(b) || (at(a) === at(b) && Number(a.id) > Number(b.id));
  return list
    .filter((r) => String(r.id) !== String(runId) && Number(r.run_attempt) > 1 && r.status === 'in_progress' && after(r, own))
    .sort((a, b) => (after(a, b) ? -1 : 1));
}

export const CATCH_UP_JOB = 'Start the seal';
export const TAKERS_READ = 3;

/**
 * External: Whether an in-progress run's latest-attempt `jobs` show its catch-up still to come: its review job (REVIEW_JOB) listed
 * and not skipped (a title or body edit's run skips it, and its CATCH_UP_JOB with it), and its CATCH_UP_JOB not yet
 * started. GitHub lists a job only once the jobs it needs have ended (run 47357197549, 4 Dec 2026: `Start the seal` was
 * not listed while `Proof read` ran), so an unlisted CATCH_UP_JOB is one still to come. Anything else (no review job, a
 * skipped one, a CATCH_UP_JOB already going or ended) is not ahead. Pure.
 */
export const catchUpAhead = (jobs) =>
  Array.isArray(jobs) &&
  jobs.some((j) => j?.name === REVIEW_JOB && j?.conclusion !== 'skipped') &&
  !jobs.some((j) => j?.name === CATCH_UP_JOB && !['queued', 'waiting', 'pending', 'requested'].includes(j?.status));

async function call(token, method, path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'content-type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  countCall(res);
  const text = await res.text();
  if ((res.status === 403 && !/already running/i.test(text)) || res.status === 429)
    throw new Error(`GitHub ${res.status} on ${method} ${path}: stopping, not retrying`);
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

const openIssues = async (token, label = LABEL, title = ISSUE_TITLE) => {
  const r = await call(token, 'GET', `/repos/${ISSUE_REPO}/issues?state=open&labels=${label}&per_page=100`);
  if (r.status !== 200) throw new Error(`could not list ${ISSUE_REPO}'s ${label} issues: HTTP ${r.status}`);
  return (r.json ?? []).filter((i) => !i.pull_request && i.title === title).sort((a, b) => a.number - b.number);
};

export function keyIssueBody({ line, runUrl, now = new Date() }) {
  return [
    'The CI review runs on its second key, `CLAUDE_CODE_OAUTH_TOKEN_2`, or a later spare (`_3` to `_5`): its first key, `CLAUDE_CODE_OAUTH_TOKEN`, was refused or used up, so each reviewer call is asked again on the next spare that is set. PRs still get their verdicts.',
    '',
    `- **First key's error:** \`${String(line || '(not given)').replace(/`/g, "'")}\``,
    `- **Since:** ${times(now)}, ${runUrl}`,
    "- **One action:** renew the first key before the second runs out too: an agent makes a new key with the reviewer CLI's `setup-token` and sets it as the `CLAUDE_CODE_OAUTH_TOKEN` secret of the `ci-review` environment (https://github.com/INTAFACED/intafaced/settings/environments), or waits for the reset the error names.",
    '',
    'The first CI review that answers on the first key again closes this (tooling/ci/judge-down.mjs).',
  ].join('\n');
}

async function keyIssue(which) {
  const { RUN_URL = '', LINE = '', ISSUE_TOKEN } = process.env;
  console.log(
    `reviewer key: ${which}${which === 'second' ? ' (a spare, CLAUDE_CODE_OAUTH_TOKEN_2 to _5); renew CLAUDE_CODE_OAUTH_TOKEN' : ''}`,
  );
  if (!ISSUE_TOKEN) return console.log(`::warning::no project-state issues token, so no "${KEY_ISSUE_TITLE}" issue is read or written`);
  const open = await openIssues(ISSUE_TOKEN, KEY_LABEL, KEY_ISSUE_TITLE);
  if (which === 'first') {
    for (const i of open) {
      await call(ISSUE_TOKEN, 'POST', `/repos/${ISSUE_REPO}/issues/${i.number}/comments`, {
        body: `The first key answered again at ${times()} (${RUN_URL}).`,
      });
      const c = await call(ISSUE_TOKEN, 'PATCH', `/repos/${ISSUE_REPO}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
      console.log(
        c.status === 200 ? `closed ${ISSUE_REPO}#${i.number}` : `::warning::${ISSUE_REPO}#${i.number} wasn't closed: HTTP ${c.status}`,
      );
    }
    return;
  }
  if (open.length) return console.log(`${ISSUE_REPO}#${open[0].number} is already open; nothing added`);
  const made = await call(ISSUE_TOKEN, 'POST', `/repos/${ISSUE_REPO}/issues`, {
    title: KEY_ISSUE_TITLE,
    labels: [KEY_LABEL],
    body: keyIssueBody({ line: LINE, runUrl: RUN_URL }),
  });
  console.log(
    made.status === 201
      ? `opened ${ISSUE_REPO}#${made.json.number}`
      : `::warning::the "${KEY_ISSUE_TITLE}" issue wasn't opened: HTTP ${made.status}`,
  );
}

async function downStatus(source) {
  const { GH_TOKEN, REPO, HEAD_SHA, RUN_URL = '', ACTION = '' } = process.env;
  const s = await call(GH_TOKEN, 'POST', `/repos/${REPO}/statuses/${HEAD_SHA}`, {
    state: 'pending',
    context: CONTEXT,
    description: describe(source, ACTION),
    target_url: RUN_URL || undefined,
  });
  console.log(s.status === 201 ? `posted: ${CONTEXT} pending` : `::warning::the ${CONTEXT} status wasn't posted: HTTP ${s.status}`);
}

async function downIssue(source) {
  const { RUN_URL = '', LINE = '', ACTION = '', SIGN_IN, SIGN_IN_URL = '', ISSUE_TOKEN } = process.env;
  if (!ISSUE_TOKEN) return console.log(`::warning::no project-state issues token, so no "${ISSUE_TITLE}" issue is read or opened`);
  const open = await openIssues(ISSUE_TOKEN);
  if (open.length) return console.log(`${ISSUE_REPO}#${open[0].number} is already open; nothing added`);
  const signIn = SIGN_IN === 'true';
  const made = await call(ISSUE_TOKEN, 'POST', `/repos/${ISSUE_REPO}/issues`, {
    title: ISSUE_TITLE,
    labels: [LABEL],
    body: issueBody({ source, line: LINE, action: ACTION, signIn, signInUrl: SIGN_IN_URL, runUrl: RUN_URL }),
  });
  if (made.status !== 201) return console.log(`::warning::the "${ISSUE_TITLE}" issue wasn't opened: HTTP ${made.status}`);
  console.log(`opened ${ISSUE_REPO}#${made.json.number}`);
  const all = await openIssues(ISSUE_TOKEN);
  if (all.length > 1 && all[0].number !== made.json.number) {
    await call(ISSUE_TOKEN, 'POST', `/repos/${ISSUE_REPO}/issues/${made.json.number}/comments`, {
      body: `Duplicate of #${all[0].number}, opened at the same time.`,
    });
    await call(ISSUE_TOKEN, 'PATCH', `/repos/${ISSUE_REPO}/issues/${made.json.number}`, { state: 'closed', state_reason: 'not_planned' });
    console.log(`closed ${ISSUE_REPO}#${made.json.number} as a duplicate of #${all[0].number}`);
  }
}

async function backStatus(source) {
  const { GH_TOKEN, REPO, HEAD_SHA, RUN_URL = '' } = process.env;
  const st = await call(GH_TOKEN, 'GET', `/repos/${REPO}/commits/${HEAD_SHA}/statuses?per_page=100`);
  const latest = (st.json ?? []).find((x) => x?.context === CONTEXT);
  if (latest?.state === 'pending' && String(latest.description).startsWith(`judge down: ${source}.`)) {
    const s = await call(GH_TOKEN, 'POST', `/repos/${REPO}/statuses/${HEAD_SHA}`, {
      state: 'success',
      context: CONTEXT,
      description: `judge back: ${source}`,
      target_url: RUN_URL || undefined,
    });
    console.log(s.status === 201 ? `posted: ${CONTEXT} success` : `::warning::the ${CONTEXT} status wasn't cleared: HTTP ${s.status}`);
  }
}

async function backIssue(source) {
  const { RUN_URL = '', ISSUE_TOKEN, GITHUB_OUTPUT } = process.env;
  if (source !== 'CI review') return;
  if (!ISSUE_TOKEN) return console.log('::warning::no project-state issues token, so no judge-down issue is read or closed');
  const open = await openIssues(ISSUE_TOKEN);
  if (!open.length) return console.log('the judge is up and no judge-down issue is open');
  for (const i of open) {
    const c = await call(ISSUE_TOKEN, 'PATCH', `/repos/${ISSUE_REPO}/issues/${i.number}`, { state: 'closed', state_reason: 'completed' });
    if (c.status !== 200) return console.log(`::warning::${ISSUE_REPO}#${i.number} wasn't closed: HTTP ${c.status}; nothing re-run`);
  }
  const note = `The judge is back: the CI review's reviewer call succeeded at ${times()} (${RUN_URL}). This run's Start the seal job re-runs the CI review on the oldest ${CATCH_UP_CAP} PR heads with no verdict (open ones first, then those that merged while the judge was down), and lists them in its log.`;
  for (const i of open) await call(ISSUE_TOKEN, 'POST', `/repos/${ISSUE_REPO}/issues/${i.number}/comments`, { body: note });
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, 'closed=true\n');
  console.log(note);
}

async function backCatchUp(source) {
  const { GH_TOKEN, REPO, HEAD_SHA, GITHUB_RUN_ID, CLOSED_HERE } = process.env;
  if (source !== 'CI review') return;
  const runs = await call(GH_TOKEN, 'GET', `/repos/${REPO}/actions/workflows/ci-review.yml/runs?event=pull_request_target&per_page=100`);
  const takers =
    runs.status === 200 ? catchUpTakers(runs.json?.workflow_runs, { runId: GITHUB_RUN_ID, closedHere: CLOSED_HERE === 'true' }) : [];
  for (const t of takers.slice(0, TAKERS_READ)) {
    const jobs = await runJobs(
      `/repos/${REPO}/actions/runs/${t.id}/jobs?filter=latest`,
      async (p) => (await call(GH_TOKEN, 'GET', p)).json,
    );
    if (catchUpAhead(jobs))
      return console.log(
        `No catch-up from this run: CI review run ${t.id} (attempt ${t.run_attempt}, started ${t.run_started_at}) is a later re-run whose ${CATCH_UP_JOB} job has not started, and its catch-up reads every head when it does.`,
      );
  }
  const pulls = await call(GH_TOKEN, 'GET', `/repos/${REPO}/pulls?state=open&base=main&sort=created&direction=asc&per_page=100`);
  const closed = await call(GH_TOKEN, 'GET', `/repos/${REPO}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=100`);
  if (pulls.status !== 200 || closed.status !== 200 || runs.status !== 200)
    throw new Error(`could not list the open or closed PRs or the review runs`);
  const { targets, left } = await catchUpTargets({
    pulls: [...(pulls.json ?? []), ...(closed.json ?? []).filter((p) => p?.merged_at)],
    runs: runs.json?.workflow_runs,
    repo: REPO,
    skipSha: HEAD_SHA,
    jobsOf: async (run) =>
      (await runJobs(`/repos/${REPO}/actions/runs/${run.id}/jobs?filter=latest`, async (p) => (await call(GH_TOKEN, 'GET', p)).json)) ?? [],
    judgeOf: async (sha) => {
      const st = await call(GH_TOKEN, 'GET', `/repos/${REPO}/commits/${sha}/statuses?per_page=100`);
      return (Array.isArray(st.json) ? st.json : []).find((x) => x?.context === CONTEXT) ?? null;
    },
  });
  const done = [];
  for (const { pull, run } of targets) {
    const r = await call(GH_TOKEN, 'POST', `/repos/${REPO}/actions/runs/${run.id}/rerun`);
    done.push(`#${pull.number} (run ${run.id}: ${r.status === 201 ? 're-run' : `HTTP ${r.status}`})`);
  }
  console.log(
    [
      done.length
        ? `Re-ran the CI review on the oldest ${done.length} PR heads with no verdict or a down proof read (open, or merged while the judge was down): ${done.join(', ')}.`
        : 'No open PR head, and no PR merged while the judge was down, was left without a verdict.',
      left ? `${left} more head(s) have no verdict past the cap of ${CATCH_UP_CAP}; the re-runs' own catch-ups take them.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  );
}

export const AFTER_MERGE_LABEL = 'regression';
export const afterMergeTitle = (number) => `CI review after merge: #${number}`;

export function afterMergeIssue({ pull, head, runUrl, failed }) {
  if (!failed || !pull?.merged_at) return null;
  return {
    title: afterMergeTitle(pull.number),
    labels: [AFTER_MERGE_LABEL],
    body: [
      `#${pull.number} merged at ${pull.merged_at} on its tests and its journeys while the CI review was down. The review read it when the judge was back and found something: ${runUrl} (head \`${head}\`).`,
      '',
      'Fix each finding in a new pull request, or answer it here with why not, then close this issue (project-state OWNER 302; tooling/ci/judge-down.mjs afterMergeIssue).',
    ].join('\n'),
  };
}

async function afterMerge() {
  const { GH_TOKEN, REPO, PR_NUMBER, HEAD_SHA, RUN_URL, VERDICT, TESTS } = process.env;
  const failed = VERDICT === 'failure' || TESTS === 'failure';
  if (!failed) return console.log('the review found nothing that blocks: no fix issue');
  const pull = await call(GH_TOKEN, 'GET', `/repos/${REPO}/pulls/${PR_NUMBER}`);
  if (pull.status !== 200) throw new Error(`could not read #${PR_NUMBER}: HTTP ${pull.status}`);
  const issue = afterMergeIssue({ pull: pull.json, head: HEAD_SHA, runUrl: RUN_URL, failed });
  if (!issue) return console.log(`#${PR_NUMBER} has not merged: its FAIL holds it, so no fix issue`);
  const open = await call(GH_TOKEN, 'GET', `/repos/${REPO}/issues?state=open&labels=${AFTER_MERGE_LABEL}&per_page=100`);
  if (open.status !== 200) throw new Error(`could not list ${REPO}'s ${AFTER_MERGE_LABEL} issues: HTTP ${open.status}`);
  const same = (open.json ?? []).find((i) => !i.pull_request && i.title === issue.title);
  const r = same
    ? await call(GH_TOKEN, 'POST', `/repos/${REPO}/issues/${same.number}/comments`, { body: issue.body })
    : await call(GH_TOKEN, 'POST', `/repos/${REPO}/issues`, issue);
  if (r.status !== 201) throw new Error(`could not record the fix for #${PR_NUMBER}: HTTP ${r.status}`);
  console.log(same ? `commented on #${same.number}` : `opened ${r.json?.html_url}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, source, part] = process.argv.slice(2);
  const run = {
    'down status': downStatus,
    'down issue': downIssue,
    'back status': backStatus,
    'back issue': backIssue,
    'back catchup': backCatchUp,
    'merged issue': afterMerge,
    'second key': () => keyIssue('second'),
    'first key': () => keyIssue('first'),
  }[`${cmd} ${part}`];
  if (!run || !source) {
    console.error(
      'usage: judge-down.mjs down|back "<source>" status|issue|catchup, second|first "<source>" key, or merged "CI review" issue',
    );
    process.exit(1);
  }
  run(source).catch((e) => console.log(`::warning::judge-down ${cmd} ${part}: ${e.message}`));
}
