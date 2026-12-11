#!/usr/bin/env node
// The phone desk cold ceiling (project-state#4696): the desk the pull request's stack serves, opened cold at phone size
// by main's bench (tooling/bench/desk-phone-bench.mjs as desk-bench.yml runs it: Lighthouse's mobile throttling, over
// HTTP/2, five opens), keeps its usable median (the chart's live price, project-state#4710) under main's ceiling.
// CI's Phone desk cold job runs it: node tooling/ci/phone-cold.mjs --app <the pull request's checkout> --ceilings <file>
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NUMBERS } from './ceilings.mjs';
import { autoRevertOf } from './exact-revert.mjs';

const NAME = 'phone desk cold frame';
const RUNS = 5;
const BENCH = ['desk-phone-bench.mjs', 'h2-front.mjs'];
const ms = (n) => Math.round(n).toLocaleString('en');

export function verdict(report, max) {
  const cold = report?.sizes?.phone?.cold;
  const s = cold?.usableMs;
  if (!s || s.of !== RUNS || s.n !== RUNS || !Number.isFinite(s.median))
    return {
      nothing: `${NAME}: ${s?.n ?? 0} of ${RUNS} phone cold opens showed the chart's live price (${(cold?.misses ?? []).join('; ') || 'no report'}), so the bench measured nothing; a change to what the desk shows (its perps-frame or venue-chart test ids) changes main's tooling/bench/desk-phone-bench.mjs first`,
    };
  const opens = (report.raw?.phone?.cold ?? []).map((o) => ms(o.usableMs)).join(', ');
  return {
    n: s.median,
    line: `${NAME}: ${ms(s.median)} ms usable of ceiling ${ms(max)} ms (opens: ${opens} ms)`,
    over:
      s.median > max
        ? `${NAME}: ${ms(s.median)} ms is over its ceiling of ${ms(max)} ms (+${ms(s.median - max)}): ${NUMBERS[NAME].fix}; the ceiling never rises (project-state#4696)`
        : null,
  };
}

function main(argv) {
  const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const [app, file] = ['--app', '--ceilings'].map(arg);
  const c = JSON.parse(readFileSync(file, 'utf8')).numbers?.[NAME];
  if (!c) return void console.log(`${file} holds no ${NAME} ceiling yet: nothing to judge by`);
  // Main's bench, run beside the pull request's stack scripts, so it reads that stack's addresses and state.
  for (const f of BENCH) copyFileSync(fileURLToPath(new URL(`../bench/${f}`, import.meta.url)), join(app, 'tooling/bench', f));
  const json = join(mkdtempSync(join(tmpdir(), 'phone-cold-')), 'report.json');
  try {
    execFileSync(
      'node',
      [join(app, 'tooling/bench/desk-phone-bench.mjs'), '--label', NAME, '--sizes', 'phone', '--runs', String(RUNS), '--json', json],
      {
        cwd: app,
        stdio: ['ignore', 'inherit', 'inherit'],
      },
    );
  } catch (e) {
    console.log(`::error title=Ceilings::${NAME}: main's bench failed (exit ${e.status}), so it measured nothing`);
    process.exitCode = 1;
    return;
  }
  const v = verdict(JSON.parse(readFileSync(json, 'utf8')), c.max);
  if (v.nothing) {
    console.log(`::error title=Ceilings::${v.nothing}`);
    process.exitCode = 1;
    return;
  }
  console.log(v.line);
  if (!v.over) return;
  const git = (a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const restored = autoRevertOf(process.env, git(['rev-parse', 'HEAD']).trim(), git);
  if (restored)
    return void console.log(
      `main-bisect's automatic revert of ${restored.slice(0, 10)}: it restores ${restored.slice(0, 10)}^, so no reading holds it`,
    );
  console.log(`::error title=Ceilings::${v.over}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
