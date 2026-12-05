import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROFILES, edgeUpstreamsOff, profileOff, stackProfile } from './local-stack-profile.mjs';

const desk = { LOCAL_STACK_PROFILE: 'launch-desk' };

test('with no profile every process starts', () => {
  assert.equal(stackProfile({}), null);
  assert.equal(stackProfile({ LOCAL_STACK_PROFILE: 'all' }), null);
  for (const name of ['matching', 'p2p', 'academy', 'admin', 'edge']) assert.equal(profileOff(name, {}), false);
});

test('launch-desk leaves off what the launch desk does not use and keeps what it does', () => {
  for (const name of PROFILES['launch-desk']) assert.equal(profileOff(name, desk), false, name);
  // Help works on the beta: a tester's request reaches the reports pass (#11218).
  assert.equal(profileOff('support', desk), false);
  // Profit and loss works on the beta: its lot book and missing-cost list are svc-tax's (#11940).
  assert.equal(profileOff('tax', desk), false);
  // Agents (/agents*) and contract-escrow P2P (/p2p, /uc/order) are live on the beta (#12371).
  assert.equal(profileOff('agents', desk), false);
  assert.equal(profileOff('p2p', desk), false);
  for (const name of [
    'matching',
    'token',
    'academy',
    'market',
    'blueprint',
    'quant',
    'execution',
    'mining-pool',
    'dex',
    'campaigns',
    'fix',
    'video-store',
    'invitation',
    'apex',
    'admin',
    'team-tls',
  ])
    assert.equal(profileOff(name, desk), true, name);
  // The stack's own plumbing is no profile's to turn off.
  for (const name of ['nats', 'chain', 'test-venue']) assert.equal(profileOff(name, desk), false, name);
});

test('launch-journeys is the launch desk, its founder console, quant and mining-pool, nothing else', () => {
  const journeys = { LOCAL_STACK_PROFILE: 'launch-journeys' };
  assert.deepEqual(
    [...PROFILES['launch-journeys']].sort(),
    [...PROFILES['launch-desk'], 'admin', 'team-tls', 'quant', 'mining-pool'].sort(),
  );
  for (const name of ['admin', 'team-tls', 'quant', 'mining-pool', 'edge', 'trade']) assert.equal(profileOff(name, journeys), false, name);
  // svc-fix is off, so a launch-desk shard needs no Java (project-state#4083 item 2).
  for (const name of ['fix', 'matching', 'academy', 'execution', 'dex']) assert.equal(profileOff(name, journeys), true, name);
});

test('an unknown profile refuses, naming the ones there are', () => {
  assert.throws(() => stackProfile({ LOCAL_STACK_PROFILE: 'launchdesk' }), /all or one of launch-desk, launch-journeys, not "launchdesk"/);
});

test("edge is told each off service's route, and only those", () => {
  const upstreams = { IDENTITY_URL: 'identity', ACADEMY_URL: 'academy', BANK_URL: 'bank', DEX_URL: 'dex' };
  assert.deepEqual(edgeUpstreamsOff(upstreams, desk), ['ACADEMY_URL', 'DEX_URL']);
  assert.deepEqual(edgeUpstreamsOff(upstreams, {}), []);
});
