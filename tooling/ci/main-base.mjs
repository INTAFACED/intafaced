#!/usr/bin/env node
/**
 * MAIN BASE: what a push to main tests (project-state#4566). Every push to main ran every test, about 1,700 runner
 * minutes and a 572 s median, though most pushes change one package. A push to main now tests what changed since main's
 * newest green CI run, with the same classification a pull request gets (ci-affected.mjs). What it does not run passed
 * on that green run's commit, and nothing it reads has changed since.
 *
 * The answer is the base commit (`sha=<base>`), or none, which tests everything, as before:
 *   - the first run on main of each UTC day (no earlier run that day still counts): one full run a day still catches what
 *     no file change explains (a date, an image tag, a test that reads a path no classification knows);
 *   - a full run of the day that came back red after the newest green run: the red has no file change to bring it back,
 *     so every run tests everything until one is green;
 *   - no green run among main's newest 100 on this commit's line, or the runs can't be read.
 * Only runs started before this one count, on commits this one contains, finished green or red. A red run between the
 * green one and this one needs nothing more: its change is in this run's diff, so its tests run again, and main stays
 * red until they pass. Main trust, the bisect and base-failures read these runs as they read the full ones.
 *
 *   node tooling/ci/main-base.mjs   (GH_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_SHA): writes `sha=` to
 *                                   GITHUB_OUTPUT, empty for a full run, and prints why. One GET call.
 * Its tests: tooling/ci/main-base.test.mjs.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { refusalDetail } from './refusal.mjs';

export const RUNS = 100;
const day = (iso) => String(iso).slice(0, 10);
const counts = (r) => r.conclusion !== 'cancelled' && r.conclusion !== 'skipped';

/** Whether run `r` was its day's first run that counts, among `runs` (each run's own view: only runs before it). */
export function firstOfDay(r, runs) {
  return !runs.some((o) => o.id < r.id && day(o.created_at) === day(r.created_at) && counts(o));
}

/**
 * The base (pure): { sha, why } or { sha: null, why }. `self` is this run (id, created_at), `runs` main's push runs of
 * ci.yml (id, head_sha, status, conclusion, created_at; this run's among them or not), `contains(sha)` whether this
 * commit contains `sha`.
 */
export function pickBase({ self, head, runs, contains }) {
  const before = runs.filter((r) => r.id < self.id && r.head_sha !== head);
  if (firstOfDay(self, before)) return { sha: null, why: `the first run on main of ${day(self.created_at)} (UTC) tests everything` };
  const done = before
    .filter((r) => r.status === 'completed' && (r.conclusion === 'success' || r.conclusion === 'failure'))
    .sort((a, b) => b.id - a.id);
  const reds = [];
  for (const r of done) {
    if (!contains(r.head_sha)) continue;
    if (r.conclusion === 'failure') {
      reds.push(r);
      continue;
    }
    const daily = reds.find((red) => firstOfDay(red, runs));
    if (daily)
      return {
        sha: null,
        why: `run ${daily.id}, the full run of ${day(daily.created_at)}, was red after the newest green run ${r.id}: everything runs until one is green`,
      };
    return { sha: r.head_sha, why: `what changed since ${r.head_sha.slice(0, 10)}, main's newest green run ${r.id}` };
  }
  return { sha: null, why: `no green run among main's newest ${runs.length} on this commit's line` };
}

export async function mainRuns(repo) {
  const path = `/repos/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=${RUNS}`;
  const res = await githubFetch(`https://api.github.com${path}`, {
    headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub ${res.status} on GET ${path}: not retried${refusalDetail(res.headers, text)}`);
  return JSON.parse(text).workflow_runs ?? [];
}

const contains = (sha) => {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, 'HEAD'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};

async function main() {
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: id, GITHUB_SHA: head, GITHUB_OUTPUT: out } = process.env;
  let answer;
  try {
    const runs = await mainRuns(repo);
    const self = runs.find((r) => String(r.id) === String(id)) ?? { id: Number(id), created_at: new Date().toISOString() };
    answer = pickBase({ self, head, runs, contains });
  } catch (e) {
    answer = { sha: null, why: `main's runs could not be read (${e.message.split('\n')[0]}): everything runs` };
  }
  console.log(`main base: ${answer.sha ?? 'none, everything runs'} (${answer.why})`);
  if (out) appendFileSync(out, `sha=${answer.sha ?? ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
