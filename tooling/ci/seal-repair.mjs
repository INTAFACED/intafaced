#!/usr/bin/env node
// Lets a repair of the seal in when the seal on main is itself broken: a pull request that changes only the seal's own
// files passes once CI is green, the CI review PASSed its newest commit, no workflow on it may write checks and the
// factory switch says run. It imports none of the seal's judges, so no fault in them can stop it.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { githubFetch } from './github-fetch.mjs';

export const SEAL_FILES =
  /^(?:\.github\/workflows\/merge-seal\.yml|tooling\/ci\/(?:merge-seal|seal-repair|journey-pick|critical-flows|factory-switch|api-budget)(?:\.test)?\.mjs)$/;
const GREEN = new Set(['success', 'skipped', 'neutral']);
const newest = (runs) => [...runs].sort((a, b) => b.id - a.id)[0];

const WRITES = fileURLToPath(new URL('./workflow-writes.mjs', import.meta.url));
const workflowWrites = (repo, pull) =>
  spawnSync(process.execPath, [WRITES, '--seal'], {
    env: { ...process.env, REPO: repo, HEAD_SHA: pull.head.sha, PR_NUMBER: String(pull.number) },
    stdio: ['ignore', 'inherit', 'inherit'],
  }).status !== 0;

export async function repairs({ repo, pull, get, asksToWriteChecks = workflowWrites }) {
  const files = await get(`/repos/${repo}/pulls/${pull.number}/files?per_page=100`);
  const paths = files.flatMap((f) => [f.filename, f.previous_filename ?? f.filename]);
  if (!paths.length || files.length === 100 || paths.some((p) => !SEAL_FILES.test(p))) return false;
  if (paths.some((p) => p.startsWith('.github/')) && asksToWriteChecks(repo, pull)) return false;
  const sha = pull.head.sha;
  const runs = async (file, event) =>
    (await get(`/repos/${repo}/actions/workflows/${file}/runs?head_sha=${sha}&event=${event}&per_page=100`)).workflow_runs;
  const ci = newest(await runs('ci.yml', 'pull_request'));
  if (ci?.status !== 'completed' || !GREEN.has(ci.conclusion)) return false;
  let passed = false;
  for (const run of await runs('ci-review.yml', 'pull_request_target'))
    for (let n = 1; n <= run.run_attempt; n++) {
      const { jobs } = await get(`/repos/${repo}/actions/runs/${run.id}/attempts/${n}/jobs?per_page=100`);
      const verdict = jobs.find((j) => j.name === 'CI review')?.steps?.find((s) => s.name === 'Verdict')?.conclusion;
      if (verdict === 'failure') return false;
      if (verdict === 'success') passed = true;
    }
  if (!passed) return false;
  const factory = await get(`/repos/${repo}/contents/FACTORY?ref=factory-switch`);
  return Buffer.from(factory.content, 'base64').toString().trim() === 'run';
}

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_EVENT_PATH, GH_TOKEN, APP_TOKEN, RUN_URL } = process.env;
  const event = JSON.parse(readFileSync(GITHUB_EVENT_PATH, 'utf8'));
  const call = async (path, token = GH_TOKEN, body) => {
    const res = await githubFetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: body && JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
    return res.json();
  };
  const sha = event.pull_request?.head.sha ?? event.workflow_run.head_sha;
  for (const { number } of await call(`/repos/${repo}/commits/${sha}/pulls?per_page=100`)) {
    const pull = await call(`/repos/${repo}/pulls/${number}`);
    if (pull.state !== 'open' || pull.draft || pull.base.ref !== 'main' || pull.head.sha !== sha) continue;
    if (pull.head.repo?.full_name !== repo) continue;
    if (!(await repairs({ repo, pull, get: call }))) continue;
    await call(`/repos/${repo}/check-runs`, APP_TOKEN, {
      name: 'CI merge seal',
      head_sha: sha,
      status: 'completed',
      conclusion: 'success',
      details_url: RUN_URL,
      output: { title: 'It may merge', summary: "It changes only the seal's own files; CI is green and the CI review passed it." },
    });
    console.log(`#${number}: a repair of the seal, passed`);
  }
}

if (process.argv[1]?.endsWith('/seal-repair.mjs')) await main();
