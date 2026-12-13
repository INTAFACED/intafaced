#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { AUTO_REVERT_BRANCH } from './exact-revert.mjs';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { mainRuns, pickBase } from './main-base.mjs';
import { refusalDetail } from './refusal.mjs';
import { runJobs } from './run-jobs.mjs';

export const NEVER_REUSED = ['.github/', 'tooling/ci/'];
export const JOB = { tests: 'Affected tests', gates: 'Doctrine gates' };
export const EXCUSE_STEP = 'Failures main already has';

export function testedIn(kind, log) {
  const text = String(log ?? '');
  if (kind === 'gates') {
    const m = /judging ([0-9a-f]{40}) merged onto main ([0-9a-f]{40})/.exec(text);
    return m ? { head: m[1], base: m[2] } : null;
  }
  const merge = /\+([0-9a-f]{40}):refs\/remotes\/pull\/\d+\/merge/.exec(text)?.[1];
  const m = /HEAD is now at ([0-9a-f]+) Merge ([0-9a-f]{40}) into ([0-9a-f]{40})/.exec(text);
  return merge && m && merge.startsWith(m[1]) ? { head: m[2], base: m[3], merge } : null;
}

export function mergedPull(pulls, sha, repo) {
  const ours = (p) => p.merge_commit_sha === sha && p.merged_at && p.base?.ref === 'main' && p.head?.repo?.full_name === repo;
  return (pulls ?? []).find(ours) ?? null;
}

export function mayReuse({ parents, base, pr, files = [] }) {
  if (parents.length !== 1) return { ok: false, why: 'this commit is not a squash merge (one parent)' };
  if (base !== parents[0]) return { ok: false, why: "main's newest green run is not on this commit's parent" };
  if (pr === undefined) return { ok: true, why: 'not read yet' };
  if (!pr) return { ok: false, why: 'no pull request from this repository into main merged as this commit' };
  if (AUTO_REVERT_BRANCH.test(pr.head.ref)) return { ok: false, why: "main-bisect's automatic revert is judged by main as it is" };
  const ci = files.filter((f) => NEVER_REUSED.some((p) => f.startsWith(p)));
  if (ci.length) return { ok: false, why: `it changes CI itself (${ci.slice(0, 3).join(', ')})` };
  return { ok: true, why: `pull request #${pr.number}` };
}

