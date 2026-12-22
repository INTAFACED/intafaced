// tooling-tests: alone. It takes the checkout's index.lock, and finds a free port that a child then binds, which a file
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
function homeEnv(home, extra = {}) {
  const { LOCAL_STACK_STATE: _state, ...env } = process.env;
  return { ...env, ...extra, HOME: home };
}
const script = resolve(here, 'local-test-stack.mjs');

function fundWith(home, args = ['someone@example.invalid', 'USDT', '1000']) {
  return spawnSync(process.execPath, [script, 'fund', ...args], { env: homeEnv(home), encoding: 'utf8' });
}

const home = mkdtempSync(join(tmpdir(), 'local-test-stack-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
try {
  let r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: marker .* not found/);

  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'secrets.json'), JSON.stringify({ pgService: 'x' }));
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports: { postgres: 15460 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /not a local test stack marker/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { postgres: 5432 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /database is not 127\.0\.0\.1 on the local test stack port/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { postgres: 15460 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /local stack Postgres is not running/);

  for (const bad of ['1e3', '12.5.1', '-5', '0x10']) {
    r = fundWith(home, ['someone@example.invalid', 'USDT', bad]);
    assert.equal(r.status, 2, `${bad}: ${r.stderr}`);
  }

  mkdirSync(join(state, 'run'), { recursive: true });
  writeFileSync(join(state, 'run', 'processes.json'), JSON.stringify({ ledger: { pid: 1, custodyLayer: 'off' } }));
  r = fundWith(home);
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /local_test\.custody_layer_off: local:fund USDT to someone@example\.invalid refused/);
  assert.match(r.stderr, /Nothing was posted/);
  r = fundWith(home, ['house', 'BTC', '1']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /local stack Postgres is not running/);
  r = spawnSync(process.execPath, [script, 'custody'], { env: homeEnv(home), encoding: 'utf8' });
  assert.equal(r.stdout, 'off\n', r.stderr);
  for (const ledger of [{ pid: 1, custodyLayer: 'on' }, { pid: 1 }]) {
    writeFileSync(join(state, 'run', 'processes.json'), JSON.stringify({ ledger }));
    r = fundWith(home);
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /local stack Postgres is not running/);
    r = spawnSync(process.execPath, [script, 'custody'], { env: homeEnv(home), encoding: 'utf8' });
    assert.equal(r.stdout, 'on\n', r.stderr);
  }
  console.log('local-test-stack: with custody off, local:fund to a person refuses typed before anything is posted');
} finally {
  rmSync(home, { recursive: true, force: true });
}

const serviceDir = join(here, 'local-stack-services');
const source = [
  script,
  join(here, 'local-test-mining-rig.mjs'),
  ...readdirSync(serviceDir)
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => join(serviceDir, f)),
]
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
for (const name of ['INTAFACED_SANCTIONS_REGIONS', 'INTAFACED_SANCTIONS_LIST_SOURCE']) {
  const literal = new RegExp(`${name}\\s*[:=]\\s*['"\`]`);
  assert.equal(literal.test(source), false, `${name} is given a literal value in the script`);
  for (const line of source.split('\n').filter((l) => new RegExp(`${name}\\s*:`).test(l))) {
    assert.match(line, /process\.env\.|file\.(regions|source)/, `unexpected source for ${name}: ${line.trim()}`);
  }
}
assert.equal(/screening\.local\.json/.test(source), true);
assert.equal(/\bZZ\b/.test(source), false, 'the repo script must not carry the ZZ fixture');

