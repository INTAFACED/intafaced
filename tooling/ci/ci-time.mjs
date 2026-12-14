#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { reportBudget, runGh } from './api-budget.mjs';
import { NUMBERS } from './ceilings.mjs';
import { runJobsSync } from './run-jobs.mjs';

const NAME = 'CI time';
const JOB = 'Doctrine gates';
const STEP = /^Doctrine gates \(the same list/;
const TOOLING_SHARD = /^Tooling tests \(\d+\/\d+\)$/;

const seconds = (s) => Math.round((Date.parse(s.completed_at) - Date.parse(s.started_at)) / 1000);

export function verdict(jobs, max) {
  const parts = [
    [jobs.find((j) => j.name === JOB) ?? { name: JOB }, STEP],
    ...jobs.filter((j) => TOOLING_SHARD.test(j.name)).map((j) => [j, TOOLING_SHARD]),
  ];
  const timed = [];
  for (const [job, re] of parts) {
    const step = (job.steps ?? []).find((s) => re.test(s.name));
    if (step?.conclusion === 'skipped' && job.conclusion === 'success')
      return { skip: `${NAME}: the ${job.name} job reused a pull request's run of this tree, so it timed nothing here` };
    if (!step || !['success', 'failure'].includes(step.conclusion) || !step.started_at || !step.completed_at)
      return job.conclusion === 'success'
        ? {
            nothing: `${NAME}: the ${job.name} job passed with no timed "${job === parts[0][0] ? 'Doctrine gates (the same list …' : job.name}" step, so nothing measured the gates; a renamed step renames it in main's tooling/ci/ci-time.mjs first`,
          }
        : { skip: `${NAME}: the ${job.name} job ended ${job.conclusion ?? 'unrun'} before its gates ran; its own red holds this change` };
    timed.push([job.name, seconds(step)]);
  }
  const n = timed.reduce((sum, [, s]) => sum + s, 0);
  return {
    n,
    line: `${NAME}: ${n} s of ceiling ${max} s (${timed.map(([name, s]) => `${name} ${s} s`).join(' + ')})`,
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
  const gh = (path) => JSON.parse(runGh(['api', path]));
  const v = verdict(runJobsSync(`repos/${repo}/actions/runs/${run}/attempts/${attempt}/jobs`, gh) ?? [], c.max);
  if (v.skip) return void console.log(v.skip);
  if (v.nothing || v.over) {
    console.log(`::error title=Ceilings::${v.nothing ?? v.over}`);
    process.exitCode = 1;
  }
  if (v.line) console.log(v.line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    if (!reportBudget(e)) throw e;
    process.exitCode = 1;
  }
}
