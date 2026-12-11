#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gateFilesTouched } from '../scripts/gate-files.mjs';
import { reachesLook } from './look-paths.mjs';
import { judgeReason } from './test-judge.mjs';
import { httpMessage, titleFor } from './api-budget.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';

const REVIEW_WAIT_MS = 20 * 60_000;
const REVIEW_POLL_MS = 60_000;

export const STATUS_CONTEXT = 'Independent review';

export const REVIEW_WORKFLOW = '.github/workflows/ci-review.yml';
export const REVIEW_JOB = 'CI review';
export const VERDICT_STEP = 'Verdict';
export const REVIEW_CHECK = { job: REVIEW_JOB, step: VERDICT_STEP, label: 'CI review' };
export const TEST_VERDICT_STEP = 'Test verdict';
export const JUDGE_JOB = 'Test judge';
export const JUDGE_CHECK = {
  job: REVIEW_JOB,
  step: TEST_VERDICT_STEP,
  label: 'test judge',
  standingFails: [{ job: JUDGE_JOB, step: VERDICT_STEP }],
};
export const JUDGE_DOWN_STEP = 'Judge down';
export const VERDICT_STEPS = [VERDICT_STEP, TEST_VERDICT_STEP];
export const isJudgeDown = (job) =>
  job?.name === REVIEW_JOB &&
  job?.status === 'completed' &&
  (job.steps ?? []).some((s) => s?.name === JUDGE_DOWN_STEP && s?.conclusion === 'success') &&
  !(job.steps ?? []).some((s) => VERDICT_STEPS.includes(s?.name) && ['success', 'failure'].includes(s?.conclusion));
export const reviewRan = (job) => job?.name === REVIEW_JOB && job?.conclusion !== 'skipped' && (job?.steps ?? []).length > 0;
export function mergedNothingToSeal(pull, sha, onSha) {
  if (!pull?.merged_at || pull?.head?.sha !== sha || !Array.isArray(onSha)) return null;
  if (onSha.some((p) => p?.state === 'open' && Number(p?.number) !== Number(pull.number))) return null;
  return `#${pull.number} merged at ${pull.merged_at}; a merged pull request has nothing left to seal`;
}
export const REVIEW_BASE = 'main';
const SHA40 = /^[0-9a-f]{40}$/;
export const REVIEW_INDEX_PREFIX = 'ci-review-tree-';
export const reviewIndexName = (tree) => `${REVIEW_INDEX_PREFIX}${tree}`;
export const INDEX_MARGIN_MS = 6 * 60 * 60_000;
export const INDEX_KEEP_MS = 90 * 24 * 60 * 60_000;

export function indexesFirst(text) {
  const wf = String(text ?? '');
  const at = (name) => wf.indexOf(`- name: ${name}\n`);
  const [index, upload, diff, verdict] = ["Index this head's tree", 'Upload the tree index', 'Read the diff', 'Verdict'].map(at);
  if (!(index > 0 && upload > index && diff > upload && verdict > diff)) return false;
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

export async function ciReviewVerdict({ sha, runs, attempts, tree, base, number, check = REVIEW_CHECK }) {
  const { job: JOB, step: STEP, label } = check;
  const failPairs = [{ job: JOB, step: STEP }, ...(check.standingFails ?? [])];
  const failedIn = (job) =>
    failPairs.some((p) => job?.name === p.job && (job.steps ?? []).find((s) => s?.name === p.step)?.conclusion === 'failure');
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
        if (job.name !== JOB) continue;
        if (!intoMain(run)) continue;
        const step = (job.steps ?? []).find((s) => s?.name === STEP);
        if (job.status !== 'completed') pending = true;
        else if (passed(job, step)) passedIn ??= `run ${run.id} attempt ${i + 1}`;
        else if (isJudgeDown(job)) down = `run ${run.id} attempt ${i + 1}`;
      }
    }
  }
  if (passedIn) return { ok: true, state: 'pass', why: `${label} passed on ${want} (${passedIn})` };
  if (pending) return { ok: false, state: 'pending', why: `the ${label} on ${want} is still running` };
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

export function reviewReason(files) {
  if (files.length === 0) return 'no changed files could be read for this head';
  const gate = gateFilesTouched(files);
  if (gate.length > 0) return `gate file: ${gate[0].file}`;
  const room = files.find(drawsRoom);
  if (room) return `draws a Customer room: ${room}`;
  return null;
}

const TEST_PATH = /(^|\/)tests?\/|\.(test|spec|pw)\.[cm]?[jt]sx?$/;
export const drawsRoom = (f) => reachesLook([f]) && !TEST_PATH.test(f);

export function requiredChecks(files) {
  const out = [];
  const review = reviewReason(files);
  if (review) out.push({ check: REVIEW_CHECK, reason: review });
  const judge = judgeReason(files);
  if (judge) out.push({ check: JUDGE_CHECK, reason: judge });
  return out;
}

export const judgeDownNeed = (verdict) =>
  verdict?.state === 'none' && /the judge was down in run/.test(String(verdict.why ?? ''))
    ? { check: REVIEW_CHECK, reason: 'the judge was down on this head, and this change needs its verdict' }
    : null;

export const missingTitle = (why) =>
  /the judge was down in run/.test(String(why ?? ''))
    ? 'judge down: CI review (no verdict yet; the review re-runs when the judge is back)'
    : 'Review sign-off missing';

export const missingWhy = (why, pull) =>
  pull?.draft
    ? `this pull request is a draft and the CI review skips drafts (${REVIEW_WORKFLOW}): run \`gh pr ready ${pull.number}\``
    : why;

