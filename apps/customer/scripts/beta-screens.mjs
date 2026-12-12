#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = join(ROOT, 'apps/customer/src/app/beta-screens.json');
const HELD = join(ROOT, 'tooling/ci/beta-proof-held.json');

export const CATALOGUE_WALKS = { 'J-home-ia-02': 'walks every door and area of the full app (its #1 checks the full menu)' };

export const LAUNCH_NAMED = [
  'J-derivatives-32',
  'J-derivatives-33',
  'J-portfolio-18',
  'J-portfolio-19',
  'J-derivatives-35',
  'J-derivatives-34',
  'J-charts-desk-21',
  'J-wallet-26',
  'J-charts-desk-20',
  'J-charts-desk-07',
  'J-charts-desk-12',
  'J-wallet-27',
];

const SHOWN_WITHOUT_STEP = {
  '/account/investing':
    'the account overview’s address, which opens Money at the trading account (issues 14390, 15059); no journey step shows it yet',
  '/academy/:slug':
    'the lesson a Learn card opens (issue 14391): Learn is on the beta, so its cards open here; no journey step shows it yet',
  '/learn':
    "Learn, the Academy's index: its issue asks for it on the beta with our real courses (issue 14391), and the desk walk looks for it under More (issue 14543); no journey step shows it yet",
  '/money/move': "the Move money sheet's own address (issue 15312), one of the beta's app screens; no journey step opens it by address yet",
};

export function orderOneScreens(report, journeys) {
  const launch = new Set(LAUNCH_NAMED);
  const order1 = new Set(journeys.filter((j) => (j.order === 1 || launch.has(j.id)) && !(j.id in CATALOGUE_WALKS)).map((j) => j.id));
  const seen = new Map();
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      const id = /^(J-[a-z0-9-]+-\d+)\b/.exec(spec.title)?.[1];
      if (!id || !order1.has(id)) continue;
      for (const test of spec.tests ?? [])
        for (const a of [...(test.annotations ?? []), ...(test.results ?? []).flatMap((r) => r.annotations ?? [])]) {
          if (a?.type !== 'beta screens') continue;
          let paths = [];
          try {
            paths = JSON.parse(a.description);
          } catch {}
          for (const path of paths) if (typeof path === 'string') (seen.get(path) ?? seen.set(path, new Set()).get(path)).add(id);
        }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return seen;
}

export function roomsOf(screens, findRoom, held = [], kept = []) {
  const off = new Set(held);
  const out = new Set(kept.filter((path) => !off.has(path) && findRoom(path)?.path === path));
  for (const path of screens.keys()) {
    const room = findRoom(path);
    if (room && !off.has(room.path)) out.add(room.path);
  }
  return [...out].sort();
}

async function main(argv) {
  const arg = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  let file = arg('--report');
  const run = arg('--run');
  if (!file && run) {
    const dir = mkdtempSync(join(tmpdir(), 'beta-screens-'));
    execFileSync('gh', ['run', 'download', run, '--repo', 'INTAFACED/intafaced', '-n', 'real-app-journeys', '-D', dir], {
      stdio: 'inherit',
    });
    file = join(dir, 'report.json');
  }
  if (!file) throw new Error('give --run <id> or --report <file>');
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const journeys = JSON.parse(readFileSync(join(ROOT, 'docs/roadmap/journeys.json'), 'utf8'));
  const { findRoom } = await tsImport('../src/app/navigation.ts', import.meta.url);
  const screens = orderOneScreens(report, journeys);
  const rooms = roomsOf(screens, findRoom, JSON.parse(readFileSync(HELD, 'utf8')).rooms, Object.keys(SHOWN_WITHOUT_STEP));
  if (!rooms.length) throw new Error('no Order 1 screen in this report: is it a full journeys run?');
  writeFileSync(
    OUT,
    `${JSON.stringify({ run: run ?? null, leftOut: CATALOGUE_WALKS, shownWithoutStep: SHOWN_WITHOUT_STEP, rooms }, null, 2)}\n`,
  );
  console.log(`wrote ${rooms.length} rooms to ${OUT}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
