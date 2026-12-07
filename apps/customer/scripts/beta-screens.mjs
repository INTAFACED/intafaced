#!/usr/bin/env node
// The beta's rooms: every room of the route table an Order 1 or launch-named journey step showed. Each journey test records the customer-app paths its steps showed (`beta screens`,
// tooling/scripts/journey-screens.mjs); this reads one Real-app journeys report, keeps the steps of the `order: 1`
// journeys in docs/roadmap/journeys.json, maps each path to its room (navigation.ts findRoom) and writes the sorted rooms
// to src/app/beta-screens.json, less the rooms the proof count holds off the beta (tooling/ci/beta-proof-held.json), which the beta's build reads (vite.config.ts betaVoltDefine). A step that shows a room this
// list leaves out is named by the journeys verdict (`notOnBeta`); run this again on a newer report to take it in.
//   node apps/customer/scripts/beta-screens.mjs --run <id>       downloads that run's `real-app-journeys` report (gh)
//   node apps/customer/scripts/beta-screens.mjs --report <file>  reads a report already on disk
// Needs @intafaced/contracts and @intafaced/i18n built (the route table imports them).
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const OUT = join(ROOT, 'apps/customer/src/app/beta-screens.json');
const HELD = join(ROOT, 'tooling/ci/beta-proof-held.json');

/**
 * Journeys whose steps walk the full app's catalogue rather than a room a person needs: J-home-ia-02 checks that every
 * door lists every row of the full app and that search finds every area. Their screens would put back the whole menu,
 * so they are left out, and the verdict names their steps not proven on the beta.
 */
export const CATALOGUE_WALKS = { 'J-home-ia-02': 'walks every door and area of the full app (its #1 checks the full menu)' };

/**
 * The journeys outside Order 1 that the launch names: the launch is every Order 1 journey, a tester's top ten and the
 * charts workspace. Their screens are on the beta like Order 1's, so a step of theirs can be proven there.
 */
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

/**
 * Rooms the beta shows though no Order 1 or launch-named step shows them yet, each with its reason, so a list made
 * from a newer report keeps them.
 */
const SHOWN_WITHOUT_STEP = {
  '/account/investing':
    'the account overview: its issue asks for it on the beta with real values (issue 14390); no journey step shows it yet',
  '/academy/:slug':
    'the lesson a Learn card opens (issue 14391): Learn is on the beta, so its cards open here; no journey step shows it yet',
  '/learn':
    "Learn, the Academy's index: its issue asks for it on the beta with our real courses (issue 14391), and the desk walk looks for it under More (issue 14543); no journey step shows it yet",
};

/** Each `order: 1` (or launch-named) journey's step paths, from a Playwright JSON report: `{ path: [journey, ...] }`. */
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
          } catch {
            /* a bad annotation is no screen */
          }
          for (const path of paths) if (typeof path === 'string') (seen.get(path) ?? seen.set(path, new Set()).get(path)).add(id);
        }
    }
    for (const child of suite.suites ?? []) walk(child);
  };
  for (const suite of report.suites ?? []) walk(suite);
  return seen;
}

/**
 * The rooms (route table rows) those paths open, sorted; a path no row opens is dropped, and so is a room in `held`: the
 * rooms the proof count holds off the beta (tooling/ci/beta-proof-held.json, read by beta-hides.mjs). A beta menu that
 * offered one would walk testers into a room no step there can count. `kept` (SHOWN_WITHOUT_STEP's rooms) is added.
 */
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