export function testedThisTree({ kind, run, jobs, seen, parent, head, sameTree }) {
  if (run.status !== 'completed' || run.conclusion !== 'success')
    return { ok: false, why: `run ${run.id} ended ${run.conclusion ?? run.status}` };
  const job = jobs.find((j) => j.name === JOB[kind]);
  if (job?.conclusion !== 'success') return { ok: false, why: `run ${run.id}'s ${JOB[kind]} was ${job?.conclusion ?? 'missing'}` };
  if (!seen) return { ok: false, why: `run ${run.id}'s ${JOB[kind]} log names no tested merge` };
  if (seen.head !== head) return { ok: false, why: `run ${run.id} tested head ${seen.head.slice(0, 10)}, not ${head.slice(0, 10)}` };
  if (seen.base !== parent)
    return {
      ok: false,
      why: `run ${run.id} tested it on main ${seen.base.slice(0, 10)}, not on this commit's parent ${parent.slice(0, 10)}`,
    };
  if (kind === 'gates') {
    const tooling = jobs.filter((j) => /^Tooling tests \(.+\)$/.test(j.name ?? ''));
    if (tooling.length) {
      const bad = tooling.find((j) => j.conclusion !== 'success');
      if (bad) return { ok: false, why: `run ${run.id}'s ${bad.name} was ${bad.conclusion ?? 'missing'}` };
      for (const sh of ['1/4', '2/4', '3/4', '4/4'])
        if (!tooling.some((j) => j.name === `Tooling tests (${sh})`))
          return { ok: false, why: `run ${run.id} is missing Tooling tests (${sh})` };
    }
  }
  if (kind === 'tests') {
    const excused = jobs.find(
      (j) => j.name.startsWith('Tests (') && j.steps?.some((s) => s.name === EXCUSE_STEP && s.conclusion !== 'skipped'),
    );
    if (excused) return { ok: false, why: `run ${run.id}'s ${excused.name} ran on failures main already has, which main never excuses` };
  }
  if (!sameTree) return { ok: false, why: `run ${run.id}'s tested tree is not this commit's` };
  return { ok: true, why: `run ${run.id} passed this tree` };
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const gitOk = (...args) => {
  try {
    return git(...args);
  } catch {
    return null;
  }
};

async function get(path, { json = true } = {}) {
  const res = await githubFetch(path, {
    headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub ${res.status} on GET ${path}: not retried${refusalDetail(res.headers, text)}`);
  return json ? JSON.parse(text) : text;
}

function sameTreeOf(kind, seen, sha) {
  const tree = gitOk('rev-parse', `${sha}^{tree}`);
  if (kind === 'tests') {
    if (gitOk('fetch', '--no-tags', '--quiet', 'origin', seen.merge) === null) return false;
    return gitOk('rev-parse', `${seen.merge}^1`, `${seen.merge}^2`, `${seen.merge}^{tree}`) === [seen.base, seen.head, tree].join('\n');
  }
  if (gitOk('cat-file', '-e', `${seen.head}^{commit}`) === null && gitOk('fetch', '--no-tags', '--quiet', 'origin', seen.head) === null)
    return false;
  return gitOk('merge-tree', '--write-tree', seen.base, seen.head)?.split('\n')[0] === tree;
}

export async function decide(kind, { repo, id, sha }, read = get) {
  const parents = git('rev-list', '--parents', '-n', '1', sha).split(' ').slice(1);
  const runs = await mainRuns(repo);
  const self = runs.find((r) => String(r.id) === String(id)) ?? { id: Number(id), created_at: new Date().toISOString() };
  const contains = (s) => gitOk('merge-base', '--is-ancestor', s, sha) !== null;
  const { sha: base } = pickBase({ self, head: sha, runs, contains });
  const first = mayReuse({ parents, base });
  if (!first.ok) return { run: null, why: first.why };
  const pr = mergedPull(await read(`/repos/${repo}/commits/${sha}/pulls`), sha, repo);
  const files = git('diff', '--name-only', '--no-renames', parents[0], sha).split('\n').filter(Boolean);
  const may = mayReuse({ parents, base, pr, files });
  if (!may.ok) return { run: null, why: may.why };
  const head = pr.head.sha;
  const listed = await read(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${head}&event=pull_request&per_page=20`);
  const candidates = (listed.workflow_runs ?? [])
    .filter((r) => r.head_sha === head && r.path === '.github/workflows/ci.yml' && r.head_repository?.full_name === repo)
    .sort((a, b) => b.id - a.id)
    .slice(0, 3);
  const whys = [];
  for (const run of candidates) {
    let verdict = testedThisTree({ kind, run, jobs: [], seen: null, parent: parents[0], head, sameTree: false });
    if (run.status === 'completed' && run.conclusion === 'success') {
      const jobs = (await runJobs(`/repos/${repo}/actions/runs/${run.id}/jobs?filter=latest`, read)) ?? [];
      const job = jobs.find((j) => j.name === JOB[kind]);
      const seen = job ? testedIn(kind, await read(`/repos/${repo}/actions/jobs/${job.id}/logs`, { json: false })) : null;
      verdict = testedThisTree({ kind, run, jobs, seen, parent: parents[0], head, sameTree: true });
      if (verdict.ok) verdict = testedThisTree({ kind, run, jobs, seen, parent: parents[0], head, sameTree: sameTreeOf(kind, seen, sha) });
    }
    if (verdict.ok) return { run: run.id, why: `#${pr.number}'s ${verdict.why} (${JOB[kind]})` };
    whys.push(verdict.why);
  }
  return { run: null, why: `#${pr.number}: ${whys.join('; ') || `no CI run on its head ${head.slice(0, 10)}`}` };
}

async function main() {
  const kind = process.argv[2];
  if (!JOB[kind]) throw new Error('usage: node tooling/ci/main-reuse.mjs tests|gates');
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_SHA: sha, GITHUB_OUTPUT: out } = process.env;
  let answer;
  try {
    answer = await decide(kind, { repo, id, sha });
  } catch (e) {
    answer = { run: null, why: `it could not be read (${String(e.message).split('\n')[0]})` };
  }
  if (answer.run) console.log(`main reuse (${kind}): pull request CI run ${answer.run} stands for this push: ${answer.why}`);
  else console.log(`main reuse (${kind}): none, this push tests as before: ${answer.why}`);
  if (out) appendFileSync(out, `run=${answer.run ?? ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
