#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { httpMessage, titleFor } from './api-budget.mjs';
import { githubFetch } from './github-fetch.mjs';

export const SWITCH_BRANCH = 'factory-switch';
export const SWITCH_FILE = 'FACTORY';
const WAIT_MS = 15_000;

export function judgeSwitch(text) {
  const state = typeof text === 'string' ? text.trim() : '';
  if (state === 'run') return { pass: true, state };
  return {
    pass: false,
    state,
    why: `${SWITCH_FILE} on branch ${SWITCH_BRANCH} says ${JSON.stringify(state.slice(0, 40))}, not "run"`,
  };
}

export async function readSwitch({ repo, token, fetchImpl = githubFetch }) {
  const path = `/repos/${repo}/contents/${SWITCH_FILE}?ref=${SWITCH_BRANCH}`;
  const res = await fetchImpl(path, {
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

// Re-runs the seal's newest run on a commit, so it is judged as things are now. A seal that is judging may have read what
// changed too early: with more `tries` it is waited for first.
export async function judgeAgain({ repo, sha, get, post, tries = 1, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  for (let n = 1; ; n++) {
    const { workflow_runs } = await get(
      `/repos/${repo}/actions/workflows/merge-seal.yml/runs?head_sha=${sha}&event=pull_request_target&per_page=100`,
    );
    const run = workflow_runs.sort((a, b) => b.id - a.id)[0];
    if (!run) throw new Error('no seal has run on this commit');
    if (run.status === 'completed') {
      const { status, message = '' } = await post(`/repos/${repo}/actions/runs/${run.id}/rerun`);
      if (status === 201) return 'its seal is judged again';
      if (status !== 403 || !/already running/i.test(message))
        throw new Error(`could not re-run the seal (run ${run.id}): HTTP ${status} ${message}`);
    }
    if (n >= tries) return 'its seal is running now';
    await sleep(WAIT_MS);
  }
}

export async function sweep({ repo, base, paused, get, post, log = console.log }) {
  const pulls = [];
  for (let page = 1; page <= 10; page++) {
    const p = await get(`/repos/${repo}/pulls?state=open&base=${base}&per_page=100&page=${page}`);
    if (!Array.isArray(p)) throw new Error('the open pull requests: not a list');
    pulls.push(...p);
    if (p.length < 100) break;
    if (page === 10) throw new Error('more than 1,000 open pull requests, not whole');
  }
  const live = pulls.filter((p) => !p.draft);
  const results = await Promise.allSettled(live.map((p) => judgeAgain({ repo, sha: p.head.sha, get, post })));
  let failed = 0;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled') log(`#${live[i].number}: ${r.value}`);
    else {
      failed++;
      console.error(`::error title=Not swept::#${live[i].number}: ${r.reason?.message ?? r.reason}`);
    }
  });
  log(`FACTORY ${paused ? 'pause' : 'run'}: ${live.length} open pull requests swept, ${failed} could not be`);
  return failed === 0;
}

function apiFor(token) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' };
  return {
    async get(path) {
      const res = await githubFetch(path, { headers });
      if (!res.ok) throw new Error(httpMessage(path, res));
      return res.json();
    },
    async post(path) {
      const res = await githubFetch(path, { method: 'POST', headers });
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
  if (process.argv.includes('--again')) {
    console.log(await judgeAgain({ repo: REPO, sha: process.env.SHA, ...apiFor(GH_TOKEN), tries: 280 }));
    return;
  }
  const problem = await switchProblem({ repo: REPO, token: GH_TOKEN });
  if (process.argv.includes('--sweep')) {
    const { get, post } = apiFor(GH_TOKEN);
    if (!(await sweep({ repo: REPO, base: BASE, paused: Boolean(problem), get, post }))) process.exit(1);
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
