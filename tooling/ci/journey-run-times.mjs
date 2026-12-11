#!/usr/bin/env node
/**
 * HOW LONG A PULL REQUEST'S REAL-APP JOURNEYS RUN TAKES, AND HOW EVENLY ITS SHARDS END (project-state#4415, ask #3676
 * row 8: the median run 17 minutes or less, and no shard over 1.3 times its run's median shard).
 *
 * Reads the newest pull request runs of real-app-journeys.yml that finished (not cancelled), one row per attempt, so a
 * re-run is its own attempt and never stretches one run's time. A run's time is from its first job's start to its last
 * job's end; a shard's is its job's own. Runs that ran no shard (their pull request touched no journey) are counted
 * apart, since they say nothing about a journey run's length.
 *
 *   node tooling/ci/journey-run-times.mjs [--runs 40] [--repo INTAFACED/intafaced]
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { countCall } from './api-count.mjs';
import { runJobsSync } from './run-jobs.mjs';

export const RUN_BAR_MINUTES = 17;
export const SPREAD_BAR = 1.3;
const SHARD = /^Journeys \(shard \d+ of \d+\)$/;

export const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const minutes = (a, b) => (Date.parse(b) - Date.parse(a)) / 60_000;

/** One attempt's read from its jobs (the jobs API's `jobs`): its time, its shards' times and its spread. Pure. */
export function readAttempt(jobs) {
  const ran = jobs.filter((j) => j.started_at && j.completed_at && j.conclusion !== 'skipped');
  if (!ran.length) return null;
  const start = ran.map((j) => j.started_at).sort()[0];
  const end = ran
    .map((j) => j.completed_at)
    .sort()
    .at(-1);
  const shards = ran.filter((j) => SHARD.test(j.name)).map((j) => minutes(j.started_at, j.completed_at));
  const mid = median(shards);
  return { minutes: minutes(start, end), shards, spread: shards.length ? Math.max(...shards) / mid : null };
}

/** The bars over the attempts read (`readAttempt`'s rows, nulls dropped). Pure. */
export function verdict(rows) {
  const journeys = rows.filter((r) => r && r.shards.length);
  const runMedian = median(journeys.map((r) => r.minutes));
  const over = journeys.filter((r) => r.spread > SPREAD_BAR);
  return {
    attempts: rows.filter(Boolean).length,
    journeyRuns: journeys.length,
    runMedian,
    runBar: runMedian !== null && runMedian <= RUN_BAR_MINUTES,
    spreadOver: over.length,
    worstSpread: journeys.length ? Math.max(...journeys.map((r) => r.spread)) : null,
    spreadBar: journeys.length > 0 && over.length === 0,
  };
}

const gh = (...args) => {
  countCall();
  return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 }));
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const want = Number(argv.includes('--runs') ? argv[argv.indexOf('--runs') + 1] : 40);
  const repo = argv.includes('--repo') ? argv[argv.indexOf('--repo') + 1] : 'INTAFACED/intafaced';
  const rows = [];
  for (let page = 1; rows.length < want && page <= 10; page += 1) {
    const { workflow_runs: runs } = gh(
      `repos/${repo}/actions/workflows/real-app-journeys.yml/runs?event=pull_request&status=completed&per_page=100&page=${page}`,
    );
    if (!runs.length) break;
    for (const run of runs) {
      if (rows.length >= want) break;
      if (run.conclusion === 'cancelled' || run.conclusion === 'skipped') continue;
      const jobs = runJobsSync(`repos/${repo}/actions/runs/${run.id}/attempts/${run.run_attempt}/jobs`, gh);
      const row = jobs ? readAttempt(jobs) : null;
      if (row) rows.push({ id: run.id, attempt: run.run_attempt, created: run.created_at, ...row });
    }
  }
  for (const r of rows)
    console.log(
      `${r.id} attempt ${r.attempt} ${r.created}: ${r.minutes.toFixed(1)} min, ${r.shards.length} shard(s)${r.shards.length ? `, median ${median(r.shards).toFixed(1)}, slowest ${Math.max(...r.shards).toFixed(1)}, ${r.spread.toFixed(2)}x` : ''}`,
    );
  const v = verdict(rows);
  console.log(
    `${v.attempts} attempts, ${v.journeyRuns} ran journeys: median ${v.runMedian?.toFixed(1) ?? 'none'} min (bar ${RUN_BAR_MINUTES}: ${v.runBar ? 'holds' : 'fails'}); ${v.spreadOver} over ${SPREAD_BAR}x their median shard, worst ${v.worstSpread?.toFixed(2) ?? 'none'}x (bar: ${v.spreadBar ? 'holds' : 'fails'})`,
  );
}
