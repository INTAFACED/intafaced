// tooling-tests: alone. It takes the checkout's index.lock, and finds a free port that a child then binds, which a file
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
function homeEnv(home, extra = {}) {
  const { LOCAL_STACK_STATE: _state, ...env } = process.env;
  return { ...env, ...extra, HOME: home };
}
const script = resolve(here, 'local-test-stack.mjs');

function recordWith(home, args = ['venue', 'test-venue', 'USDT', '5', '--ref', 'test-1']) {
  return spawnSync(process.execPath, [script, 'seed-own-record', ...args], { env: homeEnv(home), encoding: 'utf8' });
}

const home = mkdtempSync(join(tmpdir(), 'local-test-stack-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
try {
  let r = recordWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: marker .* not found/);

  mkdirSync(join(state, 'run'), { recursive: true });
  writeFileSync(join(state, 'run', 'processes.json'), '{}');
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports: { postgres: 15460 } }));
  r = recordWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /not a local test stack marker/);

  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { postgres: 15460 } }));
  r = recordWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /local stack ledger is not running/);

  for (const bad of ['1e3', '12.5.1', '-5', '0x10']) {
    r = recordWith(home, ['venue', 'test-venue', 'USDT', bad, '--ref', 'test-1']);
    assert.equal(r.status, 2, `${bad}: ${r.stderr}`);
  }
  console.log('local-test-stack: a TEST record is refused before anything is posted, unless this is a running TEST stack');
} finally {
  rmSync(home, { recursive: true, force: true });
}

