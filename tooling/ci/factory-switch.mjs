#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { httpMessage, titleFor } from './api-budget.mjs';
import { githubFetch } from './github-fetch.mjs';

export const SWITCH_BRANCH = 'factory-switch';
export const SWITCH_FILE = 'FACTORY';
export const WAIT_FAST_MS = 4_000;
export const WAIT_SLOW_MS = 15_000;
const FAST_TRIES = 8;
/** What merge-seal.mjs writes, and the App it writes as (it imports this file, so they stand here). */
export const SEAL = 'CI merge seal';
export const SEAL_APP = 6023382;
/** How often a commit without any seal is looked up: a little over a minute in all. */
const EMPTY_TRIES = 11;
export const waitMsFor = (n) => (n <= FAST_TRIES ? WAIT_FAST_MS : WAIT_SLOW_MS);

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
// changed too early: with more `tries` it is waited for first. `ended` is the run whose end asks, as `<id>.<attempt>`: a seal that passed
// with it is not asked again, and while CI still runs it is left to CI's own end (`beforeCi`: the run that ended isn't CI).
export async function judgeAgain({
  repo,
  sha,
  ended,
  beforeCi = false,
  get,
  post,
  tries = 1,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  if (beforeCi) {
    const { workflow_runs } = await get(`/repos/${repo}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=pull_request&per_page=100`);
    const ci = workflow_runs.sort((a, b) => b.id - a.id)[0];
    if (ci && ci.status !== 'completed') return 'CI still runs, and its end asks for the seal';
  }
  for (let n = 1; ; n++) {
    const { workflow_runs } = await get(
      `/repos/${repo}/actions/workflows/merge-seal.yml/runs?head_sha=${sha}&event=pull_request_target&per_page=100`,
    );
    const run = workflow_runs.sort((a, b) => b.id - a.id)[0];
    // GitHub's list can be empty for a moment, and nobody else asks for this commit again.
    if (!run && n >= Math.min(tries, EMPTY_TRIES)) throw new Error('no seal has run on this commit');
    if (run?.status === 'completed') {
      if (ended) {
        const seals = await get(`/repos/${repo}/commits/${sha}/check-runs?check_name=${encodeURIComponent(SEAL)}&app_id=${SEAL_APP}`);
        const seal = seals.check_runs.sort((a, b) => b.id - a.id)[0];
        if (seal?.conclusion === 'success' && seal.external_id?.split(' ').includes(ended)) return 'its seal passed with this run already';
      }
      const { status, message = '' } = await post(`/repos/${repo}/actions/runs/${run.id}/rerun`);
      if (status === 201) return 'its seal is judged again';
      if (status !== 403 || !/already running/i.test(message))
        throw new Error(`could not re-run the seal (run ${run.id}): HTTP ${status} ${message}`);
    }
    if (n >= tries) return 'its seal is running now';
    await sleep(waitMsFor(n));
  }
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
  const { REPO, GH_TOKEN } = process.env;
  if (!REPO || !GH_TOKEN) throw new Error('factory-switch needs REPO and GH_TOKEN');
  if (process.argv.includes('--again')) {
    const { SHA: sha, ENDED: ended, WORKFLOW } = process.env;
    console.log(await judgeAgain({ repo: REPO, sha, ended, beforeCi: WORKFLOW !== 'CI', ...apiFor(GH_TOKEN), tries: 285 }));
    return;
  }
  const problem = await switchProblem({ repo: REPO, token: GH_TOKEN });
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