assert.match(source, /founderIdentityEnv\(/);
assert.equal(source.includes('.env.founder-secrets.local'), false);
assert.equal(source.includes('.env.founder.local'), false);
assert.equal(source.includes('local_nitro'), false);
assert.equal(source.includes('local_phantom'), false);

console.log('local-test-stack: 6 refusal checks passed');

{
  const { slotPorts } = await import('./local-test-facts.mjs');
  const held = [0, 1, 2, 3].flatMap((slot) => {
    const { stack, hooks, chain } = slotPorts(slot);
    const workers = Array.from({ length: 20 }, (_, i) => stack.edge + 400 + i);
    return [...Object.values(stack), ...Object.values(hooks), ...Object.values(chain), ...workers];
  });
  assert.ok(held.length > 4 * 40, 'the port tables were read');
  const clash = held.filter((port, i) => held.indexOf(port) !== i);
  assert.deepEqual(clash, [], `ports held twice: ${clash.join(', ')}`);
  assert.equal(slotPorts(0).stack.customer, 3210, 'slot 0 keeps the ports the stack always had');
  console.log('local-test-stack: every port of every slot, the test chain and second workers included, is held once');
}

{
  const { LOCAL_TEST_SECRET_SLOTS, PLAN_SECRETS, localTestServiceEnvs, mintLocalTestSecret } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const publicSeed = loadProfile().values.TRADE_AGENT_KEY_SEED.value;
  assert.ok(LOCAL_TEST_SECRET_SLOTS.includes('tradeAgentKeySeed'), 'tradeAgentKeySeed is a minted per-host secret slot');
  assert.match(mintLocalTestSecret('tradeAgentKeySeed'), /^[0-9a-f]{64}$/, 'minted agent key seed is 32 random bytes as hex');
  const priorVenue = process.env.LOCAL_STACK_USER_VENUE;
  try {
    for (const venue of [undefined, 'on', 'hl-testnet']) {
      if (venue === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
      else process.env.LOCAL_STACK_USER_VENUE = venue;
      const minted = { ...PLAN_SECRETS, tradeAgentKeySeed: mintLocalTestSecret('tradeAgentKeySeed') };
      const trade = localTestServiceEnvs(minted).find((d) => d.name === 'trade').env;
      assert.equal(trade.TRADE_AGENT_KEY_SEED, minted.tradeAgentKeySeed, `trade gets the minted seed (venue=${venue ?? 'off'})`);
      assert.notEqual(trade.TRADE_AGENT_KEY_SEED, publicSeed, `trade never gets the public TEST seed (venue=${venue ?? 'off'})`);
    }
  } finally {
    if (priorVenue === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = priorVenue;
  }
  console.log('local-test-stack: trade gets a minted per-host TRADE_AGENT_KEY_SEED, never the public TEST phrase');
}

{
  const { proxyHeaders } = await import('./local-test-stack.mjs');
  const sent = proxyHeaders({
    headers: {
      authorization: 'Bearer ifc_agent_TEST',
      'x-intafaced-request-timestamp': '1765400000',
      'x-intafaced-request-nonce': 'nonce-TEST-1',
      'x-intafaced-request-signature': 'ab'.repeat(32),
      'x-intafaced-principal': 'forged',
      'x-intafaced-user-id': 'forged',
      'x-service-token': 'forged',
      connection: 'keep-alive',
    },
    socket: { remoteAddress: '127.0.0.1' },
  });
  assert.equal(sent['x-intafaced-request-timestamp'], '1765400000');
  assert.equal(sent['x-intafaced-request-nonce'], 'nonce-TEST-1');
  assert.equal(sent['x-intafaced-request-signature'], 'ab'.repeat(32));
  assert.equal(sent.authorization, 'Bearer ifc_agent_TEST');
  for (const dropped of ['x-intafaced-principal', 'x-intafaced-user-id', 'x-service-token', 'connection']) {
    assert.equal(sent[dropped], undefined, dropped);
  }
}

{
  const { liveTestNetworkRefusal, serveTestVenue, userVenueKind } = await import('./local-test-venue.mjs');
  assert.equal(userVenueKind(undefined), null, 'unset starts no venue');
  for (const raw of [undefined, '', 'off', 'yes', '1', 'true', ' on-ish ']) {
    const env = raw === undefined ? {} : { LOCAL_STACK_LIVE_TEST_NETWORK: raw };
    assert.match(liveTestNetworkRefusal('hl-testnet', env) ?? '', /LOCAL_STACK_LIVE_TEST_NETWORK=on/, `refused: ${JSON.stringify(raw)}`);
  }
  assert.equal(liveTestNetworkRefusal('hl-testnet', { LOCAL_STACK_LIVE_TEST_NETWORK: 'on' }), null);
  assert.equal(liveTestNetworkRefusal('hl-testnet', { LOCAL_STACK_LIVE_TEST_NETWORK: ' on ' }), null);
  for (const kind of [null, 'sim', 'hl-recorded']) assert.equal(liveTestNetworkRefusal(kind, {}), null, `kind ${kind}`);
  let started = null;
  await assert.rejects(
    (async () => {
      started = await serveTestVenue({ host: '127.0.0.1', port: 0, appEnv: 'dev', kind: 'hl-testnet', env: {} });
    })(),
    /LOCAL_STACK_LIVE_TEST_NETWORK=on/,
  );
  if (started?.server) await new Promise((r) => started.server.close(r));
  console.log('local-test-stack: the live test network needs LOCAL_STACK_LIVE_TEST_NETWORK=on beside hl-testnet');
}
