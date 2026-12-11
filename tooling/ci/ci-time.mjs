#!/usr/bin/env node
// The CI time ceiling (project-state#4696): the Doctrine gates step, the fixed part of every CI run's critical path (on a
// push to main that reuses no pull request's run, 188 to 261 s of a 266 s path; project-state#4566), keeps its time under
// main's ceiling. CI's CI time job runs it after the Doctrine gates job, reading that job's step times from GitHub:
// node tooling/ci/ci-time.mjs --ceilings <file>
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { countCall } from './api-count.mjs';
import { NUMBERS } from './ceilings.mjs';
import { runJobsSync } from './run-jobs.mjs';

const NAME = 'CI time';
const JOB = 'Doctrine gates';
const STEP = /^Doctrine gates \(the same list/;

export function verdict(jobs, max) {
  const job = jobs.find((j) => j.name === JOB);
  const step = (job?.steps ?? []).find((s) => STEP.test(s.name));
  if (!step || !['success', 'failure'].includes(step.conclusion) || !step.started_at || !step.completed_at)
    return job?.conclusion === 'success'
      ? {
          nothing: `${NAME}: the ${JOB} job passed with no timed "Doctrine gates (the same list …" step, so nothing measured the gates; a renamed step renames it in main's tooling/ci/ci-time.mjs first`,
        }
      : { skip: `${NAME}: the ${JOB} job ended ${job?.conclusion ?? 'unrun'} before its gates ran; its own red holds this change` };
  const n = Math.round((Date.parse(step.completed_at) - Date.parse(step.started_at)) / 1000);
  return {
    n,
    line: `${NAME}: ${n} s of ceiling ${max} s (the ${JOB} step)`,
    over:
      n > max
        ? `${NAME}: ${n} s is over its ceiling of ${max} s (+${n - max}): ${NUMBERS[NAME].fix}; the ceiling never rises (project-state#4696)`
        : null,
  };
}

function main(argv) {
  const file = argv.includes('--ceilings') ? argv[argv.indexOf('--ceilings') + 1] : null;
  const c = JSON.parse(readFileSync(file, 'utf8')).numbers?.[NAME];
  if (!c) return void console.log(`${file} holds no ${NAME} ceiling yet: nothing to judge by`);
  const { GITHUB_REPOSITORY: repo, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = process.env;
  const gh = (path) => {
    countCall();
    return JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 1 << 26 }));
  };
  const v = verdict(runJobsSync(`repos/${repo}/actions/runs/${run}/attempts/${attempt}/jobs`, gh) ?? [], c.max);
  if (v.skip) return void console.log(v.skip);
  if (v.nothing || v.over) {
    console.log(`::error title=Ceilings::${v.nothing ?? v.over}`);
    process.exitCode = 1;
  }
  if (v.line) console.log(v.line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