export const failOnly = (needs) => [REVIEW_CHECK, JUDGE_CHECK].filter((c) => !(needs ?? []).some((n) => n.check === c));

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

const caches = new WeakMap();
const cacheFor = (get) => {
  if (!caches.has(get)) caches.set(get, { trees: new Map(), bases: new Map(), live: new Map(), window: new Map(), foreign: new Map() });
  return caches.get(get);
};

/** External: A list GitHub can't give whole under one filter (more than 1,000), with the count it reported. */
class TooMany extends Error {
  constructor(what, total) {
    super(`${what}: more than 1,000 listed${total ? ` (${total})` : ''}, not whole; the seal fails closed`);
    this.total = total;
  }
}

function pageOf(what, r, key) {
  if (r === null || typeof r !== 'object' || Array.isArray(r)) throw new Error(`${what}: no readable answer; the seal fails closed`);
  if (!Array.isArray(r[key])) throw new Error(`${what}: not a list; the seal fails closed`);
  if (!Number.isSafeInteger(r.total_count) || r.total_count < 0) throw new Error(`${what}: no readable total_count; the seal fails closed`);
  return { batch: r[key], total: r.total_count };
}

export async function readReviewRuns(repo, sha, token, branch, get = api, now = Date.now) {
  const file = REVIEW_WORKFLOW.split('/').pop();
  const cache = cacheFor(get);
  const out = new Map();
  const whole = async (what, path, key) => {
    const all = [];
    let total = 0;
    for (let page = 1; ; page++) {
      if (page > 10) throw new TooMany(what, total);
      const { batch, total: count } = pageOf(what, await get(`${path}&per_page=100&page=${page}`, token), key);
      total = Math.max(total, count);
      if (total > 1000) throw new TooMany(what, total);
      all.push(...batch);
      // External: Ten full pages are never taken as whole, even when the count says 1,000: GitHub may cap the count too. The
      // window is then read in slices instead (readWindow); a head's own list fails closed.
      if (batch.length < 100) break;
    }
    if (all.length < total) throw new Error(`${what}: ${all.length} of ${total} read, not whole; the seal fails closed`);
    return all;
  };
  const runs = (q) =>
    whole(`${file} runs (${decodeURIComponent(q)})`, `/repos/${repo}/actions/workflows/${file}/runs?${q}`, 'workflow_runs');
  const byId = async (id, why) => {
    const run = await get(`/repos/${repo}/actions/runs/${id}`, token, { missingOk: true });
    if (run?.id !== id) throw new Error(`run ${id} (${why}) could not be read; the seal fails closed`);
    return run;
  };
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
  const otherCode = (r) => {
    const t = String(r?.head_commit?.tree_id ?? '').toLowerCase();
    return SHA40.test(t) && t !== tree && String(r?.head_sha ?? '').toLowerCase() !== sha.toLowerCase();
  };

  if (!cache.live.has(repo))
    cache.live.set(repo, await readIndexLive(repo, token, get, get === api ? (q, v) => graphql(q, v, token) : null));
  const bounds = cache.live.get(repo);
  if (!bounds.open && now() > bounds.end) {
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
    const { repository_id: home, head_repository_id: from } = a.workflow_run;
    if (home != null && from != null && home !== from) continue;
    const run = await byId(id, `named by ${name}`);
    if (run.path !== REVIEW_WORKFLOW || run.event !== 'pull_request_target' || otherCode(run)) cache.foreign.set(seen, true);
    else out.set(id, run);
  }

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

export async function readIndexLive(repo, token, get = api, graph = null) {
  const workflow = await get(`/repos/${repo}/actions/workflows/${REVIEW_WORKFLOW.split('/').pop()}`, token);
  const start = Date.parse(workflow?.created_at ?? '');
  if (!Number.isFinite(start)) throw new Error(`${REVIEW_WORKFLOW}: no readable created_at; the seal fails closed`);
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

export const INDEX_HISTORY_QUERY = `query($owner: String!, $name: String!, $ref: String!, $path: String!, $after: String) {
  repository(owner: $owner, name: $name) { object(expression: $ref) { ... on Commit {
    history(path: $path, first: 20, after: $after) { pageInfo { hasNextPage endCursor } nodes {
      oid parents { totalCount } file(path: $path) { object { ... on Blob { text isTruncated } } }
      associatedPullRequests(first: 10) { nodes { mergeCommit { oid } baseRefName mergedAt } } } } } } } }`;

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

export async function readTree(repo, sha, token, get = api) {
  const { trees } = cacheFor(get);
  if (!trees.has(sha)) {
    const t = String((await get(`/repos/${repo}/git/commits/${sha}`, token))?.tree?.sha ?? '');
    if (!SHA40.test(t)) throw new Error(`the tree of ${sha} could not be read; the seal fails closed`);
    trees.set(sha, t);
  }
  return trees.get(sha);
}

async function readAttempts(repo, run, token) {
  const out = [];
  for (let n = 1; n <= Math.max(1, Number(run.run_attempt) || 1); n++) {
    out.push((await runJobs(`/repos/${repo}/actions/runs/${run.id}/attempts/${n}/jobs`, (p) => api(p, token))) ?? []);
  }
  return out;
}

async function main() {
  const { HEAD_SHA, REPO, PR_NUMBER } = process.env;
  const GH_TOKEN = githubToken();
  if (!HEAD_SHA || !REPO) {
    console.error('::error::review-marker needs HEAD_SHA and REPO');
    process.exit(1);
  }
  let needs = [{ check: REVIEW_CHECK, reason: 'not a pull request' }];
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
    console.error(`::error title=${titleFor(e.message, 'Review sign-off unreadable')}::${e.message}`);
    process.exit(1);
  });
