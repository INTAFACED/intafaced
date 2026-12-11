#!/usr/bin/env node
import { runJobs } from './run-jobs.mjs';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CI_WORKFLOW, recheckStep, SEAL_WORKFLOWS } from './journey-seal.mjs';
import { httpMessage, titleFor } from './api-budget.mjs';
import { githubFetch } from './github-fetch.mjs';

export const SWITCH_BRANCH = 'factory-switch';
export const SWITCH_FILE = 'FACTORY';
export const SWITCH_STEPS = ['The factory switch says run', 'Require the named journey steps on this exact head'];

export function judgeSwitch(text) {
  const state = typeof text === 'string' ? text.trim() : '';
  if (state === 'run') return { pass: true, state };
  return {
    pass: false,
    state,
    why: `${SWITCH_FILE} on branch ${SWITCH_BRANCH} says ${JSON.stringify(state.slice(0, 40))}, not "run"`,
  };
}

export async function readSwitch({ repo, token, fetchImpl = token ? githubFetch : fetch }) {
  const path = `/repos/${repo}/contents/${SWITCH_FILE}?ref=${SWITCH_BRANCH}`;
  const res = await fetchImpl(`https://api.github.com${path}`, {
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), accept: 'application/vnd.github.raw' },
  });
  if (!res.ok) throw new Error(httpMessage(path, res));
  return res.text();
}

export async function switchProblem(opts) {
  try {
    const v = judgeSwitch(await readSwitch(opts));
    return v.pass ? null : { title: 'Factory paused', why: `${v.why}, so nothing merges (owner decision 2026-11-07)` };
  } catch (e) {
    return { title: titleFor(e.message, 'Factory switch unreadable'), why: `${e.message}; the seal fails closed, so nothing merges` };
  }
}

export function sweepWants(paused, seal) {
  if (paused) return seal?.conclusion === 'success';
  return seal?.conclusion === 'failure' && (seal.steps ?? []).some((s) => SWITCH_STEPS.includes(s?.name) && s?.conclusion === 'failure');
}

export async function sweepHead({
  repo,
  sha,
  paused,
  get,
  post,
  sleep,
  polls = 75,
  pollMs = 20_000,
  workflow = CI_WORKFLOW,
  event = 'pull_request',
}) {
  for (let poll = 1; ; poll++) {
    const runs = (await get(`/repos/${repo}/actions/workflows/${workflow}/runs?head_sha=${sha}&event=${event}&per_page=100`))
      ?.workflow_runs;
    if (!Array.isArray(runs)) throw new Error(`${workflow} runs on ${sha}: not a list`);
    const jobsByRun = new Map();
    let step = recheckStep(runs, jobsByRun, event);
    while (step.act === 'jobs') {
      const jobs = await runJobs(`/repos/${repo}/actions/runs/${step.runId}/jobs?filter=latest`, get);
      if (!Array.isArray(jobs)) throw new Error(`run ${step.runId}'s jobs: not a list`);
      jobsByRun.set(step.runId, jobs);
      step = recheckStep(runs, jobsByRun, event);
    }
    if (step.act === 'done') return step.msg.replace('read the steps', 'read the switch');
    if (step.act === 'start') return `no verdict yet (${step.msg}); it reads the switch when it gives one`;
    if (step.act === 'fail') throw new Error(step.msg);
    if (step.act === 'rerun') {
      const seal = jobsByRun.get(step.runId).find((j) => String(j.id) === step.jobId);
      if (!sweepWants(paused, seal)) return `the seal (${seal?.conclusion}) is left as it is`;
      const { status, message = '' } = await post(`/repos/${repo}/actions/jobs/${step.jobId}/rerun`);
      if (status === 403 && /already running/i.test(message)) return `run ${step.runId} is already re-running`;
      if (status !== 201) throw new Error(`could not re-run the seal job ${step.jobId}: HTTP ${status} ${message}`);
      return `re-ran the ${seal.conclusion} seal job ${step.jobId} of run ${step.runId}`;
    }
    if (poll >= polls) throw new Error(`${step.msg} after ${(polls * pollMs) / 60_000} min; push to the switch again`);
    await sleep(pollMs);
  }
}

export async function sweep({ repo, base, paused, get, post, sleep, log = console.log }) {
  const pulls = [];
  for (let page = 1; page <= 10; page++) {
    const p = await get(`/repos/${repo}/pulls?state=open&base=${base}&per_page=100&page=${page}`);
    if (!Array.isArray(p)) throw new Error('the open pull requests: not a list');
    pulls.push(...p);
    if (p.length < 100) break;
    if (page === 10) throw new Error('more than 1,000 open pull requests, not whole');
  }
  const results = await Promise.allSettled(
    pulls.map(async (p) => {
      const out = [];
      for (const { workflow, event } of SEAL_WORKFLOWS)
        out.push(`${workflow}: ${await sweepHead({ repo, sha: p.head.sha, paused, get, post, sleep, workflow, event })}`);
      return out.join('; ');
    }),
  );
  let failed = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') log(`#${pulls[i].number}: ${r.value}`);
    else {
      failed++;
      console.error(`::error title=Not swept::#${pulls[i].number}: ${r.reason?.message ?? r.reason}`);
    }
  });
  log(`FACTORY ${paused ? 'pause' : 'run'}: ${pulls.length} open pull requests swept, ${failed} could not be`);
  return failed === 0;
}

function apiFor(token) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' };
  return {
    async get(path) {
      const res = await githubFetch(`https://api.github.com${path}`, { headers });
      if (!res.ok) throw new Error(httpMessage(path, res));
      return res.json();
    },
    async post(path) {
      const res = await githubFetch(`https://api.github.com${path}`, { method: 'POST', headers });
      const text = await res.text();
      let message = text;
      try {
        message = JSON.parse(text)?.message ?? text;
      } catch {}
      return { status: res.status, message: String(message).slice(0, 200) };
    },
  };
}

async function main() {
  const { REPO, GH_TOKEN, BASE = 'main' } = process.env;
  if (!REPO || !GH_TOKEN) throw new Error('factory-switch needs REPO and GH_TOKEN');
  const problem = await switchProblem({ repo: REPO, token: GH_TOKEN });
  if (process.argv.includes('--sweep')) {
    const { get, post } = apiFor(GH_TOKEN);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    if (!(await sweep({ repo: REPO, base: BASE, paused: Boolean(problem), get, post, sleep }))) process.exit(1);
    return;
  }
  if (problem) {
    console.error(`::error title=${problem.title}::${problem.why}`);
    process.exit(1);
  }
  console.log('FACTORY=run');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href)
  main().catch((e) => {
    console.error(`::error title=${titleFor(e.message, 'Factory switch failed')}::${e.message}`);
    process.exit(1);
  });