const serviceDir = join(here, 'local-stack-services');
const source = [
  script,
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
  const { SLOTS, slotPorts } = await import('./local-test-facts.mjs');
  assert.deepEqual(SLOTS, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
  const held = SLOTS.flatMap((slot) => {
    const { stack, hooks, chain } = slotPorts(slot);
    const workers = Array.from({ length: 20 }, (_, i) => stack.edge + 400 + i);
    return [...Object.values(stack), ...Object.values(hooks), ...Object.values(chain), ...workers];
  });
  assert.ok(held.length > SLOTS.length * 40, 'the port tables were read');
  const clash = held.filter((port, i) => held.indexOf(port) !== i);
  assert.deepEqual(clash, [], `ports held twice: ${clash.join(', ')}`);
  const outOfRange = held.filter((port) => !Number.isInteger(port) || port <= 0 || port >= 32768);
  assert.deepEqual(outOfRange, [], `ports outside 1..32767 (Linux ephemeral range starts at 32768): ${outOfRange.join(', ')}`);
  assert.equal(slotPorts(0).stack.customer, 3210, 'slot 0 keeps the ports the stack always had');
  assert.equal(slotPorts(3).stack.customer, 6210, 'slot 3 keeps the beta customer port');
  assert.equal(slotPorts(4).stack.edge, 22000, 'slot 4 starts the compact 500-port blocks');
  assert.equal(slotPorts(15).stack.edge, 27500, 'slot 15 sits at 27500..27919');
  for (const bad of [-1, 16, 1.5, '0', null]) assert.throws(() => slotPorts(bad), /0 to 15/, `bad slot ${bad}`);
  console.log('local-test-stack: every port of every slot, the test chain and second workers included, is held once');
}

{
  const { LOCAL_TEST_SECRET_SLOTS, PLAN_SECRETS, localTestServiceEnvs, mintLocalTestSecret } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const publicSeed = loadProfile().values.TRADE_AGENT_KEY_SEED.value;
  assert.ok(LOCAL_TEST_SECRET_SLOTS.includes('tradeAgentKeySeed'), 'tradeAgentKeySeed is a minted per-host secret slot');
  assert.match(mintLocalTestSecret('tradeAgentKeySeed'), /^[0-9a-f]{64}$/, 'minted agent key seed is 32 random bytes as hex');
  const priorVenue = process.env.LOCAL_STACK_USER_VENUE;
  const priorHistoryBook = process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL;
  try {
    delete process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL;
    for (const venue of [undefined, 'on', 'hl-testnet', 'practice']) {
      if (venue === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
      else process.env.LOCAL_STACK_USER_VENUE = venue;
      const minted = { ...PLAN_SECRETS, tradeAgentKeySeed: mintLocalTestSecret('tradeAgentKeySeed') };
      const trade = localTestServiceEnvs(minted).find((d) => d.name === 'trade').env;
      assert.equal(trade.TRADE_AGENT_KEY_SEED, minted.tradeAgentKeySeed, `trade gets the minted seed (venue=${venue ?? 'off'})`);
      assert.notEqual(trade.TRADE_AGENT_KEY_SEED, publicSeed, `trade never gets the public TEST seed (venue=${venue ?? 'off'})`);
      if (venue)
        assert.equal(trade.TRADE_BUILDER_FEE_POSTER, venue === 'practice' ? 'off' : 'on', `no practice fee is posted as ours: ${venue}`);
      if (venue === 'hl-testnet' || venue === 'practice') {
        assert.equal(trade.TRADE_PROTECTION_ENGINE_INTERVAL_MS, '1000', `protections stay fast on ${venue}`);
        assert.equal(trade.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, '15000', venue);
        assert.equal(trade.TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE, '8', venue);
        assert.equal(trade.TRADE_PROFIT_LOCK_READ_EVERY_MS, '300000', venue);
        assert.equal(trade.TRADE_BUILDER_FEE_POSTER_INTERVAL_MS, '30000', venue);
        assert.equal(trade.TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE, '3', venue);
        assert.equal(trade.TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE, '2', venue);
        assert.equal(trade.TRADE_BUILDER_FEE_RECON_INTERVAL_MS, '3600000', venue);
        assert.equal(trade.TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS, '60000', venue);
        assert.equal(trade.TRADE_BUILDER_MODE_CHECK_INTERVAL_MS, '60000', venue);
        assert.equal(trade.TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS, '60000', venue);
        assert.equal(trade.TRADE_HISTORY_JOBS_INTERVAL_MS, '60000', venue);
        assert.equal(trade.TRADE_HISTORY_BOOK_INTERVAL_MS, '60000', venue);
      }
      if (venue === 'practice') assert.equal(trade.TRADE_VENUE_DAY_LINES_PACE_MS, '5000', 'practice paces day lines');
      if (venue === 'on') {
        assert.equal(trade.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, undefined, 'simulator keeps fast balance watch');
        assert.equal(trade.TRADE_HISTORY_JOBS_INTERVAL_MS, '2000', 'simulator keeps fast history jobs');
      }
    }
  } finally {
    if (priorVenue === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = priorVenue;
    if (priorHistoryBook === undefined) delete process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL;
    else process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL = priorHistoryBook;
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
  const { liveTestNetworkRefusal, practiceNoStart, serveTestVenue, userVenueKind } = await import('./local-test-venue.mjs');
  assert.equal(practiceNoStart().length, 2, 'our builder address and our own wallet get no practice money');
  for (const address of practiceNoStart())
    assert.match(address, /^0x[0-9a-fA-F]{40}$/, 'the exchange knows an account by its bare address');
  assert.equal(userVenueKind(undefined), null, 'unset starts no venue');
  for (const raw of [undefined, '', 'off', 'yes', '1', 'true', ' on-ish ']) {
    const env = raw === undefined ? {} : { LOCAL_STACK_LIVE_TEST_NETWORK: raw };
    for (const kind of ['hl-testnet', 'practice'])
      assert.match(liveTestNetworkRefusal(kind, env) ?? '', /LOCAL_STACK_LIVE_TEST_NETWORK=on/, `${kind} refused: ${JSON.stringify(raw)}`);
  }
  for (const kind of ['hl-testnet', 'practice']) assert.equal(liveTestNetworkRefusal(kind, { LOCAL_STACK_LIVE_TEST_NETWORK: 'on' }), null);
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

{
  const { localTestServiceEnvs, s2sEnv, S2S_SERVICES, PLAN_SECRETS, newServiceKey, serviceKeyMatches } =
    await import('./local-test-stack.mjs');
  const { createPrivateKey, createPublicKey } = await import('node:crypto');
  const { SERVICE_NAMES: contractsNames } = await tsImport('../../packages/contracts/src/service-keys.ts', import.meta.url);
  assert.ok(contractsNames.includes('svc-trade') && contractsNames.includes('svc-ledger'), 'packages/contracts lists the signing services');
  const stackSvcs = localTestServiceEnvs().map((d) => d.env.SERVICE_NAME);
  assert.deepEqual(
    [...S2S_SERVICES].sort(),
    stackSvcs.filter((n) => contractsNames.includes(n)).sort(),
    'every stack service that packages/contracts names has a key, and no other',
  );
  const s2sKeys = Object.fromEntries(S2S_SERVICES.map((svc) => [svc, newServiceKey(svc)]));
  assert.ok(serviceKeyMatches('svc-trade', s2sKeys['svc-trade']));
  assert.ok(!serviceKeyMatches('svc-trade', { ...s2sKeys['svc-trade'], kid: 'svc-trade.old' }), 'another kid');
  assert.ok(!serviceKeyMatches('svc-trade', { ...s2sKeys['svc-trade'], x: s2sKeys['svc-ledger'].x }), 'another public key');
  assert.ok(!serviceKeyMatches('svc-trade', { ...s2sKeys['svc-trade'], key: 'not-a-key' }), 'a broken private key');
  assert.ok(!serviceKeyMatches('svc-trade', undefined), 'no key');
  const prior = process.env.LOCAL_STACK_S2S;
  try {
    delete process.env.LOCAL_STACK_S2S;
    for (const { name, env } of localTestServiceEnvs({ ...PLAN_SECRETS, s2sKeys })) {
      assert.ok(!Object.keys(env).some((k) => k.startsWith('S2S_')), `${name}: no S2S env by default`);
    }
    assert.deepEqual(s2sEnv({ s2sKeys }, 'svc-trade', 'off'), {});
    process.env.LOCAL_STACK_S2S = 'dual';
    const keyed = localTestServiceEnvs({ ...PLAN_SECRETS, s2sKeys });
    const rings = new Set();
    for (const { name, env } of keyed) {
      const svc = env.SERVICE_NAME;
      if (!S2S_SERVICES.includes(svc)) {
        assert.ok(!Object.keys(env).some((k) => k.startsWith('S2S_')), `${name}: no S2S role, no S2S env`);
        continue;
      }
      assert.equal(env.S2S_AUTH_MODE, 'dual', name);
      assert.equal(env.S2S_SIGNING_KID, `${svc}.local`, name);
      rings.add(env.S2S_KEYRING);
      const entry = JSON.parse(env.S2S_KEYRING).keys.find((k) => k.kid === env.S2S_SIGNING_KID);
      assert.equal(entry.svc, svc, name);
      const priv = createPrivateKey({ key: Buffer.from(env.S2S_SIGNING_KEY, 'base64url'), format: 'der', type: 'pkcs8' });
      assert.equal(createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'), entry.x, name);
    }
    assert.equal(rings.size, 1, 'one keyring for every service');
    const ring = JSON.parse([...rings][0]).keys;
    assert.equal(ring.length, S2S_SERVICES.length);
    assert.ok(
      ring.every((k) => Object.keys(k).sort().join() === 'kid,svc,use,x' && k.use === 's2s'),
      'public keys only',
    );
    assert.throws(() => s2sEnv({ s2sKeys }, 'svc-trade', 'keypair'), /off or dual/);
    assert.throws(() => s2sEnv({}, 'svc-trade', 'dual'), /no stack key for svc-agents/);
    assert.equal(localTestServiceEnvs().find((d) => d.env.SERVICE_NAME === 'svc-trade').env.S2S_SIGNING_KID, 'svc-trade.local');
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_S2S;
    else process.env.LOCAL_STACK_S2S = prior;
  }
}

{
  const { readProcessIdentity } = await import('./local-test-state.mjs');
  const s2sHome = mkdtempSync(join(tmpdir(), 'local-test-stack-s2s-'));
  const s2sState = join(s2sHome, '.intafaced', 'local-test-stack');
  const child = spawn('sleep', ['60'], { stdio: 'ignore' });
  try {
    let id = null;
    for (let i = 0; i < 50 && !id; i++) {
      id = readProcessIdentity(child.pid);
      if (!id) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(id, 'the stand-in ledger process is visible to ps');
    mkdirSync(join(s2sState, 'run'), { recursive: true });
    writeFileSync(
      join(s2sState, 'run', 'processes.json'),
      JSON.stringify({ ledger: { pid: child.pid, argv: id.command.split(' '), startedAt: new Date(id.startedAt).toISOString() } }),
    );
    const { LOCAL_STACK_STATE: _state, ...env } = process.env;
    const restart = (mode) =>
      spawnSync(process.execPath, [script, 'restart', 'ledger'], {
        env: { ...env, HOME: s2sHome, LOCAL_STACK_S2S: mode },
        encoding: 'utf8',
      });
    let r = restart('keypair');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /LOCAL_STACK_S2S must be off or dual, not "keypair"/);
    r = restart('dual');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /services run with LOCAL_STACK_S2S=off \(ledger\); set the same value, or stop the stack first/);
    writeFileSync(join(s2sState, 'run', 's2s-mode'), 'dual\n');
    r = restart('');
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /services run with LOCAL_STACK_S2S=dual \(ledger\)/);
    assert.equal(child.exitCode, null, 'the running service was not stopped');
    console.log('local-test-stack: a restart with a bad or different LOCAL_STACK_S2S is refused before anything stops');
  } finally {
    child.kill();
    rmSync(s2sHome, { recursive: true, force: true });
  }
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { localStackState } = await import('./local-test-state.mjs');
  const services = localTestServiceEnvs();
  const p2p = services.find((service) => service.name === 'p2p');
  assert.ok(p2p, 'p2p service missing');
  assert.equal(p2p.env.APP_ENV, 'dev');
  assert.equal(p2p.env.LOCAL_TEST_KMS, '1');
  assert.equal(p2p.env.LOCAL_TEST_KMS_DIR, join(localStackState(), 'p2p-kms'));
  assert.equal(p2p.env.P2P_FEE_BPS, '0');
  for (const service of services) {
    if (service.name === 'p2p') continue;
    assert.equal(service.env.LOCAL_TEST_KMS, undefined, `${service.name} must not set LOCAL_TEST_KMS`);
    assert.equal(service.env.LOCAL_TEST_KMS_DIR, undefined, `${service.name} must not set LOCAL_TEST_KMS_DIR`);
  }
  console.log('local-test-stack: p2p local-test kms env checks passed');
}

{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const prior = process.env.LOCAL_STACK_TEST_REGION_SERVED;
  const envs = () => localTestServiceEnvs(PLAN_SECRETS);
  const envOf = (all, name) => all.find((d) => d.name === name).env;
  try {
    delete process.env.LOCAL_STACK_TEST_REGION_SERVED;
    const served = envs();
    assert.equal(envOf(served, 'protocol').INTAFACED_TEST_BUSINESS_BLOCKS, undefined, 'no TEST block by default');
    assert.equal(envOf(served, 'bank').INTAFACED_TEST_BUSINESS_BLOCKS, undefined, 'no TEST bank block by default');
    assert.equal(envOf(served, 'trade').INTAFACED_TEST_BUSINESS_BLOCKS, undefined, 'no TEST trade block by default');
    assert.equal(envOf(served, 'edge').DEFAULT_REGION, undefined, 'edge keeps its own default region');
    process.env.LOCAL_STACK_TEST_REGION_SERVED = 'off';
    const blocked = envs();
    assert.equal(envOf(blocked, 'protocol').INTAFACED_TEST_BUSINESS_BLOCKS, 'TEST:AA');
    assert.equal(envOf(blocked, 'bank').INTAFACED_TEST_BUSINESS_BLOCKS, 'TEST:AA');
    assert.equal(envOf(blocked, 'trade').INTAFACED_TEST_BUSINESS_BLOCKS, 'TEST:AA');
    assert.equal(envOf(blocked, 'edge').DEFAULT_REGION, 'AA');
    for (const { name, env } of blocked) {
      const before = envOf(served, name);
      assert.equal(env.INTAFACED_SANCTIONS_REGIONS, before.INTAFACED_SANCTIONS_REGIONS, `${name}'s sanctions list is unchanged`);
      if (name !== 'protocol' && name !== 'bank' && name !== 'trade')
        assert.equal(env.INTAFACED_TEST_BUSINESS_BLOCKS, undefined, `${name} holds no TEST block`);
      if (name !== 'edge') assert.equal(env.DEFAULT_REGION, before.DEFAULT_REGION, `${name}'s region is unchanged`);
    }
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_TEST_REGION_SERVED;
    else process.env.LOCAL_STACK_TEST_REGION_SERVED = prior;
  }
  console.log('local-test-stack: the TEST blocked region switch');
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const envs = localTestServiceEnvs();
  const bank = envs.find((service) => service.name === 'bank');
  const pay = envs.find((service) => service.name === 'pay');
  assert.equal(bank.env.PAY_URL, `http://127.0.0.1:${pay.env.HTTP_PORT}`);
  console.log('local-test-stack: bank reads deposit custody from the stack svc-pay');
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const bankEnv = () => localTestServiceEnvs().find((service) => service.name === 'bank').env;
  const before = process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
  try {
    delete process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
    const on = bankEnv();
    assert.ok(on.PAY_URL);
    process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = 'off';
    const off = bankEnv();
    assert.equal('PAY_URL' in off, false);
    const { PAY_URL: _payUrl, ...rest } = on;
    assert.deepEqual(off, rest);
    process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = 'OFF';
    assert.throws(bankEnv, /LOCAL_STACK_BANK_DEPOSIT_CUSTODY is "OFF"/);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
    else process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = before;
  }
  console.log('local-test-stack: bank can start with deposit custody unset');
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { LOCAL_TEST_SANCTIONED_ADDRESS } = await import('./local-stack-services/bank.mjs');
  const bank = localTestServiceEnvs().find((service) => service.name === 'bank');
  assert.equal(bank.env.BANK_DESTINATION_SANCTIONS, `*:${LOCAL_TEST_SANCTIONED_ADDRESS}`);
  console.log('local-test-stack: bank carries the LOCAL TEST destination sanctions list');
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const profile = loadProfile().values;
  const before = process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS;
  try {
    delete process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS;
    const normal = localTestServiceEnvs().find((service) => service.name === 'identity');
    for (const name of ['SESSION_IDLE_SECONDS', 'SESSION_MAX_CONCURRENT']) {
      assert.equal(name in normal.env, false, `${name} must stay unset on a normal start`);
    }
    process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS = 'on';
    const limited = localTestServiceEnvs().find((service) => service.name === 'identity');
    for (const name of ['SESSION_IDLE_SECONDS', 'SESSION_MAX_CONCURRENT']) {
      assert.equal(profile[name]?.service, 'identity', `${name} is not in the identity profile`);
      assert.equal(limited.env[name], profile[name].value, `identity env ${name} differs from the identity profile`);
    }
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS;
    else process.env.LOCAL_STACK_IDENTITY_SESSION_LIMITS = before;
  }
  console.log('local-test-stack: identity idle sign-out and device limit are off unless switched on, then from the profile');
}

{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const prior = process.env.LOCAL_STACK_PUBLIC_ORIGIN;
  const bankEnv = () => localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank').env;
  try {
    delete process.env.LOCAL_STACK_PUBLIC_ORIGIN;
    assert.equal(bankEnv().BANK_TEST_PARTNER_WRITES, undefined);
    process.env.LOCAL_STACK_PUBLIC_ORIGIN = 'https://beta.example.com';
    assert.equal(bankEnv().BANK_TEST_PARTNER_WRITES, 'tools');
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_PUBLIC_ORIGIN;
    else process.env.LOCAL_STACK_PUBLIC_ORIGIN = prior;
  }
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { betaPaths, stackEnv } = await import('../beta/beta-host.mjs');
  const keys = ['LOCAL_STACK_LIVE_TEST_NETWORK', 'LOCAL_STACK_DESK_OUTSIDE_SOURCES'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const outside = (env) =>
    Object.fromEntries(
      ['TRADE_COIN_FACTS_SOURCE', 'TRADE_HEADLINES_SOURCE', 'TRADE_OPTIONS_QUOTE_SOURCE'].filter((k) => k in env).map((k) => [k, env[k]]),
    );
  const tradeEnvWith = (switches) => {
    for (const k of keys) delete process.env[k];
    Object.assign(process.env, switches);
    return localTestServiceEnvs().find((service) => service.name === 'trade').env;
  };
  try {
    const journeys = tradeEnvWith({});
    assert.ok(Object.keys(outside(journeys)).length > 0, 'the stack names the outside sources');
    for (const [key, value] of Object.entries(outside(journeys))) assert.equal(value, '', `${key} must be blank on a journeys' stack`);
    for (const [key, value] of Object.entries(outside(tradeEnvWith({ LOCAL_STACK_LIVE_TEST_NETWORK: 'on' })))) {
      assert.equal(value, '', `${key} must be blank on the daily live test network run`);
    }
    const betaSwitches = Object.fromEntries(keys.map((k) => [k, stackEnv(betaPaths('/home/x'), {})[k]]));
    for (const [key, value] of Object.entries(outside(tradeEnvWith(betaSwitches))))
      assert.notEqual(value, '', `${key} must be set on the beta`);
  } finally {
    for (const k of keys) {
      if (before[k] === undefined) delete process.env[k];
      else process.env[k] = before[k];
    }
  }
  console.log('local-test-stack: the desk reads its outside sources on the beta stack alone');
}

{
  const { mintLocalTestSecret } = await import('./local-test-stack.mjs');
  const key = mintLocalTestSecret('adminSession');
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(Buffer.from(key, 'base64url').length, 32);
  assert.match(source, /s\.adminSession = mintLocalTestSecret\('adminSession'\);/);
  console.log("local-test-stack: the staff tool's session key is minted, 32 random bytes");
}

{
  const planHome = mkdtempSync(join(tmpdir(), 'local-test-stack-plan-'));
  try {
    const r = spawnSync(process.execPath, [script, 'plan', '--json'], { env: homeEnv(planHome), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(/x{32}/.test(r.stdout), false, 'plan output must not carry any secret value');
    for (const sv of JSON.parse(r.stdout).services) assert.equal(sv.url, `http://127.0.0.1:${sv.port}`, `${sv.name} must bind loopback`);
  } finally {
    rmSync(planHome, { recursive: true, force: true });
  }
  console.log('local-test-stack: the plan names no secret and binds every service to this machine');
}

const distHome = mkdtempSync(join(tmpdir(), 'local-test-stack-dist-'));
const outside = mkdtempSync(join(tmpdir(), 'local-test-stack-outside-'));
try {
  const run = (args, env = {}) =>
    spawnSync(process.execPath, [script, ...args], {
      env: homeEnv(distHome, { LOCAL_STACK_CUSTOMER_DIST: '', ...env }),
      encoding: 'utf8',
    });
  const saved = join(distHome, '.intafaced', 'local-test-stack', 'customer-dist.json');
  const good = join(distHome, 'review', 'dist');
  mkdirSync(good, { recursive: true });
  writeFileSync(join(good, 'index.html'), '<html><body>redesign</body></html>');
  writeFileSync(join(outside, 'index.html'), '<html></html>');
  symlinkSync(outside, join(distHome, 'sneaky'));
  const sourceDir = join(distHome, 'src-folder');
  mkdirSync(sourceDir);
  writeFileSync(join(sourceDir, 'index.html'), '<html></html>');
  writeFileSync(join(sourceDir, 'package.json'), '{}');
  const hiddenDir = join(distHome, '.intafaced', 'build');
  mkdirSync(hiddenDir, { recursive: true });
  writeFileSync(join(hiddenDir, 'index.html'), '<html></html>');
  const dotParent = join(distHome, '.ssh');
  mkdirSync(dotParent);
  writeFileSync(join(dotParent, 'index.html'), '<html></html>');

  for (const [arg, re] of [
    [outside, /not inside your home folder/],
    [join(distHome, 'sneaky'), /not inside your home folder/],
    [sourceDir, /contains package\.json/],
    [hiddenDir, /hidden folder \(\.intafaced\)/],
    [dotParent, /hidden folder \(\.ssh\)/],
  ]) {
    const r = run(['customer-dist', arg]);
    assert.equal(r.status, 1, `${arg}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re, arg);
    assert.equal(existsSync(saved), false, `${arg}: must not be saved`);
  }

  const r = run(['customer-dist', good]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(statSync(saved).mode & 0o777, 0o600);
  writeFileSync(join(good, 'app.js'), 'console.log(1)');
  mkdirSync(join(good, '.git'));
  writeFileSync(join(good, '.git', 'config'), 'secret');
  writeFileSync(join(good, '.env'), 'secret');
  writeFileSync(join(outside, 'passwd.txt'), 'outside-secret');
  symlinkSync(join(outside, 'passwd.txt'), join(good, 'leak.txt'));
  symlinkSync(outside, join(good, 'leakdir'));
  const port = await new Promise((ok) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port: pt } = probe.address();
      probe.close(() => ok(pt));
    });
  });
  const server = spawn(process.execPath, [script, '__serve-customer', String(port)], {
    env: homeEnv(distHome),
    stdio: 'ignore',
  });
  try {
    const get = async (path) => {
      for (let i = 0; i < 50; i++) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}${path}`);
          return { status: res.status, text: await res.text(), policy: res.headers.get('content-security-policy') };
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      throw new Error('throwaway server did not answer');
    };
    assert.equal((await get('/app.js')).text, 'console.log(1)');
    const page = await get('/some/route');
    assert.match(page.text, /redesign/, 'unknown route falls back to the override index.html');
    assert.match(page.policy, /script-src 'self'/, 'the page goes out with its security headers');
    for (const bad of ['/leak.txt', '/leakdir/passwd.txt', '/.env', '/.git/config']) {
      const res = await get(bad);
      assert.equal(res.status, 404, bad);
      assert.equal(res.text.includes('secret'), false, bad);
    }
    assert.match((await get('/%2e%2e/%2e%2e/etc/hosts')).text, /redesign/);
    const { lookSecurityHeaders } = await import('../../apps/customer/deployment/render-security-headers.mjs');
    const ownPolicy = lookSecurityHeaders()['Content-Security-Policy'];
    assert.deepEqual(
      await get('/walk-away'),
      { status: 404, text: '', policy: ownPolicy },
      'a build without the page never shows the app there',
    );
    writeFileSync(join(good, 'walk-away.html'), '<html>walk away</html>');
    for (const name of ['/walk-away', '/walk%2Daway'])
      assert.deepEqual(await get(name), { status: 200, text: '<html>walk away</html>', policy: ownPolicy }, name);
    for (const name of ['/walk-away.html', '/walk-away/', '/walk-away/more'])
      assert.deepEqual(await get(name), { status: 404, text: '', policy: ownPolicy }, name);
  } finally {
    server.kill('SIGTERM');
  }
} finally {
  rmSync(distHome, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
}
{
  const { localTestServiceEnvs, PLAN_SECRETS, vendorKeys } = await import('./local-test-stack.mjs');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vendor-keys-'));
  const file = path.join(dir, 'vendors.local.json');
  const names = ['TURNKEY_ORGANIZATION_ID', 'TURNKEY_API_PUBLIC_KEY', 'TURNKEY_API_PRIVATE_KEY'];
  fs.writeFileSync(
    file,
    JSON.stringify({
      TURNKEY_ORGANIZATION_ID: ' org-SECRET ',
      TURNKEY_API_PUBLIC_KEY: 'pub-SECRET',
      TURNKEY_API_PRIVATE_KEY: 'priv-SECRET',
    }),
  );
  assert.deepEqual(vendorKeys(names, file), {
    TURNKEY_ORGANIZATION_ID: 'org-SECRET',
    TURNKEY_API_PUBLIC_KEY: 'pub-SECRET',
    TURNKEY_API_PRIVATE_KEY: 'priv-SECRET',
  });
  const refusal = (fn) => {
    try {
      fn();
    } catch (err) {
      return err.message;
    }
    assert.fail('expected a refusal');
  };
  const missing = refusal(() => vendorKeys([...names, 'OPENSANCTIONS_API_KEY'], file, 'the switch'));
  assert.match(missing, /^the switch needs OPENSANCTIONS_API_KEY in .*vendors\.local\.json/);
  assert.doesNotMatch(missing, /SECRET/, 'a refusal never carries a value');
  fs.writeFileSync(file, '{"TURNKEY_ORGANIZATION_ID": "org-SECRET", broken');
  const malformed = refusal(() => vendorKeys(names, file));
  assert.doesNotMatch(malformed, /SECRET/, 'a malformed file is refused by its name alone');
  assert.match(
    refusal(() => vendorKeys(names, path.join(dir, 'none.json'))),
    /needs TURNKEY_ORGANIZATION_ID, TURNKEY_API_PUBLIC_KEY/,
  );
  fs.rmSync(dir, { recursive: true, force: true });

  const envOf = (envs, name) => envs.find((d) => d.name === name).env;
  const prior = process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET;
  try {
    delete process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET;
    const plain = localTestServiceEnvs(PLAN_SECRETS);
    for (const { name, env } of plain)
      for (const key of [...names, 'OPENSANCTIONS_API_KEY']) assert.equal(env[key], undefined, `${name} gets no ${key} by default`);
    assert.equal(envOf(plain, 'protocol').PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'TEST:test');
    process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET = 'turnkey';
    assert.throws(() => localTestServiceEnvs(PLAN_SECRETS), /LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey needs TURNKEY_ORGANIZATION_ID/);
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET;
    else process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET = prior;
  }
}

{
  const {
    apiCacheControl,
    bannerSiteDecision,
    buildStillFresh,
    cspReportRows,
    customerSecurityHeaders,
    forgetOldChain,
    healthAllOk,
    portDecision,
    restartReason,
    serviceHealthRow,
    settingsMark,
    stopThenMigrate,
    testVenueEnv,
  } = await import('./local-test-stack.mjs');
  const policy = customerSecurityHeaders({ LOCAL_STACK_USER_VENUE: 'hl-testnet' })['Content-Security-Policy'];
  assert.match(policy, /connect-src [^;]*https:\/\/api\.hyperliquid-testnet\.xyz[ ;]/);
  assert.doesNotMatch(policy, /api\.hyperliquid\.xyz/, 'the page never reaches the network with real money');
  assert.equal(apiCacheControl('/api/trade/trpc/orders.list', 'public, max-age=120'), 'no-store', "one person's answer is never kept");
  const blocked = { 'csp-report': { 'blocked-uri': 'inline', 'document-uri': 'http://127.0.0.1:3210/home?token=x#y' } };
  assert.equal(cspReportRows(JSON.stringify(blocked))[0].page, 'http://127.0.0.1:3210/home', "the log keeps no page's question");

  const rec = { pid: 1, build: 'b1', settings: settingsMark({ LEDGER_POSTING_ENABLED: 'true' }) };
  assert.equal(restartReason(rec, 'b1', settingsMark({ LEDGER_POSTING_ENABLED: 'true' })), null);
  assert.equal(restartReason(rec, 'b1', settingsMark({ LEDGER_POSTING_ENABLED: 'false' })), 'new settings');
  assert.equal(restartReason(rec, 'b2', rec.settings), 'the new build');
  const stamp = { stampRepo: '/r', stampHead: 'h1', stampEdits: '' };
  assert.equal(
    buildStillFresh(stamp, { repo: '/r', head: 'h2', edits: '' }, () => false),
    false,
    'changed source is built again',
  );
  const migrated = [];
  await stopThenMigrate({
    wanted: [{ name: 'trade' }],
    procs: {},
    buildOf: () => 'b2',
    secrets: 'S',
    alive: () => false,
    stop: async () => {},
    migrateSchemas: async (_, schemas) => migrated.push(...schemas),
  });
  assert.deepEqual(migrated, ['trade'], 'a service starts on its own new tables');
  const emptied = [];
  const io = { procs: {}, alive: () => false, stop: async () => {}, run: (_, sql) => emptied.push(sql) };
  await forgetOldChain('S', io);
  assert.equal(emptied.length, 1, 'a new TEST chain empties one service');
  assert.match(emptied[0], /schemaname = 'indexer'/, "and never a person's wallets");

  const down = await serviceHealthRow('ledger', { procs: {}, chain: null, read: async () => ({ status: 0 }), off: () => false });
  assert.equal(down[3], 'DOWN (0)');
  assert.equal(healthAllOk([['svc-ledger', 1, 1, 'ok']]), true);
  for (const state of [down[3], 'HALTED (x)']) assert.equal(healthAllOk([['svc-ledger', 1, 1, state]]), false, state);
  assert.equal(portDecision({ owned: false, healthy: false, portInUse: true }), 'refuse', 'a stranger on the port is never ours');
  assert.equal(bannerSiteDecision({ owned: true, status: 200, text: '<body></body>' }), 'restart', 'a page without the TEST banner');
  const venue = (env) => testVenueEnv({ kind: 'sim', hl: {}, venueId: '', chain: null, env }).TEST_VENUE_STRICT;
  assert.equal(venue({}), 'on', 'the TEST venue refuses what the real one refuses');
}

{
  const { ownerGone } = await import('./local-test-stack.mjs');
  const claim = { repo: '/a/removed/checkout', pid: 400, owner: { pid: 700, startedAt: 1000 } };
  const gone = (alive, startedAt) => ownerGone(claim, { alive: () => alive, identity: () => ({ startedAt }) });
  assert.deepEqual(
    [gone(true, 9e5), gone(false, 1500), gone(false, 9e5)],
    [false, false, true],
    'a stack is stopped only once its owner is gone',
  );
}

{
  // Catches: a service that died stayed away until the next whole round, up to half an hour (the beta, 25 December 2026).
  const { cmdRevive } = await import('./local-test-stack.mjs');
  const said = [];
  const io = (runs) => ({
    take: async () => {},
    refuse: async () => {},
    procs: () => runs,
    alive: (rec) => rec === 'runs',
    defs: () => [{ name: 'trade' }, { name: 'ledger', rust: true }, { name: 'notify' }],
    service: async (def) => said.push(`service ${def.name}`),
    venue: async (name) => said.push(`exchange ${name}`),
    customer: async () => said.push('app'),
    hosted: (name) => name === 'notify',
    refused: (why, code) => said.push(`${code}: ${why}`),
  });
  await cmdRevive(['trade', 'ledger', 'test-venue', 'customer'], io({ trade: 'died', ledger: 'runs' }));
  assert.deepEqual(
    said.splice(0),
    ['service trade', 'exchange test-venue', 'app'],
    'each that ended starts alone; one that runs is left alone',
  );
  await cmdRevive(['trade', 'notify'], io({}));
  assert.deepEqual(said.splice(0), ["2: notify: can't be started alone; run a whole start"], 'and nothing is started by halves');
}

{
  const { mergeV8NodeOptions, standaloneNodeEnv } = await import('./local-test-stack.mjs');
  assert.equal(mergeV8NodeOptions('', { maxSemiSpaceMb: 2, maxOldSpaceMb: 384 }), '--max-semi-space-size=2 --max-old-space-size=384');
  assert.equal(
    mergeV8NodeOptions('--import file:///warm.mjs', { maxSemiSpaceMb: 2, maxOldSpaceMb: 384 }),
    '--import file:///warm.mjs --max-semi-space-size=2 --max-old-space-size=384',
  );
  assert.equal(
    mergeV8NodeOptions('--max-old-space-size=512', { maxSemiSpaceMb: 2, maxOldSpaceMb: 384 }),
    '--max-old-space-size=512 --max-semi-space-size=2',
  );
  assert.equal(
    mergeV8NodeOptions('--max-semi-space-size 4 --max-old-space-size 512', { maxSemiSpaceMb: 2, maxOldSpaceMb: 384 }),
    '--max-semi-space-size 4 --max-old-space-size 512',
  );
  const node = '/usr/bin/node';
  assert.equal(
    standaloneNodeEnv('trade', [node, 'dist/index.js'], {}, node).NODE_OPTIONS,
    '--max-semi-space-size=2 --max-old-space-size=1536',
  );
  assert.equal(
    standaloneNodeEnv('test-venue', [node, 'local-test-stack.mjs', '__serve-test-venue'], {}, node).NODE_OPTIONS,
    '--max-semi-space-size=2 --max-old-space-size=1536',
  );
  assert.equal(
    standaloneNodeEnv('edge', [node, 'dist/index.js'], {}, node).NODE_OPTIONS,
    '--max-semi-space-size=2 --max-old-space-size=768',
  );
  assert.equal(
    standaloneNodeEnv('trade-2', [node, 'dist/index.js'], {}, node).NODE_OPTIONS,
    '--max-semi-space-size=2 --max-old-space-size=1536',
  );
  assert.equal(
    standaloneNodeEnv('trade', [node, 'dist/index.js'], { NODE_OPTIONS: '--max-old-space-size=512' }, node).NODE_OPTIONS,
    '--max-old-space-size=512 --max-semi-space-size=2',
  );
  assert.equal(standaloneNodeEnv('ledger', ['/usr/bin/svc-ledger'], {}, node).NODE_OPTIONS, undefined);
  assert.equal(
    standaloneNodeEnv('customer', [node, 'local-test-site.mjs'], { NODE_OPTIONS: '--max-semi-space-size=1 --max-old-space-size=64' }, node)
      .NODE_OPTIONS,
    '--max-semi-space-size=1 --max-old-space-size=64',
  );
}

{
  const { TEST_CHAIN_ID } = await import('./local-test-facts.mjs');
  const { loadProfile, profileEnvFor } = await import('./owner-settings.mjs');
  assert.equal(TEST_CHAIN_ID, 84532, "a TEST signature never counts on Base's real network, 8453");
  const { values } = loadProfile();
  const others = Object.keys(profileEnvFor('bank', 'dev')).filter((key) => values[key].service !== 'bank');
  assert.deepEqual(others, [], "a service gets no other service's owner values");
}
