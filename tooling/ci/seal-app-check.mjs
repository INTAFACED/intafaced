#!/usr/bin/env node
/**
 * The seal's verdict, posted by its own GitHub App as a check run named `CI merge seal` (project-state#4258).
 *
 * Every workflow token is GitHub Actions, so a check required from GitHub Actions can be posted by any workflow a pull
 * request adds (probe PRs #12446 and #12447, 2 Dec 2026). The App `intafaced-merge-seal` (APP_ID) is a source no
 * workflow token is: its key is a secret of the `merge-seal` environment, which only main may use, and only
 * merge-seal.yml's jobs read it, running the default branch's scripts and never a pull request's code. The ruleset can then
 * require `CI merge seal` from this App.
 *
 * One App check per seal run (external_id = the run id), so a waiting seal and a re-run never leave an older verdict
 * standing as the newest:
 *   --open   the `now` job's first steps, and the seal job's: an in_progress check on the head, so from the run's start
 *            the App's newest `CI merge seal` there is unfinished and blocks, as a missing Actions seal does. It reuses
 *            this run's check while that is unfinished (a seal that waited for its inputs, then judged in a re-run).
 *   --close  the seal job's last step, whatever happened before it: this run's check completed with the job's status
 *            (JOB_STATUS: success, failure or cancelled; anything else fails). With no check open (its --open failed)
 *            it posts a completed one.
 * Neither step changes the Actions verdict (continue-on-error in merge-seal.yml). A refusal or a limit is never retried.
 *
 *   APP_TOKEN=<installation token> REPO=owner/name HEAD_SHA=<sha> RUN_ID=<id> RUN_URL=<url> [CHECK_ID] [JOB_STATUS]
 *   node tooling/ci/seal-app-check.mjs --open | --close
 */
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const SEAL = 'CI merge seal';
export const APP_ID = 6023382;
export const APP_SLUG = 'intafaced-merge-seal';

const CONCLUSIONS = new Set(['success', 'failure', 'cancelled']);

/** The check run's conclusion for the seal job's status: success only for `success`, and a failure for anything unknown. */
export const conclusionOf = (jobStatus) => (CONCLUSIONS.has(jobStatus) ? jobStatus : 'failure');

/** The App's unfinished seal check run of this run on the head, newest first, or null. */
export function openCheckOf(checkRuns, runId) {
  return (
    (checkRuns ?? [])
      .filter((c) => c?.name === SEAL && c?.app?.id === APP_ID && c?.external_id === String(runId) && c?.status !== 'completed')
      .sort((a, b) => b.id - a.id)[0] ?? null
  );
}

const output = (runUrl, title) => ({
  title,
  summary: `The verdict of the \`${SEAL}\` job in ${runUrl}; its steps and errors are there.`,
});

/** A GitHub call: retried twice on a 5xx or a network error, never on a refusal or a limit. */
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

/** --open: this run's unfinished check, or a new in_progress one. Returns its id. */
export async function open({ call, repo, sha, runId, runUrl }) {
  const q = new URLSearchParams({ check_name: SEAL, app_id: String(APP_ID), filter: 'all', per_page: '100' });
  const listed = await call('GET', `/repos/${repo}/commits/${sha}/check-runs?${q}`);
  const body = { status: 'in_progress', details_url: runUrl, output: output(runUrl, 'The seal is judging this head') };
  const mine = openCheckOf(listed?.check_runs, runId);
  if (mine) {
    await call('PATCH', `/repos/${repo}/check-runs/${mine.id}`, body);
    return mine.id;
  }
  const made = await call('POST', `/repos/${repo}/check-runs`, { name: SEAL, head_sha: sha, external_id: String(runId), ...body });
  return made.id;
}

/** --close: the check `checkId` (or a new one) completed with the job's status. Returns the conclusion posted. */
export async function close({ call, repo, sha, runId, runUrl, checkId, jobStatus }) {
  const conclusion = conclusionOf(jobStatus);
  const body = {
    status: 'completed',
    conclusion,
    details_url: runUrl,
    output: output(runUrl, conclusion === 'success' ? 'The seal passed' : `The seal ended: ${conclusion}`),
  };
  if (/^\d+$/.test(String(checkId ?? ''))) await call('PATCH', `/repos/${repo}/check-runs/${checkId}`, body);
  else await call('POST', `/repos/${repo}/check-runs`, { name: SEAL, head_sha: sha, external_id: String(runId), ...body });
  return conclusion;
}

async function main() {
  const mode = process.argv[2];
  const { APP_TOKEN, REPO, HEAD_SHA, RUN_ID, RUN_URL, CHECK_ID, JOB_STATUS, GITHUB_OUTPUT } = process.env;
  if (!['--open', '--close'].includes(mode) || !APP_TOKEN || !REPO || !/^[0-9a-f]{40}$/.test(HEAD_SHA ?? '') || !RUN_ID || !RUN_URL)
    throw new Error('seal-app-check needs --open or --close, and APP_TOKEN, REPO, HEAD_SHA, RUN_ID and RUN_URL');
  const ctx = { call: caller(APP_TOKEN), repo: REPO, sha: HEAD_SHA, runId: RUN_ID, runUrl: RUN_URL };
  if (mode === '--open') {
    const id = await open(ctx);
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `id=${id}\n`);
    console.log(`${SEAL} from the App: check run ${id} is in progress on ${HEAD_SHA}`);
  } else {
    const conclusion = await close({ ...ctx, checkId: CHECK_ID, jobStatus: JOB_STATUS });
    console.log(`${SEAL} from the App: ${conclusion} on ${HEAD_SHA}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().catch((e) => {
    console.error(`::warning title=${SEAL} from the App::${e.message}`);
    process.exit(1);
  });
