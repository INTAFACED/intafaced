#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runJobs } from './run-jobs.mjs';

export const SEAL = 'CI merge seal';
export const APP_ID = 6023382;
export const APP_SLUG = 'intafaced-merge-seal';
export const WORKFLOW = 'merge-seal.yml';

const CONCLUSIONS = new Set(['success', 'failure', 'cancelled']);

export const conclusionOf = (jobStatus) => (CONCLUSIONS.has(jobStatus) ? jobStatus : 'failure');

const appSeals = (checkRuns) => (checkRuns ?? []).filter((c) => c?.name === SEAL && c?.app?.id === APP_ID);

export function openCheckOf(checkRuns, runId) {
  return (
    appSeals(checkRuns)
      .filter((c) => c?.external_id === String(runId) && c?.status !== 'completed')
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

/** External: When a run's latest attempt started: a re-run starts it again (GitHub sets run_started_at per attempt). */
const startOf = (r) => Date.parse(r?.run_started_at ?? r?.created_at ?? '') || 0;

export function newerRun(runs, runId) {
  const seals = (runs ?? []).filter((r) => r?.event === 'pull_request_target');
  const mine = seals.find((r) => String(r?.id) === String(runId));
  const after = (r) => {
    const a = startOf(r);
    const b = startOf(mine);
    return mine && a && b && a !== b ? a > b : Number(r?.id) > Number(runId);
  };
  return seals.filter((r) => String(r?.id) !== String(runId) && after(r)).sort((a, b) => startOf(b) - startOf(a) || b.id - a.id)[0] ?? null;
}

const output = (runUrl, title) => ({
  title,
  summary: `The verdict of the \`${SEAL}\` job in ${runUrl}; its steps and errors are there.`,
});

export function caller(token, { fetchFn = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  return async (method, path, body) => {
    let last;
    for (let i = 0; i < 3; i++) {
      if (i) await wait(5_000 * i);
      try {
        const res = await fetchFn(`https://api.github.com${path}`, {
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
        const text = await res.text();
        if (res.status >= 200 && res.status < 300) return text ? JSON.parse(text) : null;
        last = new Error(`GitHub ${res.status} on ${method} ${path}: ${text.slice(0, 200)}`);
        if (res.status < 500) throw last;
      } catch (e) {
        last = e;
        if (/^GitHub [1-4]\d\d /.test(e.message)) throw e;
      }
    }
    throw last;
  };
}

export const PUBLISH = "The seal's verdict from its App";

export const NOW = 'Does the seal wait for its inputs';

export function onlyWaited(run, jobs) {
  if (run?.status !== 'completed' || run?.conclusion !== 'success' || !Array.isArray(jobs)) return false;
  const job = (name) => jobs.find((j) => j?.name === name);
  return job(NOW)?.conclusion === 'success' && job(PUBLISH)?.conclusion === 'skipped';
}

async function superseded({ read, repo, sha, runId }) {
  const q = new URLSearchParams({ head_sha: sha, event: 'pull_request_target', per_page: '100' });
  let runs = (await read('GET', `/repos/${repo}/actions/workflows/${WORKFLOW}/runs?${q}`))?.workflow_runs;
  if (!Array.isArray(runs)) throw new Error(`${WORKFLOW} runs on ${sha}: not a list`);
  for (;;) {
    const newer = newerRun(runs, runId);
    if (!newer || newer.status !== 'completed' || newer.conclusion !== 'success') return newer;
    const attempt = Number(newer.run_attempt) || 1;
    const jobs = await runJobs(`/repos/${repo}/actions/runs/${newer.id}/attempts/${attempt}/jobs`, (page) => read('GET', page)).catch(
      () => null,
    );
    if (!onlyWaited(newer, jobs)) return newer;
    runs = runs.filter((r) => r !== newer);
  }
}

async function listed({ call, repo, sha }) {
  const q = new URLSearchParams({ check_name: SEAL, app_id: String(APP_ID), filter: 'all', per_page: '100' });
  return appSeals((await call('GET', `/repos/${repo}/commits/${sha}/check-runs?${q}`))?.check_runs);
}

async function write({ call, read, repo, sha, runId, runUrl }, body) {
  const all = await listed({ call, repo, sha });
  const mine = openCheckOf(all, runId);
  const newest = all.reduce((m, c) => Math.max(m, Number(c.id)), 0);
  let id;
  if (mine && mine.id === newest) {
    await call('PATCH', `/repos/${repo}/check-runs/${mine.id}`, body);
    id = mine.id;
  } else id = (await call('POST', `/repos/${repo}/check-runs`, { name: SEAL, head_sha: sha, external_id: String(runId), ...body })).id;
  const newer = await superseded({ read, repo, sha, runId });
  if (newer)
    await call('PATCH', `/repos/${repo}/check-runs/${id}`, {
      status: 'completed',
      conclusion: 'cancelled',
      details_url: runUrl,
      output: output(runUrl, `Superseded by run ${newer.id}, which judges this head`),
    });
  return { id, newer };
}

export async function open(ctx) {
  const newer = await superseded(ctx);
  if (newer) return { skipped: `run ${newer.id} is newer on this head and writes the App's check` };
  const { id, newer: late } = await write(ctx, {
    status: 'in_progress',
    details_url: ctx.runUrl,
    output: output(ctx.runUrl, 'The seal is judging this head'),
  });
  return late ? { skipped: `run ${late.id} started while this one wrote; check ${id} set to cancelled` } : { id };
}

export async function close({ jobStatus, wait = (ms) => new Promise((r) => setTimeout(r, ms)), ...ctx }) {
  let newer = await superseded(ctx);
  for (let i = 0; ['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(newer?.status) && i < 4; i++) {
    await wait(15_000);
    newer = await superseded(ctx);
  }
  if (newer) return { skipped: `run ${newer.id} is newer on this head and writes the App's check` };
  const conclusion = conclusionOf(jobStatus);
  const { id, newer: late } = await write(ctx, {
    status: 'completed',
    conclusion,
    details_url: ctx.runUrl,
    output: output(ctx.runUrl, conclusion === 'success' ? 'The seal passed' : `The seal ended: ${conclusion}`),
  });
  return late ? { skipped: `run ${late.id} started while this one wrote; check ${id} set to cancelled` } : { conclusion };
}

export async function prior({ call, repo, sha }) {
  return (await listed({ call, repo, sha })).length > 0;
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--prior') {
    const { APP_TOKEN, REPO, HEAD_SHA, GITHUB_OUTPUT } = process.env;
    if (!APP_TOKEN || !REPO || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !GITHUB_OUTPUT)
      throw new Error('seal-app-check --prior needs APP_TOKEN, REPO, HEAD_SHA and GITHUB_OUTPUT');
    const was = await prior({ call: caller(APP_TOKEN), repo: REPO, sha: HEAD_SHA });
    console.log(`${SEAL} from the App: ${was ? 'a check already stands on' : 'none yet on'} ${HEAD_SHA}`);
    return appendFileSync(GITHUB_OUTPUT, `prior=${was}\n`);
  }
  const { APP_TOKEN, REPO, HEAD_SHA, RUN_ID, RUN_URL, JOB_STATUS } = process.env;
  if (!['--open', '--close'].includes(mode) || !APP_TOKEN || !REPO || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !RUN_ID || !RUN_URL)
    throw new Error('seal-app-check needs --open or --close, and APP_TOKEN, REPO, HEAD_SHA, RUN_ID and RUN_URL');
  const ctx = { call: caller(APP_TOKEN), read: caller(APP_TOKEN), repo: REPO, sha: HEAD_SHA, runId: RUN_ID, runUrl: RUN_URL };
  const r = mode === '--open' ? await open(ctx) : await close({ ...ctx, jobStatus: JOB_STATUS });
  if (r.skipped) console.log(`${SEAL} from the App: nothing written, ${r.skipped}`);
  else if (r.id) console.log(`${SEAL} from the App: check run ${r.id} is in progress on ${HEAD_SHA}`);
  else console.log(`${SEAL} from the App: ${r.conclusion} on ${HEAD_SHA}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((e) => {
    console.error(`::warning title=${SEAL} from the App::${e.message}`);
    process.exit(1);
  });
