import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';
import { PROFILES, edgeUpstreamsOff, profileOff, stackProfile } from './local-stack-profile.mjs';

const desk = { LOCAL_STACK_PROFILE: 'launch-desk' };

test('with no profile every process starts', () => {
  assert.equal(stackProfile({}), null);
  assert.equal(stackProfile({ LOCAL_STACK_PROFILE: 'all' }), null);
  for (const name of ['matching', 'p2p', 'academy', 'admin', 'edge']) assert.equal(profileOff(name, {}), false);
});

test('launch-desk leaves off what the launch desk does not use and keeps what it does', () => {
  for (const name of PROFILES['launch-desk']) assert.equal(profileOff(name, desk), false, name);
  assert.equal(profileOff('support', desk), false);
  assert.equal(profileOff('tax', desk), false);
  assert.equal(profileOff('quant', desk), false);
  assert.equal(profileOff('agents', desk), false);
  assert.equal(profileOff('p2p', desk), false);
  assert.equal(profileOff('invitation', desk), false);
  assert.equal(profileOff('academy', desk), false);
  for (const name of [
    'matching',
    'token',
    'market',
    'blueprint',
    'execution',
    'mining-pool',
    'dex',
    'campaigns',
    'video-store',
    'apex',
    'admin',
    'team-tls',
  ])
    assert.equal(profileOff(name, desk), true, name);
  for (const name of ['nats', 'chain', 'test-venue']) assert.equal(profileOff(name, desk), false, name);
});

test('an unknown profile refuses, naming the ones there are', () => {
  assert.throws(() => stackProfile({ LOCAL_STACK_PROFILE: 'launchdesk' }), /all or one of launch-desk, phone-desk, not "launchdesk"/);
});

// Catches: phone-desk profile accidentally dropping a service required by desk-phone-bench or keeping heavy unused services (pay, bank, protocol, invitation) enabled.
test('phone-desk keeps only the six services desk-phone-bench opens and turns off unused services', () => {
  const phone = { LOCAL_STACK_PROFILE: 'phone-desk' };
  for (const name of ['ledger', 'identity', 'trade', 'ws', 'edge', 'customer', 'nats', 'test-venue'])
    assert.equal(profileOff(name, phone), false, name);
  for (const name of ['pay', 'bank', 'ops', 'notify', 'protocol', 'indexer', 'p2p', 'academy', 'support', 'invitation', 'admin'])
    assert.equal(profileOff(name, phone), true, name);
});

test("edge is told each off service's route, and only those", () => {
  const upstreams = { IDENTITY_URL: 'identity', MARKET_URL: 'market', BANK_URL: 'bank', DEX_URL: 'dex' };
  assert.deepEqual(edgeUpstreamsOff(upstreams, desk), ['MARKET_URL', 'DEX_URL']);
  assert.deepEqual(edgeUpstreamsOff(upstreams, {}), []);
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const JOURNEY_FILES = path.join(ROOT, 'apps/customer/tests/real-app');
const NOT_ON_BETA = {
  'J-more-catalogue-05': { blockedRoom: '/mining' },
  'J-home-ia-11': { wholeTesterBuild: true },
};

const onDesk = (name) => profileOff(name, desk);
const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
function processFor(apiPath) {
  const route = UPSTREAMS.filter((u) => apiPath === u.prefix || apiPath.startsWith(`${u.prefix}/`)).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  )[0];
  return route ? route.envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-') : null;
}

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

test('a launch-desk journey the profile cannot run is one the beta does not show', async () => {
  const { journeys } = launchDeskFiles();
  const { blockedFeatureFor } = await tsImport('../../apps/customer/src/app/feature-registry.ts', import.meta.url);
  for (const [id, why] of Object.entries(NOT_ON_BETA)) {
    assert.ok(journeys.includes(id), `${id} is no Order 1 journey: take it off NOT_ON_BETA`);
    if (why.blockedRoom) assert.equal(blockedFeatureFor(why.blockedRoom)?.status, 'blocked', `${why.blockedRoom} is shown on the beta`);
    if (why.wholeTesterBuild) {
      assert.equal(profileOff('admin', desk), true, 'the beta runs the founder console');
    }
  }
});

test('the journey check fails on the faults it guards', () => {
  const quantOff = (name) => name === 'quant' || profileOff(name, desk);
  assert.deepEqual(launchDeskNeedsOff(quantOff)['J-wallet-13'], ['J-wallet-13.pw.mjs: quant (/api/quant/trpc/studio.save)']);
  const planted = launchDeskNeedsOff(onDesk, (f) =>
    f === 'J-cex-spot-01.pw.mjs' ? "await api(who).get('/api/market/trpc/listings.list'); restartService('dex');" : '',
  );
  assert.deepEqual(planted, {
    'J-cex-spot-01': ['J-cex-spot-01.pw.mjs: market (/api/market/trpc/listings.list)', 'J-cex-spot-01.pw.mjs: dex (restart)'],
  });
});
