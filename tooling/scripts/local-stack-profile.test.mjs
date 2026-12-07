import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { profileOff } from './local-stack-profile.mjs';

const desk = { LOCAL_STACK_PROFILE: 'launch-desk' };

// #13674: a launch-desk (Order 1) journey shown on the beta must pass on the beta's own stack, so every process its files
// call through edge (`/api/<module>`) or restart is on the profile. A journey that needs one left off is named here with
// why the beta does not show it, and that reason is checked.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const JOURNEY_FILES = path.join(ROOT, 'apps/customer/tests/real-app');
const NOT_ON_BETA = {
  // The mining rooms are blocked on the beta: "the beta does not run the mining pool service" (feature-registry.ts).
  'J-more-catalogue-05': { blockedRoom: '/mining' },
  // Starts from a compose up with the tester profile: every process of the whole tester build, the founder console and
  // the join host. The beta is not that build and runs neither the founder console (admin) nor the join host.
  'J-home-ia-11': { wholeTesterBuild: true },
};

const onDesk = (name) => profileOff(name, desk);
const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
/** The stack process behind an edge path: the longest prefix's upstream, named as the stack names it (MINING_POOL_URL: mining-pool). */
function processFor(apiPath) {
  const route = UPSTREAMS.filter((u) => apiPath === u.prefix || apiPath.startsWith(`${u.prefix}/`)).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  )[0];
  return route ? route.envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-') : null;
}

/** The processes a journey file's text calls through edge or restarts that the profile leaves off, each with its evidence. */
function offNeeds(text, isOff) {
  const needs = [];
  for (const m of text.matchAll(/['"`](\/api\/[A-Za-z0-9/_.-]+)/g)) {
    const name = processFor(m[1]);
    if (name && isOff(name)) needs.push(`${name} (${m[1]})`);
  }
  for (const m of text.matchAll(/restartService\(\s*'([^']+)'|'restart',\s*'([^']+)'/g)) {
    const name = m[1] ?? m[2];
    if (isOff(name)) needs.push(`${name} (restart)`);
  }
  return [...new Set(needs)];
}

function launchDeskFiles() {
  const roadmap = JSON.parse(readFileSync(path.join(ROOT, 'docs/roadmap/journeys.json'), 'utf8'));
  const journeys = (Array.isArray(roadmap) ? roadmap : roadmap.journeys).filter((j) => j.order === 1).map((j) => j.id);
  const files = readdirSync(JOURNEY_FILES).filter((f) => f.endsWith('.pw.mjs') && !f.endsWith('-custodial.pw.mjs'));
  return { journeys, byJourney: journeys.map((id) => [id, files.filter((f) => f === `${id}.pw.mjs` || f.startsWith(`${id}-`))]) };
}

function launchDeskNeedsOff(isOff, read = (f) => readFileSync(path.join(JOURNEY_FILES, f), 'utf8')) {
  const out = {};
  for (const [id, files] of launchDeskFiles().byJourney) {
    if (NOT_ON_BETA[id]) continue;
    const needs = files.flatMap((f) => offNeeds(read(f), isOff).map((n) => `${f}: ${n}`));
    if (needs.length) out[id] = needs;
  }
  return out;
}

test('every launch-desk journey shown on the beta calls and restarts only processes the profile runs (#13674)', () => {
  assert.deepEqual(launchDeskNeedsOff(onDesk), {});
});
