#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASELINE_PATH, betaHidden, provenAt, readReport } from './journey-verdict.mjs';

const REAL_APP = 'apps/customer/tests/real-app/';
const SHA = /^[0-9a-f]{40}$/;
const FILE = /^[A-Za-z0-9._-]+\.pw\.mjs$/;
export const MAX_AGE_HOURS = 30;
export const WAY_IN = new Set(['/', '/login', '/home', '/verification', '/uc/safe']);
export const HIDING_RULE = [
  'apps/customer/src/app/beta-screens.json',
  'apps/customer/src/app/beta-volt.ts',
  'apps/customer/src/app/feature-registry.ts',
  'apps/customer/src/app/navigation.ts',
  'apps/customer/src/app/path-match.ts',
  'apps/customer/src/app/rooms/',
  'tooling/ci/beta-hides.mjs',
  'tooling/ci/beta-proof-held.json',
];
export const changesHiding = (paths) =>
  [...(paths ?? [])].some((p) => HIDING_RULE.some((r) => p === r || (r.endsWith('/') && p.startsWith(r))));

const baseName = (f) =>
  String(f ?? '')
    .split('/')
    .pop();

export function nightFiles(report, { hidden, unbuilt = new Set(), proven = new Set(), run }) {
  const { states, files, screens, tests, testFiles, runTests } = readReport(report);
  const hides = new Set(hidden([...new Set(Object.values(screens).flatMap((s) => [...s]))].sort()));
  const waits = (step) => {
    const shown = [...(screens[step] ?? [])];
    return (
      !proven.has(step) &&
      shown.some((p) => hides.has(p)) &&
      shown.every((p) => hides.has(p) || WAY_IN.has(p)) &&
      (states[step] === 'passed' || (unbuilt.has(step) && states[step] !== 'flaky'))
    );
  };
  const day = new Set(Object.entries(testFiles).flatMap(([k, f]) => (tests[k] === 'passed' ? [] : [f])));
  for (const [f, byTitle] of Object.entries(runTests)) if (Object.values(byTitle).some((s) => s !== 'passed')) day.add(f);
  for (const [step, f] of Object.entries(files)) if (!waits(step)) day.add(f);
  const out = {};
  for (const f of [...new Set(Object.values(files))].sort()) if (!day.has(f)) out[f] = report.night?.files?.[f] ?? run;
  return out;
}

export function leaveForNight(files, { changedSince, now }) {
  const out = {};
  for (const [f, ran] of Object.entries(files ?? {})) {
    if (!FILE.test(f) || !SHA.test(String(ran?.sha)) || !/^\d+$/.test(String(ran?.id))) continue;
    const age = now - Date.parse(ran.at);
    if (!(age >= 0 && age < MAX_AGE_HOURS * 3_600_000)) continue;
    const changed = changedSince(ran.sha);
    if (changed && !changesHiding(changed) && !changed.includes(`${REAL_APP}${f}`)) out[f] = ran;
  }
  return out;
}

export function carryNight(report, from, files) {
  const here = new Set((report.suites ?? []).map((s) => baseName(s.file)));
  const rows = (from.suites ?? []).filter((s) => Object.hasOwn(files, baseName(s.file)) && !here.has(baseName(s.file)));
  const got = new Set(rows.map((s) => baseName(s.file)));
  const lost = Object.keys(files).filter((f) => !got.has(f) && !here.has(f));
  if (lost.length) throw new Error(`the run they come from holds no result for ${lost.join(', ')}`);
  return {
    ...report,
    suites: [...(report.suites ?? []), ...rows],
    night: { files: Object.fromEntries(Object.entries(files).filter(([f]) => got.has(f))) },
  };
}

export function nightSteps(report) {
  const carried = report?.night?.files ?? {};
  const { files } = Object.keys(carried).length ? readReport(report) : { files: {} };
  return new Map(Object.entries(files).flatMap(([step, f]) => (Object.hasOwn(carried, f) ? [[step, carried[f]]] : [])));
}

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));

function main([cmd, ...args]) {
  const opt = (n) => args[args.indexOf(n) + 1];
  if (cmd === 'list') {
    const unbuilt = new Set(json(BASELINE_PATH).steps.flatMap((e) => (e.state === 'unbuilt' ? [e.step] : [])));
    const proven = provenAt('.');
    if (proven.problem) throw new Error(proven.problem);
    const run = { id: Number(opt('--run')), sha: opt('--sha'), at: opt('--at') };
    const files = nightFiles(json(opt('--report')), { hidden: betaHidden, unbuilt, proven: proven.steps, run });
    writeFileSync(opt('--out'), `${JSON.stringify({ files })}\n`);
    return console.log(`${Object.keys(files).length} test file(s) show only screens the beta hides, so they can wait for the night run`);
  }
  if (cmd === 'plan') {
    const seen = new Map();
    const changedSince = (sha) => {
      if (!seen.has(sha))
        try {
          seen.set(
            sha,
            execFileSync('git', ['diff', '--name-only', sha, 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 }).split('\n'),
          );
        } catch {
          seen.set(sha, null);
        }
      return seen.get(sha);
    };
    return console.log(JSON.stringify(leaveForNight(json(join(opt('--last'), 'night.json')).files, { changedSince, now: Date.now() })));
  }
  if (cmd === 'carry') {
    const files = JSON.parse(process.env.NIGHT);
    writeFileSync(opt('--report'), JSON.stringify(carryNight(json(opt('--report')), json(opt('--from')), files)));
    const runs = [...new Set(Object.values(files).map((r) => r.id))];
    return console.log(
      `**Left for the night run:** ${Object.keys(files).length} test file(s) that show only screens the beta hides. Their last results, from run ${runs.join(', ')}, are carried over below.`,
    );
  }
  throw new Error('usage: night-tests.mjs list | plan | carry');
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) main(process.argv.slice(2));
