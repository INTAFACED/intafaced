#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { appendFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { githubFetch, githubToken } from './github-fetch.mjs';
import { building, onlyLateRed } from './phase.mjs';
import { refusalDetail } from './refusal.mjs';
import { runJobs } from './run-jobs.mjs';

export const RUNS = 100;
const day = (iso) => String(iso).slice(0, 10);
const counts = (r) => r.conclusion !== 'cancelled' && r.conclusion !== 'skipped';

export function firstOfDay(r, runs) {
  return !runs.some((o) => o.id < r.id && day(o.created_at) === day(r.created_at) && counts(o));
}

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

// A run that is red only in the checks that came after its merge tested everything a base stands for. Only the red ones newer
// than the newest green run are asked, and at most this many.
const ASKED = 15;
export async function forgiveLate(runs, jobsOf, early = building) {
  if (!early) return runs;
  const newer = [...runs].sort((a, b) => b.id - a.id).filter(counts);
  const green = newer.findIndex((r) => r.conclusion === 'success');
  const red = newer.slice(0, green < 0 ? ASKED : green).filter((r) => r.conclusion === 'failure');
  const late = new Set();
  await Promise.all(red.slice(0, ASKED).map(async (r) => onlyLateRed((await jobsOf(r)) ?? [], early) && late.add(r.id)));
  return runs.map((r) => (late.has(r.id) ? { ...r, conclusion: 'success' } : r));
}

async function read(path) {
  const res = await githubFetch(path, {
    headers: { authorization: `Bearer ${githubToken()}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GitHub ${res.status} on GET ${path}: not retried${refusalDetail(res.headers, text)}`);
  return JSON.parse(text);
}

export const mainRuns = async (repo) =>
  (await read(`/repos/${repo}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=${RUNS}`)).workflow_runs ?? [];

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
    const runs = await forgiveLate(await mainRuns(repo), (r) => runJobs(`/repos/${repo}/actions/runs/${r.id}/jobs`, read));
    const self = runs.find((r) => String(r.id) === String(id)) ?? { id: Number(id), created_at: new Date().toISOString() };
    answer = pickBase({ self, head, runs, contains });
  } catch (e) {
    answer = { sha: null, why: `main's runs could not be read (${e.message.split('\n')[0]}): everything runs` };
  }
  console.log(`main base: ${answer.sha ?? 'none, everything runs'} (${answer.why})`);
  if (out) appendFileSync(out, `sha=${answer.sha ?? ''}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main();
