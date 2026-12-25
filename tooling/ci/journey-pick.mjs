#!/usr/bin/env node
// Which browser walks a pull request runs before it merges. Until the launch: none, main runs them all after it (phase.mjs).
// At the launch: those of the critical flows it touches (critical-flows.mjs), the ones it changes, and those of the steps its
// title says it makes work; every launch walk when it is very wide. Everything else runs on main after the merge
// (project-state#5091). At the launch, the repository variable PR_JOURNEYS=all brings every walk back on pull requests; until then
// their workflow doesn't start there at all (project-state decision PR #5549), so nothing may wait for it.
import { readdirSync, readFileSync } from 'node:fs';
import { CRITICAL, flowsOf } from './critical-flows.mjs';
import { building } from './phase.mjs';
import { isEntry } from '../scripts/is-entry.mjs';
import { launchFiles } from '../scripts/journey-shards.mjs';

export const JOURNEY_DIR = 'apps/customer/tests/real-app/';
// Every browser walk, whatever its name. JOURNEY_TEST below knows only the walks that carry the number of a journey.
export const WALK = /^apps\/customer\/tests\/real-app\/[^/]+\.pw\.mjs$/;
export const JOURNEY_TEST = /^apps\/customer\/tests\/real-app\/(J-[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d+)(?:-[a-z0-9-]+)?\.pw\.mjs$/;
const RECORDING = /^packages\/venue-hyperliquid\/recordings\/(J-[a-z-]+-\d+)-[a-z0-9-]+\.json$/;
const FILES_MAX = 3000; // GitHub lists no more of a pull request's files
export const journeyOf = (step) => String(step).split('#')[0];
// The journey a walk file belongs to; a walk of no journey stands for itself.
const standsFor = (name) => JOURNEY_TEST.exec(JOURNEY_DIR + String(name).split('/').pop())?.[1] ?? name;
export const everyWalk = () => process.env.PR_JOURNEYS === 'all';

// Documents, unit tests and tools: no walk runs them, except the scripts that start a walk's stack and the brand scan.
// Fixtures aren't here: a walk's stack fills some of its markets from a service's own.
export const NEVER_RUNS =
  /\.md$|\.(?:test|spec)\.[cm]?[jt]sx?$|\/(?:__tests__|stories|look-baselines)\/|^(?:(?:docs|garden|\.claude|\.githooks)\/|tooling\/(?:beta|ci(?!\/(?:journey-shard\.sh|postgres-skip-durability\.sh|test-env\.sh|brand-scan\.mjs)$)|lint|shots|t3|uiproof|vitest)\/)/;

// So many files of the product in one change break walks that no list foresees: four such changes held main red in the night of
// 22 December 2026 (project-state#5207, project-state decision PR #5485).
export const WIDE_FILES = 100;
const isWide = (files) => files.filter((f) => /^(?:apps|crates|packages|services)\//.test(f) && !NEVER_RUNS.test(f)).length >= WIDE_FILES;

const STEPS =
  /\b(J-[a-z0-9]+(?:-[a-z0-9]+)*-\d+)((?:(?:\s*(?:,|&|\/|\band\b)\s*|\s*)#\d{1,2}(?!\d)(?:\s*(?:[-–—]|\bto\b)\s*#?\d{1,2}(?!\d))?)+)/gi;
export function stepsIn(text) {
  const out = new Set();
  for (const [, id, numbers] of String(text ?? '').matchAll(STEPS))
    for (const [, a, b = a] of numbers.matchAll(/#(\d+)(?:\s*(?:[-–—]|\bto\b)\s*#?(\d+))?/gi))
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.add(`J-${id.toLowerCase().slice(2)}#${n}`);
  return [...out];
}

// The steps a title says it makes work, less the ones a `Left-or-replaced:` line of the body leaves. A pull request proves them
// only where it runs walks.
export function claimedSteps({ title, body }, { early = building } = {}) {
  if (early || String(title ?? '').startsWith('Revert "')) return [];
  const left = new Set([...String(body ?? '').matchAll(/^Left-or-replaced:(.*)$/gm)].flatMap((m) => stepsIn(m[1])));
  return stepsIn(title).filter((step) => !left.has(step));
}

// The walk files to run, of the ones `here`. A change whose files could not be listed whole touches every critical flow.
export function pickWalks({ files, title = '', body = '', here, every = everyWalk(), early = building }) {
  if (early) return [];
  const whole = files?.length > 0 && files.length < FILES_MAX;
  if (every && !(whole && files.every((f) => NEVER_RUNS.test(f)))) return here;
  const launch = new Set(isWide(files ?? []) ? launchFiles(here) : []);
  const journeys = new Set((whole ? flowsOf(files) : CRITICAL).flatMap((flow) => flow.journeys));
  for (const step of claimedSteps({ title, body }, { early })) journeys.add(journeyOf(step));
  for (const f of files ?? []) journeys.add((JOURNEY_TEST.exec(f) ?? RECORDING.exec(f))?.[1]);
  return here.filter((name) => launch.has(name) || journeys.has(standsFor(name)) || files?.includes(JOURNEY_DIR + name));
}

export const walksIn = (names) => names.filter((name) => name.endsWith('.pw.mjs')).sort();

export const journeysRun = (names) => new Set([...names].map(standsFor));

// `journey-pick.mjs <pull request as JSON> <changed files>`: the walk files to run, on one line.
if (isEntry(import.meta.url)) {
  const [pull, files] = process.argv.slice(2, 4).map((f) => readFileSync(f, 'utf8'));
  const { title, body } = JSON.parse(pull);
  console.log(pickWalks({ files: files.split('\n').filter(Boolean), title, body, here: walksIn(readdirSync(JOURNEY_DIR)) }).join(' '));
}
