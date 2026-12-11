// tooling-tests: alone. It takes the checkout's index.lock, and finds a free port that a child then binds, which a file
// beside it could take first.
// Proves the local test stack's two safety properties without starting anything:
// local:fund refuses outside its own stack, and the script never supplies a sanctions list.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer as createHttpServer, request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import {
  existsSync,
  realpathSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
// The env a child gets when it should find its state under its own HOME. An inherited LOCAL_STACK_STATE (the INTAFACED
// cloud environment sets it to the machine's real stack) would point the child at that stack instead.
function homeEnv(home, extra = {}) {
  const { LOCAL_STACK_STATE: _state, ...env } = process.env;
  return { ...env, ...extra, HOME: home };
}
const script = resolve(here, 'local-test-stack.mjs');

// The founder console keeps an idle connection open: a server that will close one says when in its Keep-Alive header, and
// a journey's request sent on it at that moment read ECONNRESET (J-campaigns-17 #6, #12845).
{
  const { consoleServer } = await import('./local-test-stack.mjs');
  const server = consoleServer((_, res) => res.end('ok'));
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const headers = await new Promise((done, failed) => {
    const asked = httpRequest({ port: server.address().port, host: '127.0.0.1', headers: { connection: 'keep-alive' } }, (res) => {
      res.resume();
      res.on('end', () => done(res.headers));
    });
    asked.on('error', failed);
    asked.end();
  });
  server.closeAllConnections();
  server.close();
  assert.equal(headers.connection, 'keep-alive');
  assert.equal(headers['keep-alive'], undefined, 'the console announces when it will close an idle connection');
}

// Start order: a service waits for every earlier service its env names (matching checks resting-order holds against
// the ledger as it boots), edge waits for every service, and services that call nothing start at once.
{
  const { startDependencies, localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const defs = localTestServiceEnvs();
  const envOf = (d) => d.env;
  const waitsOf = (name) =>
    startDependencies(
      defs,
      defs.find((d) => d.name === name),
      envOf,
    ).map((d) => d.name);
  assert.deepEqual(waitsOf('ledger'), []);
  assert.ok(waitsOf('matching').includes('ledger'), 'matching waits for the ledger');
  assert.ok(waitsOf('identity').includes('ledger'), 'identity waits for the ledger');
  // Every service. svc-ws is not behind the edge (the Customer server proxies /ws to it directly): the edge names its
  // port only for the founder console's signed SBE consumer read, never as a proxy upstream.
  assert.deepEqual(
    waitsOf('edge').sort(),
    defs
      .map((d) => d.name)
      .filter((n) => n !== 'edge')
      .sort(),
  );
  const wsPort = `:${defs.find((d) => d.name === 'ws').env.HTTP_PORT}`;
  assert.deepEqual(
    Object.entries(defs.find((d) => d.name === 'edge').env)
      .filter(([, value]) => String(value).includes(wsPort))
      .map(([key]) => key),
    ['WS_STATUS_URL'],
    'the edge names the svc-ws port only for the signed SBE consumer read',
  );
  // svc-ws and the edge share its status read key, different from the fleet secret.
  const edgeEnv = defs.find((d) => d.name === 'edge').env;
  assert.equal(defs.find((d) => d.name === 'ws').env.WS_STATUS_READ_SECRET, edgeEnv.WS_STATUS_READ_SECRET);
  assert.ok(
    !defs.some((d) => d.name === 'fix'),
    'svc-fix left the plan: the owner swapped it out (project-state decision PR #4409; its step words in #4387)',
  );
  // Only services listed earlier are waited for, so the order can never deadlock.
  for (const def of defs) {
    for (const dep of startDependencies(defs, def, envOf)) assert.ok(defs.indexOf(dep) < defs.indexOf(def));
  }
  // A port is matched whole: 1450 is not 14501.
  const a = { name: 'a', env: { HTTP_PORT: '14501' } };
  const b = { name: 'b', env: { HTTP_PORT: '14502', A_URL: 'http://127.0.0.1:1450' } };
  assert.deepEqual(startDependencies([a, b], b, envOf), []);
  const b2 = { name: 'b', env: { HTTP_PORT: '14502', A_URL: 'http://127.0.0.1:14501/x' } };
  assert.deepEqual(
    startDependencies([a, b2], b2, envOf).map((d) => d.name),
    ['a'],
  );
}

// The empty-catalogue profile (J-support-public-01 #3): LOCAL_STACK_SUPPORT_CATALOGUE=off moves svc-support, and only
// svc-support, to a database of its own; without it svc-support is on the stack's database like every other service.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const { SUPPORT_EMPTY_CATALOGUE_DB, onEmptyCatalogueDb } = await import('./local-stack-services/support.mjs');
  const dbOf = (envs, name) => new URL(envs.find((d) => d.name === name).env.DATABASE_URL).pathname.slice(1);
  const prior = process.env.LOCAL_STACK_SUPPORT_CATALOGUE;
  try {
    delete process.env.LOCAL_STACK_SUPPORT_CATALOGUE;
    const shared = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(shared, 'support'), 'intafaced_local_test', 'support on the stack database by default');
    process.env.LOCAL_STACK_SUPPORT_CATALOGUE = 'off';
    const empty = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(empty, 'support'), SUPPORT_EMPTY_CATALOGUE_DB, 'support on its own empty database under the profile');
    for (const { name, env } of empty)
      if (name !== 'support' && env.DATABASE_URL)
        assert.equal(dbOf(empty, name), 'intafaced_local_test', `${name} stays on the stack database under the profile`);
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_SUPPORT_CATALOGUE;
    else process.env.LOCAL_STACK_SUPPORT_CATALOGUE = prior;
  }
  // Only the database name changes: the role, password, host, port and any query stay.
  assert.equal(
    onEmptyCatalogueDb('postgres://svc_support:pw@127.0.0.1:5433/intafaced_local_test'),
    `postgres://svc_support:pw@127.0.0.1:5433/${SUPPORT_EMPTY_CATALOGUE_DB}`,
  );
  assert.equal(
    onEmptyCatalogueDb('postgres://u:p@h:1/db?sslmode=disable'),
    `postgres://u:p@h:1/${SUPPORT_EMPTY_CATALOGUE_DB}?sslmode=disable`,
  );
}

// The empty agent catalogue (J-agents-01 #1): LOCAL_STACK_AGENTS_CATALOGUE=off moves svc-agents, and only svc-agents, to
// a database of its own; without it svc-agents is on the stack's database like every other service.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const { AGENTS_EMPTY_CATALOGUE_DB, onEmptyAgentsDb } = await import('./local-stack-services/agents.mjs');
  const dbOf = (envs, name) => new URL(envs.find((d) => d.name === name).env.DATABASE_URL).pathname.slice(1);
  const prior = process.env.LOCAL_STACK_AGENTS_CATALOGUE;
  try {
    delete process.env.LOCAL_STACK_AGENTS_CATALOGUE;
    const shared = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(shared, 'agents'), 'intafaced_local_test', 'agents on the stack database by default');
    process.env.LOCAL_STACK_AGENTS_CATALOGUE = 'off';
    const empty = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(empty, 'agents'), AGENTS_EMPTY_CATALOGUE_DB, 'agents on its own empty database under the profile');
    for (const { name, env } of empty)
      if (name !== 'agents' && env.DATABASE_URL)
        assert.equal(dbOf(empty, name), 'intafaced_local_test', `${name} stays on the stack database under the profile`);
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_AGENTS_CATALOGUE;
    else process.env.LOCAL_STACK_AGENTS_CATALOGUE = prior;
  }
  assert.equal(
    onEmptyAgentsDb('postgres://svc_agents:pw@127.0.0.1:5433/intafaced_local_test?sslmode=disable'),
    `postgres://svc_agents:pw@127.0.0.1:5433/${AGENTS_EMPTY_CATALOGUE_DB}?sslmode=disable`,
  );
}

// The empty notice board (J-support-public-07 #5): LOCAL_STACK_NOTIFY_NOTICES=off moves svc-notify, and only svc-notify,
// to a database of its own; without it svc-notify is on the stack's database like every other service.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const { NOTIFY_EMPTY_NOTICES_DB, onEmptyNoticesDb } = await import('./local-stack-services/notify.mjs');
  const dbOf = (envs, name) => new URL(envs.find((d) => d.name === name).env.DATABASE_URL).pathname.slice(1);
  const prior = process.env.LOCAL_STACK_NOTIFY_NOTICES;
  try {
    delete process.env.LOCAL_STACK_NOTIFY_NOTICES;
    const shared = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(shared, 'notify'), 'intafaced_local_test', 'notify on the stack database by default');
    process.env.LOCAL_STACK_NOTIFY_NOTICES = 'off';
    const empty = localTestServiceEnvs(PLAN_SECRETS);
    assert.equal(dbOf(empty, 'notify'), NOTIFY_EMPTY_NOTICES_DB, 'notify on its own empty database under the switch');
    for (const { name, env } of empty)
      if (name !== 'notify' && env.DATABASE_URL)
        assert.equal(dbOf(empty, name), 'intafaced_local_test', `${name} stays on the stack database under the switch`);
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_NOTIFY_NOTICES;
    else process.env.LOCAL_STACK_NOTIFY_NOTICES = prior;
  }
  assert.equal(
    onEmptyNoticesDb('postgres://svc_notify:pw@127.0.0.1:5433/intafaced_local_test?sslmode=disable'),
    `postgres://svc_notify:pw@127.0.0.1:5433/${NOTIFY_EMPTY_NOTICES_DB}?sslmode=disable`,
  );
}

// Service keys: off by default, so the journeys' stack is unchanged; LOCAL_STACK_S2S=dual gives every S2S service one
// shared public keyring and its own matching signing key, and keypair is refused.
{
  const { localTestServiceEnvs, s2sEnv, S2S_SERVICES, PLAN_SECRETS, newServiceKey, serviceKeyMatches } =
    await import('./local-test-stack.mjs');
  const { createPrivateKey, createPublicKey } = await import('node:crypto');
  // packages/contracts' own list, imported (tsx runs its source, so no build is needed): the services that sign S2S calls.
  const { SERVICE_NAMES: contractsNames } = await tsImport('../../packages/contracts/src/service-keys.ts', import.meta.url);
  assert.ok(contractsNames.includes('svc-trade') && contractsNames.includes('svc-ledger'), 'packages/contracts lists the signing services');
  const stackSvcs = localTestServiceEnvs().map((d) => d.env.SERVICE_NAME);
  assert.deepEqual(
    [...S2S_SERVICES].sort(),
    stackSvcs.filter((n) => contractsNames.includes(n)).sort(),
    'every stack service that packages/contracts names has a key, and no other',
  );
  const s2sKeys = Object.fromEntries(S2S_SERVICES.map((svc) => [svc, newServiceKey(svc)]));
  // A stored key is kept only when its kid is the service's and its private key gives its public x.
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
    assert.throws(() => s2sEnv({}, 'svc-trade', 'dual'), /no stack key for svc-academy/);
    // `plan` under dual shows the keyed env from placeholders, without reading secrets.json.
    assert.equal(localTestServiceEnvs().find((d) => d.env.SERVICE_NAME === 'svc-trade').env.S2S_SIGNING_KID, 'svc-trade.local');
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_S2S;
    else process.env.LOCAL_STACK_S2S = prior;
  }
}

// LOCAL_STACK_S2S is checked before a restart stops anything: a bad value, or a value other than the one the running
// services were started with, is refused with exit 2 and the running service is left alone.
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

// inPool runs every item, never more than the limit at once.
{
  const { inPool } = await import('./local-test-stack.mjs');
  let running = 0;
  let peak = 0;
  const seen = [];
  await inPool([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
    running += 1;
    peak = Math.max(peak, running);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(n);
    running -= 1;
  });
  assert.equal(peak, 3);
  assert.deepEqual(seen.sort(), [1, 2, 3, 4, 5, 6, 7]);
  await inPool([], 4, async () => assert.fail('no items, no calls'));
}

// p2p is the only service that carries the local-test instrument key, and only under APP_ENV=dev.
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

// `LOCAL_STACK_TEST_REGION_SERVED=off` (J-wallet-09 #1, J-bank-18 #1, J-derivatives-01 #2): svc-protocol, svc-bank and
// svc-trade hold a TEST business block for the TEST region AA, Edge stamps every request from AA, and nothing else
// changes; no service's sanctions list moves.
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

// On a stack people reach on a public name only the stack's own tools fund or switch a person's TEST partner (#12422);
// a builder or CI stack leaves it to the journeys.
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

// The blocked-region notice (J-bank-18 #1): the bank profile's TEST wording by default, blank with
// `LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE=off`, and any other value is a typo that refuses.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const prior = process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE;
  const bankEnv = () => localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank').env;
  try {
    delete process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE;
    assert.match(bankEnv().BANK_BLOCKED_REGION_NOTICE, /^TEST wording, not the owner's: /);
    process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE = 'off';
    assert.equal(bankEnv().BANK_BLOCKED_REGION_NOTICE, undefined);
    process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE = 'on';
    assert.throws(bankEnv, /LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE is "on"/);
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE;
    else process.env.LOCAL_STACK_BANK_BLOCKED_REGION_NOTICE = prior;
  }
  console.log('local-test-stack: the blocked-region notice wording switch');
}

// Every service file in local-stack-services/ is started, once, under its own name.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const files = readdirSync(join(here, 'local-stack-services'))
    .filter((f) => f.endsWith('.mjs'))
    .map((f) => f.replace(/\.mjs$/, ''))
    .sort();
  assert.deepEqual(
    localTestServiceEnvs()
      .map((service) => service.name)
      .sort(),
    files,
    'every file in local-stack-services/ is a started service; a LOCAL TEST tool goes beside it as tooling/scripts/local-test-<name>.mjs',
  );
  // The rig the stack's `mining-share` command loads (cmdMiningShare) is one of those tools.
  assert.equal(typeof (await import('./local-test-mining-rig.mjs')).rigShare, 'function');
  console.log('local-test-stack: one service file per started service');
}

// The bank asks the stack's own svc-pay for the deposit catalogue and addresses; without PAY_URL every deposit answer is
// "not published" (bank.deposit_custody_unset).
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const envs = localTestServiceEnvs();
  const bank = envs.find((service) => service.name === 'bank');
  const pay = envs.find((service) => service.name === 'pay');
  assert.equal(bank.env.PAY_URL, `http://127.0.0.1:${pay.env.HTTP_PORT}`);
  assert.match(pay.env.PAY_TEST_RAIL_RECORDS_DIR, /\/test-rail-records$/);
  console.log('local-test-stack: bank reads deposit custody from the stack svc-pay');
}

// `LOCAL_STACK_BANK_DEPOSIT_CUSTODY=off` starts the bank with no custody port at all (J-wallet-02 #1), and nothing else changes.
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
    // Any other value is a mistake, refused by name, never read as connected.
    process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = 'OFF';
    assert.throws(bankEnv, /LOCAL_STACK_BANK_DEPOSIT_CUSTODY is "OFF"/);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY;
    else process.env.LOCAL_STACK_BANK_DEPOSIT_CUSTODY = before;
  }
  console.log('local-test-stack: bank can start with deposit custody unset');
}

// svc-ledger reads no outside snapshot by default; `LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT=unreachable` points it at a closed
// local port so a run shows ERROR (J-ops-console-07 #5), and nothing else changes.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const ledgerEnv = () => localTestServiceEnvs().find((service) => service.name === 'ledger').env;
  const before = process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT;
  try {
    delete process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT;
    const unset = ledgerEnv();
    assert.equal('LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL' in unset, false);
    // Each recorded rail reads its own statement from the stack's statement server; the TEST mint has none.
    const rails = Object.keys(unset).filter((name) => name.startsWith('LEDGER_RECONCILE_RAIL_'));
    assert.deepEqual(rails.sort(), ['LEDGER_RECONCILE_RAIL_CRYPTO_NATIVE_URL', 'LEDGER_RECONCILE_RAIL_PAYOUT_SIM_URL']);
    for (const name of rails) assert.equal(unset[name], 'http://127.0.0.1:14525/statement');
    // The TEST venue and TEST partner report from the same server (J-ops-console-07 #4).
    assert.equal(unset.LEDGER_RECONCILE_REPORT_VENUE_URL, 'http://127.0.0.1:14525/report');
    assert.equal(unset.LEDGER_RECONCILE_REPORT_PARTNER_URL, 'http://127.0.0.1:14525/report');
    // A LOCAL TEST clock skew bound, so a joint-restore watermark can be read as of a cut-off (OPS-ledger-desk-05).
    assert.equal(unset.LEDGER_CLOCK_SKEW_BOUND_MS, '1000');
    process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT = 'unreachable';
    const { LEDGER_RECONCILE_OUTSIDE_SNAPSHOT_URL: url, ...rest } = ledgerEnv();
    assert.equal(url, 'http://127.0.0.1:9/local-test-outside-snapshot');
    assert.deepEqual(rest, unset);
    process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT = 'on';
    assert.throws(ledgerEnv, /LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT is "on"/);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT;
    else process.env.LOCAL_STACK_LEDGER_OUTSIDE_SNAPSHOT = before;
  }
  console.log('local-test-stack: ledger can start with an unreachable outside snapshot');
}

// `LOCAL_STACK_MINING_POOL_PUBLISHED=off` starts the pool with every LOCAL TEST owner value blank (J-more-catalogue-05 #1, #2),
// and nothing else changes.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const poolEnv = () => localTestServiceEnvs().find((service) => service.name === 'mining-pool').env;
  const before = process.env.LOCAL_STACK_MINING_POOL_PUBLISHED;
  try {
    delete process.env.LOCAL_STACK_MINING_POOL_PUBLISHED;
    const on = poolEnv();
    assert.ok(on.MINING_POOL_HOST);
    process.env.LOCAL_STACK_MINING_POOL_PUBLISHED = 'off';
    const off = poolEnv();
    assert.equal(
      Object.keys(off).some((key) => key.startsWith('MINING_')),
      false,
    );
    assert.deepEqual(off, Object.fromEntries(Object.entries(on).filter(([key]) => !key.startsWith('MINING_'))));
    process.env.LOCAL_STACK_MINING_POOL_PUBLISHED = 'OFF';
    assert.throws(poolEnv, /LOCAL_STACK_MINING_POOL_PUBLISHED is "OFF"/);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_MINING_POOL_PUBLISHED;
    else process.env.LOCAL_STACK_MINING_POOL_PUBLISHED = before;
  }
  console.log('local-test-stack: the mining pool can start with nothing published');
}

// Our own order book follows the custody switch (OWNER 288): svc-trade and svc-matching boot their own book only with
// LEDGER_CUSTODY_LAYER on, and refuse "own book on, custody off". So every process of this stack that carries the switch
// carries svc-ledger's value, trade and matching among them, and neither pins its own-book switch on by itself.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const envs = localTestServiceEnvs();
  const ledgerCustody = envs.find((service) => service.name === 'ledger').env.LEDGER_CUSTODY_LAYER;
  const carriers = envs.filter((service) => 'LEDGER_CUSTODY_LAYER' in service.env).map((service) => service.name);
  for (const name of ['trade', 'matching']) assert.ok(carriers.includes(name), `${name} must carry LEDGER_CUSTODY_LAYER`);
  for (const service of envs.filter((s) => 'LEDGER_CUSTODY_LAYER' in s.env)) {
    assert.equal(service.env.LEDGER_CUSTODY_LAYER, ledgerCustody, `${service.name} carries a custody switch unlike svc-ledger's`);
  }
  assert.equal('TRADE_SPOT_ENABLED' in envs.find((s) => s.name === 'trade').env, false, 'trade must leave spot to the custody switch');
  assert.equal(
    'MATCHING_ENGINE_ENABLED' in envs.find((s) => s.name === 'matching').env,
    false,
    'matching must leave its engine to the custody switch',
  );
  console.log("local-test-stack: trade and matching carry svc-ledger's custody switch, so the own book runs only with custody on");
}

// The bank carries the one LOCAL TEST sanctioned destination (J-wallet-05 #2), never a real list and never blank here.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { LOCAL_TEST_SANCTIONED_ADDRESS } = await import('./local-stack-services/bank.mjs');
  const bank = localTestServiceEnvs().find((service) => service.name === 'bank');
  assert.equal(bank.env.BANK_DESTINATION_SANCTIONS, `*:${LOCAL_TEST_SANCTIONED_ADDRESS}`);
  console.log('local-test-stack: bank carries the LOCAL TEST destination sanctions list');
}

// The bank process carries its BK-xfer-07 TEST values from the bank profile, verbatim, so a global send on this
// stack meets the same payee list, exchange allowance and proof limits as CX-8 instead of the unset refusals.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const bank = localTestServiceEnvs().find((service) => service.name === 'bank');
  const profile = loadProfile().values;
  for (const name of ['BANK_PAYEE_CONTROLS_JSON', 'BANK_EXCHANGE_ALLOWANCE_JSON', 'BANK_PROOF_LIMITS_JSON']) {
    assert.equal(profile[name]?.service, 'bank', `${name} is not in the bank profile`);
    assert.equal(bank.env[name], profile[name].value, `bank env ${name} differs from the bank profile`);
  }
  console.log('local-test-stack: bank BK-xfer-07 TEST values come from the bank profile');
}

// The ws process carries the multiplexed door's TEST values from the ws profile, verbatim, so the door mounts on this
// stack and takes subscriptions (#8311) instead of staying down on ws.mux_idle_unset.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const ws = localTestServiceEnvs().find((service) => service.name === 'ws');
  const profile = loadProfile().values;
  for (const name of [
    'WS_MUX_IDLE_MS',
    'WS_MUX_MAX_SEATS',
    'WS_MUX_MAX_SUBSCRIPTIONS',
    'WS_MUX_MAX_OPS_PER_SECOND',
    'WS_MAX_CONNECTIONS',
    'WS_HIGH_WATER_BYTES',
  ]) {
    assert.equal(profile[name]?.service, 'ws', `${name} is not in the ws profile`);
    assert.equal(ws.env[name], profile[name].value, `ws env ${name} differs from the ws profile`);
  }
  console.log('local-test-stack: ws multiplexed door TEST values come from the ws profile');
}

// The ws process carries the per-IP cap and storm ban from the ws profile (J-developer-09 #6), and
// LOCAL_STACK_WS_IP_BAN_SECONDS=off blanks only the ban time, so a journey can show the ban refusing to enable.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const profile = loadProfile().values;
  const names = ['WS_PER_IP_MAX_CONNECTIONS', 'WS_PER_IP_STORMS_BEFORE_BAN', 'WS_PER_IP_BAN_SECONDS'];
  const ws = localTestServiceEnvs().find((service) => service.name === 'ws');
  for (const name of names) {
    assert.equal(profile[name]?.service, 'ws', `${name} is not in the ws profile`);
    assert.equal(ws.env[name], profile[name].value, `ws env ${name} differs from the ws profile`);
  }
  process.env.LOCAL_STACK_WS_IP_BAN_SECONDS = 'off';
  try {
    const blank = localTestServiceEnvs().find((service) => service.name === 'ws');
    assert.equal(blank.env.WS_PER_IP_BAN_SECONDS, '', 'the off switch must leave WS_PER_IP_BAN_SECONDS blank');
    assert.equal(blank.env.WS_PER_IP_MAX_CONNECTIONS, profile.WS_PER_IP_MAX_CONNECTIONS.value);
  } finally {
    delete process.env.LOCAL_STACK_WS_IP_BAN_SECONDS;
  }
  console.log('local-test-stack: ws per-IP cap and ban TEST values come from the ws profile; the ban time can be blanked');
}

// LOCAL_STACK_WS_MAX_CONNECTIONS raises only the ws socket ceiling and seat pool, for the desk bench (#12188); unset, the
// profile's TEST values stand, and a value that is not a whole number from 1 to 10000 refuses.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const { wsBenchCeiling } = await import('./local-stack-services/ws.mjs');
  const profile = loadProfile().values;
  const plain = localTestServiceEnvs().find((service) => service.name === 'ws');
  assert.equal(plain.env.WS_MAX_CONNECTIONS, profile.WS_MAX_CONNECTIONS.value);
  assert.equal(plain.env.WS_MUX_MAX_SEATS, profile.WS_MUX_MAX_SEATS.value);
  process.env.LOCAL_STACK_WS_MAX_CONNECTIONS = '2000';
  try {
    const raised = localTestServiceEnvs().find((service) => service.name === 'ws');
    assert.equal(raised.env.WS_MAX_CONNECTIONS, '2000');
    assert.equal(raised.env.WS_MUX_MAX_SEATS, '2000');
    assert.equal(raised.env.WS_PER_IP_MAX_CONNECTIONS, profile.WS_PER_IP_MAX_CONNECTIONS.value);
  } finally {
    delete process.env.LOCAL_STACK_WS_MAX_CONNECTIONS;
  }
  for (const bad of ['0', '-1', '1.5', '10001', 'lots']) assert.throws(() => wsBenchCeiling(bad), /LOCAL_STACK_WS_MAX_CONNECTIONS/);
  console.log('local-test-stack: LOCAL_STACK_WS_MAX_CONNECTIONS raises only the ws ceilings, and refuses a bad value');
}

// LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS raises only the per-address cap, for the hosted beta's room of testers (#12400).
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const { wsPerIpCeiling } = await import('./local-stack-services/ws.mjs');
  const profile = loadProfile().values;
  process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS = '1000';
  try {
    const raised = localTestServiceEnvs().find((service) => service.name === 'ws');
    assert.equal(raised.env.WS_PER_IP_MAX_CONNECTIONS, '1000');
    assert.equal(raised.env.WS_PER_IP_STORMS_BEFORE_BAN, profile.WS_PER_IP_STORMS_BEFORE_BAN.value);
    assert.equal(raised.env.WS_MAX_CONNECTIONS, profile.WS_MAX_CONNECTIONS.value);
  } finally {
    delete process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS;
  }
  for (const bad of ['0', '-1', '1.5', '10001', 'lots']) assert.throws(() => wsPerIpCeiling(bad), /LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS/);
  console.log('local-test-stack: LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS raises only the per-address cap, and refuses a bad value');
}

// The token process carries the TEST proposer rule and proposal limit from the token profile, verbatim, so a governance
// journey meets the rule instead of the unset refusal.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const token = localTestServiceEnvs().find((service) => service.name === 'token');
  const profile = loadProfile().values;
  for (const name of ['TOKEN_PROPOSER_RULE', 'TOKEN_PROPOSAL_LIMIT', 'EMISSIONS_EPOCH_MS']) {
    assert.equal(profile[name]?.service, 'token', `${name} is not in the token profile`);
    assert.equal(token.env[name], profile[name].value, `token env ${name} differs from the token profile`);
  }
  // LOCAL_STACK_TOKEN_PROPOSER_RULE=off leaves the rule blank, so a journey can restart the lane to show its refusal.
  process.env.LOCAL_STACK_TOKEN_PROPOSER_RULE = 'off';
  try {
    const blank = localTestServiceEnvs().find((service) => service.name === 'token');
    assert.equal('TOKEN_PROPOSER_RULE' in blank.env, false, 'the off switch must leave TOKEN_PROPOSER_RULE unset');
    assert.equal(blank.env.TOKEN_PROPOSAL_LIMIT, profile.TOKEN_PROPOSAL_LIMIT.value);
  } finally {
    delete process.env.LOCAL_STACK_TOKEN_PROPOSER_RULE;
  }
  console.log('local-test-stack: token governance TEST values come from the token profile');
}

// LOCAL_STACK_TRADE_COPY_JURISDICTION=blank leaves only the TEST copy country list blank, so J-copy-bots-otc-01 #5 can
// restart trade to show every follow refused; every other trade value stays as the profile sets it.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const profile = loadProfile().values;
  const before = process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION;
  try {
    delete process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION;
    const set = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(set.TRADE_COPY_JURISDICTION_LAW, profile.TRADE_COPY_JURISDICTION_LAW.value);
    process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION = 'blank';
    const blank = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(blank.TRADE_COPY_JURISDICTION_LAW, '', 'the blank switch must leave the copy country list blank');
    assert.deepEqual(
      { ...blank, TRADE_COPY_JURISDICTION_LAW: set.TRADE_COPY_JURISDICTION_LAW },
      set,
      'the blank switch must change nothing else in trade',
    );
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION;
    else process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION = before;
  }
  console.log('local-test-stack: the copy country list blank switch blanks only TRADE_COPY_JURISDICTION_LAW');
}

// The desk's outside sources (coin facts, headlines, option quotes) are read on the beta's stack alone: a journeys' or
// builder's stack, and a CI run on the live test network (hl-venue-daily.yml), leave each blank, so its read refuses by
// name and reaches no outside site.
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
    // The daily venue run sets the live test network switch alone (hl-venue-daily.yml).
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

// LOCAL_STACK_TEST_MARKETS=off (the beta's stack) keeps the journeys' TEST listings off svc-trade's board (#10599):
// only TRADE_FUTURES_TEST_SEED turns false; unset, the journeys' stack lists them as before.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const before = process.env.LOCAL_STACK_TEST_MARKETS;
  try {
    delete process.env.LOCAL_STACK_TEST_MARKETS;
    const set = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(set.TRADE_FUTURES_TEST_SEED, 'true', 'the journeys see the TEST listings');
    process.env.LOCAL_STACK_TEST_MARKETS = 'off';
    const off = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(off.TRADE_FUTURES_TEST_SEED, 'false', 'the off switch must keep the TEST listings off the board');
    assert.deepEqual({ ...off, TRADE_FUTURES_TEST_SEED: 'true' }, set, 'the off switch must change nothing else in trade');
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_TEST_MARKETS;
    else process.env.LOCAL_STACK_TEST_MARKETS = before;
  }
  console.log('local-test-stack: the TEST markets off switch turns off only TRADE_FUTURES_TEST_SEED');
}

// LOCAL_STACK_TRADE_COPY_LEAD_BALANCE=blank leaves only the TEST least venue balance to lead blank, so
// J-copy-bots-otc-04 #1 can restart trade to show an application refused naming the threshold.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const profile = loadProfile().values;
  const before = process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE;
  try {
    delete process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE;
    const set = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(set.TRADE_COPY_LEAD_MIN_VENUE_USDC, profile.TRADE_COPY_LEAD_MIN_VENUE_USDC.value);
    process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE = 'blank';
    const blank = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(blank.TRADE_COPY_LEAD_MIN_VENUE_USDC, '', 'the blank switch must leave the least venue balance to lead blank');
    assert.deepEqual(
      { ...blank, TRADE_COPY_LEAD_MIN_VENUE_USDC: set.TRADE_COPY_LEAD_MIN_VENUE_USDC },
      set,
      'the blank switch must change nothing else in trade',
    );
    // A decimal sets the least venue balance (the lead equity minimum too), so J-copy-bots-otc-04 #7 can refuse a lead.
    process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE = '1000000';
    const raised = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(raised.TRADE_COPY_LEAD_MIN_VENUE_USDC, '1000000', 'a decimal switch must set the least venue balance to lead');
    assert.deepEqual({ ...raised, TRADE_COPY_LEAD_MIN_VENUE_USDC: set.TRADE_COPY_LEAD_MIN_VENUE_USDC }, set, 'and change nothing else');
    process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE = 'lots';
    const junk = localTestServiceEnvs().find((service) => service.name === 'trade').env;
    assert.equal(junk.TRADE_COPY_LEAD_MIN_VENUE_USDC, set.TRADE_COPY_LEAD_MIN_VENUE_USDC, 'anything else keeps the TEST value');
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE;
    else process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE = before;
  }
  console.log('local-test-stack: the lead balance blank switch blanks only TRADE_COPY_LEAD_MIN_VENUE_USDC');
}

// The agents process routes the TEST Coach task on the stand-in engine at the profile's TEST route, verbatim, and
// LOCAL_STACK_AGENTS_COACH_ROUTE=off drops only that route, so a journey can restart the lane to show "no Coach model".
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const profile = loadProfile().values;
  const coachRoute = JSON.parse(profile.AGENTS_COACH_ROUTE.value);
  const baseRoutes = JSON.parse(profile.AGENTS_ROUTING_TABLE.value).routes;
  assert.equal(profile.AGENTS_COACH_ROUTE.service, 'agents');
  assert.equal(coachRoute.task, 'coach.answer');
  assert.deepEqual(coachRoute.price, { inputPerMillion: '0', outputPerMillion: '0' }, 'the TEST Coach route bills 0');
  const routesOf = () => JSON.parse(localTestServiceEnvs().find((service) => service.name === 'agents').env.AGENTS_ROUTING_TABLE).routes;
  assert.deepEqual(routesOf(), [...baseRoutes, coachRoute]);
  process.env.LOCAL_STACK_AGENTS_COACH_ROUTE = 'off';
  try {
    assert.deepEqual(routesOf(), baseRoutes, 'the off switch must drop the Coach route and keep every other route');
  } finally {
    delete process.env.LOCAL_STACK_AGENTS_COACH_ROUTE;
  }
  console.log('local-test-stack: agents TEST Coach route comes from the agents profile, and its off switch drops it');
}

// The capital monitor's TEST venues answer on this stack with the ops profile's TEST builder account, and
// LOCAL_STACK_OPS_TEST_VENUE_READ=off switches them down (every venue read fails) without blanking the account.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const account = loadProfile().values.OPS_TEST_VENUE_BUILDER_ACCOUNT;
  assert.equal(account.service, 'ops');
  assert.match(account.value, /^TEST-/);
  const opsEnv = () => localTestServiceEnvs().find((service) => service.name === 'ops').env;
  assert.equal(opsEnv().OPS_TEST_VENUE, 'test');
  assert.equal(opsEnv().OPS_TEST_VENUE_BUILDER_ACCOUNT, account.value);
  const before = process.env.LOCAL_STACK_OPS_TEST_VENUE_READ;
  process.env.LOCAL_STACK_OPS_TEST_VENUE_READ = 'off';
  try {
    assert.equal(opsEnv().OPS_TEST_VENUE, 'down');
    assert.equal(opsEnv().OPS_TEST_VENUE_BUILDER_ACCOUNT, account.value);
  } finally {
    if (before === undefined) delete process.env.LOCAL_STACK_OPS_TEST_VENUE_READ;
    else process.env.LOCAL_STACK_OPS_TEST_VENUE_READ = before;
  }
  console.log('local-test-stack: ops TEST venues answer with the profile builder account, and the read switch takes them down');
}

// The global-send stand-in is chosen on this stack only, and its TEST catalogue and send-field rules come from the bank
// profile verbatim, so no corridor, rate or reference length is typed anywhere else.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { loadProfile } = await import('./owner-settings.mjs');
  const bank = localTestServiceEnvs().find((service) => service.name === 'bank');
  const profile = loadProfile().values;
  assert.equal(bank.env.BANK_GLOBAL_PARTNER, 'global-sim');
  assert.equal(bank.env.BANK_ONRAMP_RATES, 'ramp-sim');
  assert.equal(bank.env.BANK_TEST_PARTNER, 'test');
  assert.equal(bank.env.BANK_PAYOUT_PARTNER, 'payout-sim');
  assert.equal(bank.env.BANK_ONRAMP_PARTNER, 'payin-sim');
  // The pay-in stand-in's page is svc-bank's own address, and it sends the payer back to the customer app's add-money room.
  assert.match(bank.env.BANK_PAYIN_SIM_PAGE_URL, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.match(bank.env.BANK_PAYIN_SIM_RETURN_URL, /^http:\/\/127\.0\.0\.1:\d+\/bank\/ramps\/new$/);
  assert.match(bank.env.BANK_PAYOUT_SIM_RECORDS_DIR, /\/test-rail-records$/);
  assert.equal(bank.env.BANK_DD_SCHEME, 'dd-sim');
  for (const name of [
    'BANK_GLOBAL_SIM_JSON',
    'BANK_ONRAMP_SIM_JSON',
    'BANK_PAYIN_SIM_JSON',
    'BANK_PAYOUT_SIM_JSON',
    'BANK_DD_SIM_JSON',
    'BANK_SEND_FIELD_RULES_JSON',
    'BANK_PAYEE_COOLING_HOURS',
    'BANK_GLOBAL_HOLD_CANCEL_HOURS',
    'BANK_GLOBAL_REFUND_FEE',
  ]) {
    assert.equal(profile[name]?.service, 'bank', `${name} is not in the bank profile`);
    assert.equal(bank.env[name], profile[name].value, `bank env ${name} differs from the bank profile`);
  }
  assert.match(JSON.parse(profile.BANK_GLOBAL_SIM_JSON.value).label, /^TEST\b/);
  assert.match(JSON.parse(profile.BANK_PAYIN_SIM_JSON.value).label, /^TEST\b/);
  console.log('local-test-stack: the global-send stand-in and its TEST catalogue come from the bank profile');
}

function fundWith(home, args = ['someone@example.invalid', 'USDT', '1000']) {
  return spawnSync(process.execPath, [script, 'fund', ...args], { env: homeEnv(home), encoding: 'utf8' });
}

const home = mkdtempSync(join(tmpdir(), 'local-test-stack-test-'));
const state = join(home, '.intafaced', 'local-test-stack');
try {
  // 1. No marker: refuses before reading anything else.
  let r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /refusing: marker .* not found/);

  // 2. A marker that is not a local test stack marker.
  mkdirSync(state, { recursive: true });
  writeFileSync(join(state, 'secrets.json'), JSON.stringify({ pgService: 'x' }));
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'something-else', ports: { postgres: 15460 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /not a local test stack marker/);

  // 3. A hand-edited marker that names another database port (e.g. a shared 5432) is refused.
  //    The real containment is structural: the stack's addresses are fixed to 127.0.0.1:15460
  //    (Postgres) and :14501 (ledger) in the script, and fund also requires our own ledger process.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { postgres: 5432 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /database is not 127\.0\.0\.1 on the local test stack port/);

  // 4. Correct marker, but this stack's own Postgres is not running.
  writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind: 'intafaced-local-test-stack', ports: { postgres: 15460 } }));
  r = fundWith(home);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /local stack Postgres is not running/);

  // 5. Money amounts must be plain decimal strings.
  for (const bad of ['1e3', '12.5.1', '-5', '0x10']) {
    r = fundWith(home, ['someone@example.invalid', 'USDT', bad]);
    assert.equal(r.status, 2, `${bad}: ${r.stderr}`);
  }

  // 6. Custody off (OWNER 226, OWNER 288): when the stack's svc-ledger was started with LEDGER_CUSTODY_LAYER off (its
  //    process record), a deposit to a person's account refuses typed, exit 3, before anything is read or posted, not
  //    as the ledger's raw 412. `house` is INTAFACED's own inventory and goes on to the next check. `custody` says off.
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
  // A ledger record with the switch on, or with none (started before the stack recorded it), funds as before.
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

// 6. The script never writes a sanctions value of its own: every assignment of the two
// screening variables comes from the caller's environment or the machine-local file.
// The per-service env files are part of the script for these checks.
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

// The identity process takes its founder pair from the local test vault helper.
// The Docker founder files are not named here.
assert.match(source, /founderIdentityEnv\(/);
assert.equal(source.includes('.env.founder-secrets.local'), false);
assert.equal(source.includes('.env.founder.local'), false);
assert.equal(source.includes('local_nitro'), false);
assert.equal(source.includes('local_phantom'), false);

console.log('local-test-stack: 6 refusal checks passed');

// Matching reads order:<id> holds read-only from the ledger at boot. Without LEDGER_URL a
// journal with resting orders boots closed (matching.hold_check_unwired). Ledger already starts
// before matching; this only pins the env the matching process is given.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const envs = localTestServiceEnvs();
  const ledger = envs.find((service) => service.name === 'ledger');
  const matching = envs.find((service) => service.name === 'matching');
  assert.ok(matching, 'matching service missing');
  assert.equal(
    matching.env.LEDGER_URL,
    `http://${ledger.env.HTTP_HOST}:${ledger.env.HTTP_PORT}`,
    "matching env must contain LEDGER_URL: urlOf('ledger')",
  );
  console.log('local-test-stack: matching ledger hold wiring check passed');
}

// 7. Every Edge upstream, and every module the Customer app calls, points at a service this
// stack starts or is listed as intentionally absent with a reason. `plan` changes nothing.
const repo = resolve(here, '..', '..');
const planHome = mkdtempSync(join(tmpdir(), 'local-test-stack-plan-'));
try {
  const r = spawnSync(process.execPath, [script, 'plan', '--json'], { env: homeEnv(planHome), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(join(planHome, '.intafaced')), false, 'plan must not create the state directory');
  assert.equal(/x{32}/.test(r.stdout), false, 'plan output must not carry any secret value');
  const plan = JSON.parse(r.stdout);

  const names = plan.services.map((x) => x.name);
  assert.equal(new Set(names).size, names.length, 'duplicate service names');
  assert.equal(new Set(plan.services.map((x) => x.port)).size, names.length, 'two services share a port');
  for (const sv of plan.services) {
    assert.equal(sv.url, `http://127.0.0.1:${sv.port}`, `${sv.name} must bind loopback`);
    if (sv.rust) {
      // A Rust service (svc-tax, svc-academy) runs its binary, which the stack builds from its crate (ensureRustBinaries).
      assert.equal(existsSync(join(repo, 'crates', `svc-${sv.name}`, 'Cargo.toml')), true, `no crates/svc-${sv.name}/Cargo.toml`);
      continue;
    }
    assert.equal(existsSync(join(repo, 'services', `svc-${sv.name}`, 'src', 'index.ts')), true, `no services/svc-${sv.name}`);
    assert.equal(plan.backendPackages.includes(`svc-${sv.name}`), true, `svc-${sv.name} is started but never built`);
  }
  for (const schema of plan.schemas) {
    // A service owns each schema (svc-mining-pool owns mining_pool), and has the migrate script the stack runs
    // (`pnpm --filter <service> db:migrate`), pointing at a file that exists (svc-ops keeps it in src/db).
    const owner = plan.services.find((x) => x.schema === schema);
    assert.ok(owner, `schema ${schema} has no service`);
    if (owner.rust) {
      // A Rust service applies its own migrations (`svc-<name> migrate`) from the SQL files in its crate.
      const dir = join(repo, 'crates', `svc-${owner.name}`, 'migrations');
      assert.ok(existsSync(dir) && readdirSync(dir).some((f) => f.endsWith('.sql')), `crates/svc-${owner.name} has no migrations`);
      continue;
    }
    const dir = join(repo, 'services', `svc-${owner.name}`);
    const migrate = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts?.['db:migrate'] ?? '';
    const file = /^(?:tsx|node) (\S+\.(?:ts|mjs))$/.exec(migrate)?.[1];
    assert.ok(file, `svc-${owner.name} has no db:migrate script that runs one file`);
    assert.equal(existsSync(join(dir, file)), true, `svc-${owner.name} db:migrate names a missing file ${file}`);
  }
  assert.equal(names.at(-1), 'edge', 'Edge starts last');

  // Edge's route table, as svc-edge exports it (UPSTREAMS): each /api/<module> prefix and the env var naming its upstream.
  const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
  const upstreams = UPSTREAMS.filter((u) => /^\/api\/[a-z0-9]+$/.test(u.prefix)).map((u) => ({
    prefix: u.prefix.slice('/api/'.length),
    envVar: u.envVar,
  }));
  assert.ok(upstreams.length >= 20, `could not read the Edge route table (${upstreams.length} rows)`);
  const reachable = (envVar) => {
    const u = plan.edgeUpstreams[envVar];
    if (!u) return null;
    if (u.service) {
      // MINING_POOL_URL -> mining-pool: the env name's underscores are the service name's hyphens.
      assert.equal(
        u.service,
        envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-'),
        `${envVar} points at the wrong service (${u.service})`,
      );
    }
    if (u.service) return names.includes(u.service) && u.url === plan.services.find((x) => x.name === u.service).url ? 'started' : 'broken';
    return u.absentReason && u.absentReason.length > 20 ? 'absent' : 'broken';
  };
  for (const { prefix, envVar } of upstreams) {
    assert.ok(
      reachable(envVar) && reachable(envVar) !== 'broken',
      `Edge ${envVar} (/api/${prefix}) is neither a started service nor listed absent with a reason`,
    );
  }

  // Modules the Customer app calls (literal names in api.query/mutate/plain/rest-free helpers and /api/<module> paths).
  const walk = (dir) =>
    readdirSync(dir).flatMap((f) => {
      const full = join(dir, f);
      if (statSync(full).isDirectory()) return f === 'vendor' || f === 'node_modules' ? [] : walk(full);
      return /\.(ts|tsx)$/.test(f) && !/\.(test|pw|spec)\./.test(f) ? [full] : [];
    });
  // A call by its record (`api.call(P2P_DISPUTES_OPEN, …)`, `callAs(api, RECORD, …)`) names no module in its text: the
  // record carries it. Each published record is known by the name the call-records codemod gives it, with its module.
  const { recordName } = await import('../codemod/call-records/index.mjs');
  const recordModule = new Map();
  const published = join(repo, 'packages', 'contracts', 'procedures');
  for (const f of readdirSync(published).filter((x) => x.endsWith('.schema.json'))) {
    const { procedures } = JSON.parse(readFileSync(join(published, f), 'utf8'));
    for (const r of Object.values(procedures)) if (r.module && r.path) recordModule.set(recordName(r.module, r.path), r.module);
  }
  assert.ok(recordModule.size >= 100, `could not read contracts' published records (${recordModule.size})`);
  const used = new Set();
  for (const f of walk(join(repo, 'apps', 'customer', 'src'))) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\b(?:query|mutate|plain)\(\s*'([a-z0-9]+)'/g)) used.add(m[1]);
    for (const m of src.matchAll(/'\/api\/([a-z0-9]+)/g)) used.add(m[1]);
    // A record passed as an argument, imports and `typeof` reads left out: those call nothing.
    const code = src.replace(/^import [^;]*?;/gm, '');
    for (const m of code.matchAll(/(?<!typeof\s*)[(,]\s*([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)\b/g)) {
      const module = recordModule.get(m[1]);
      if (module) used.add(module);
    }
  }
  used.delete('v1'); // public exchange REST, served by svc-trade
  used.add('trade');
  used.delete('ledger'); // /api/ledger is deliberately not routed (a string in a comment/refusal)
  used.delete('v2');
  // /api/edge/* is no upstream: svc-edge answers it itself (the rate-limit doors, J-developer-06). Exempt only while
  // svc-edge really serves that door, so a customer call to a missing edge path still fails here. The routes its shipped
  // entrypoint registers, booted as a process, are svc-edge's wire-replay record (its wire-replay.test.ts holds the
  // record equal to what the process registers).
  const edgeServes = JSON.parse(readFileSync(join(repo, 'services', 'svc-edge', 'src', 'wire-replay.golden', 'routes.json'), 'utf8'));
  assert.ok(edgeServes.length >= 20, `could not read svc-edge's recorded routes (${edgeServes.length})`);
  if (['GET /api/edge/rate-limits/costs', 'GET /api/edge/rate-limits/keys/:keyId/usage'].every((r) => edgeServes.includes(r))) {
    used.delete('edge');
  }
  assert.ok(used.size >= 12, `found only ${used.size} Customer modules: ${[...used]}`);
  const unmapped = [...used].filter((m) => !upstreams.some((u) => u.prefix === m));
  assert.deepEqual(unmapped, [], `Customer calls modules Edge has no route for: ${unmapped}`);
  const absentButUsed = [];
  for (const m of used) {
    const envVar = upstreams.find((u) => u.prefix === m).envVar;
    const state = reachable(envVar);
    assert.equal(state === 'started' || state === 'absent', true, `Customer module ${m} (${envVar}) has no started service`);
    if (state === 'absent') absentButUsed.push(m);
  }
  // Every module the Customer app calls is started: protocol (J-dex-protocol-01), mining (svc-mining-pool binds HTTP_HOST
  // since #5907), indexer since the explorer pages (#6645, local-stack-services/indexer.mjs), and dex since the wallet
  // orders room (J-dex-protocol-10, local-stack-services/dex.mjs).
  assert.deepEqual([...absentButUsed].sort(), [], `unexpected Customer modules without a service: ${absentButUsed}`);
} finally {
  rmSync(planHome, { recursive: true, force: true });
}
console.log('local-test-stack: edge upstream coverage checks passed');

// 8. Customer folder override (LOCAL_STACK_CUSTOMER_DIST / `customer-dist`): validated, saved with mode 600,
// shown in plan/status, and it stops ensureBuilt from building the Customer app. Nothing here starts a server.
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
  const noIndex = join(distHome, 'empty');
  mkdirSync(noIndex);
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

  // Refusals: relative, missing, no index.html, outside $HOME (also through a symlink). Nothing is saved.
  for (const [arg, re] of [
    ['review/dist', /absolute path/],
    [join(distHome, 'nope'), /does not exist/],
    [noIndex, /no index\.html/],
    [outside, /not inside your home folder/],
    [join(distHome, 'sneaky'), /not inside your home folder/],
    [join(distHome, 'review', 'dist', 'index.html'), /is not a folder/],
    [sourceDir, /contains package\.json/],
    [hiddenDir, /hidden folder \(\.intafaced\)/],
    [dotParent, /hidden folder \(\.ssh\)/],
  ]) {
    const r = run(['customer-dist', arg]);
    assert.equal(r.status, 1, `${arg}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, re, arg);
    assert.equal(existsSync(saved), false, `${arg}: must not be saved`);
  }

  // Without an override the Customer app is built as before.
  let plan = JSON.parse(run(['plan', '--json']).stdout);
  assert.equal(plan.customer.source, 'own');
  assert.equal(plan.customer.wouldBuild, true, 'no override: ensureBuilt builds the Customer app');

  // `pnpm local:stack customer-dist <path>` goes through `start`; it saves the choice at mode 600.
  let r = run(['start', 'customer-dist', good]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(statSync(saved).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(saved, 'utf8')).path, realpathSync(good));
  plan = JSON.parse(run(['plan', '--json']).stdout);
  assert.equal(plan.customer.source, 'saved');
  assert.equal(plan.customer.dir, realpathSync(good));
  assert.equal(plan.customer.wouldBuild, false, 'override: ensureBuilt must not build the Customer app');
  assert.match(run(['customer-dist']).stdout, /override, saved by "customer-dist"; never rebuilt or overwritten/);
  assert.match(run(['status']).stdout, /customer app: .*review.*dist/);

  // A stamp from a build that skipped the Customer app cannot vouch for the checkout's own dist.
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const stampFile = join(distHome, '.intafaced', 'local-test-stack', 'build-stamp.json');
  writeFileSync(stampFile, JSON.stringify({ head, builtAt: 'x', customerBuilt: false }));
  plan = JSON.parse(run(['plan', '--json']).stdout);
  assert.equal(plan.customer.wouldBuild, false, 'override stays in force with a skipped-customer stamp');

  // Live check on a throwaway port (never 3210): symlink escapes and dotfiles are 404, normal files are served.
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
          return { status: res.status, text: await res.text() };
        } catch {
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      throw new Error('throwaway server did not answer');
    };
    assert.equal((await get('/app.js')).text, 'console.log(1)');
    assert.match((await get('/some/route')).text, /redesign/, 'unknown route falls back to the override index.html');
    for (const bad of ['/leak.txt', '/leakdir/passwd.txt', '/.env', '/.git/config']) {
      const res = await get(bad);
      assert.equal(res.status, 404, bad);
      assert.equal(res.text.includes('secret'), false, bad);
    }
    // Traversal never reaches a file outside the folder: it only gets the app shell.
    assert.match((await get('/%2e%2e/%2e%2e/etc/hosts')).text, /redesign/);
    // Clearing takes effect on the next request, with no restart.
    run(['customer-dist', '--clear']);
    assert.doesNotMatch((await get('/')).text, /redesign/);
    run(['customer-dist', good]);
    assert.match((await get('/')).text, /redesign/);
  } finally {
    server.kill('SIGTERM');
  }

  // The shell variable beats the saved choice; a bad one is reported, never silently ignored.
  const other = join(distHome, 'other');
  mkdirSync(other);
  writeFileSync(join(other, 'index.html'), '<html></html>');
  plan = JSON.parse(run(['plan', '--json'], { LOCAL_STACK_CUSTOMER_DIST: other }).stdout);
  assert.equal(plan.customer.source, 'env');
  assert.equal(plan.customer.dir, realpathSync(other));
  plan = JSON.parse(run(['plan', '--json'], { LOCAL_STACK_CUSTOMER_DIST: 'relative' }).stdout);
  assert.match(plan.customer.error, /absolute path/);
  assert.equal(plan.customer.wouldBuild, false);

  // --clear returns to the checkout's own build, and the skipped-customer stamp forces a Customer build.
  r = run(['customer-dist', '--clear']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(existsSync(saved), false);
  plan = JSON.parse(run(['plan', '--json']).stdout);
  assert.equal(plan.customer.source, 'own');
  assert.equal(plan.customer.wouldBuild, true);
} finally {
  rmSync(distHome, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
}
// The only Customer build call is inside the `!override` guard in ensureBuilt.
assert.match(
  source,
  /if \(!override\) \{\s*say\('  build: customer app…'\);\s*runPnpm\(\['--filter', '@intafaced\/customer\.\.\.', 'build'\], 'build-customer', \{\s*VITE_TEAM_URL: TEAM_TLS_ORIGIN,\s*INTAFACED_SOURCEMAP: 'hidden',\s*(\/\/[^\n]*\s*)*\.\.\.\(betaVoltBuild\(\) \? \{ INTAFACED_BETA_VOLT_ONLY: '1' \} : \{\}\),\s*\}\);/,
);
// A Customer build made with another beta switch is stale, so the beta rebuilds it with the switch and a plain stack
// without it (#10599). A stamp from before this rule has no switch recorded: stale on the beta only.
{
  const { ownCustomerDistOk } = await import('./local-test-stack.mjs');
  const teamUrl = 'https://127.0.0.1:1';
  const built = { customerTeamUrl: teamUrl, customerPositions: true };
  const ok = (stamp, betaVolt) => ownCustomerDistOk(stamp, { indexExists: true, teamUrl, betaVolt });
  assert.equal(ok(built, false), true, 'a plain stack keeps a build from before the rule');
  assert.equal(ok(built, true), false, 'the beta rebuilds a build that has no switch recorded');
  assert.equal(ok({ ...built, customerBetaVolt: false }, true), false, 'the beta rebuilds a build made without its switch');
  assert.equal(ok({ ...built, customerBetaVolt: true }, true), true, 'the beta keeps a build made with its switch');
  assert.equal(ok({ ...built, customerBetaVolt: true }, false), false, 'a plain stack rebuilds the beta build');
  assert.equal(ownCustomerDistOk({ ...built, customerBetaVolt: true }, { indexExists: false, teamUrl, betaVolt: true }), false);
  assert.equal(ok({ ...built, customerTeamUrl: 'https://other' }, false), false, 'another Team link stays stale');
  assert.match(source, /customerBetaVolt: override \? stamp\.customerBetaVolt : betaVoltBuild\(\),/, 'each own build records its switch');
}
// Its Team link points at the console's TEST HTTPS front: the build's HTTPS-only check stays as it is (TeamDesk.tsx).
assert.match(source, /const TEAM_TLS_ORIGIN = `https:\/\/\$\{HOST\}:\$\{PORTS\['team-tls'\]\}`;/);
assert.match(source, /serveTeamTls\(\{ host: HOST, port: PORTS\['team-tls'\], target: ADMIN_ORIGIN, \.\.\.ensureTestCert\(P\.tls\) \}\)/);
assert.equal(source.split("'build-customer'").length - 1, 1, 'one place builds the Customer app');
console.log('local-test-stack: customer folder override checks passed');

// 9. The test market maker is part of `status`, and start / restart bring it back if it was running before.
{
  const mkHome = mkdtempSync(join(tmpdir(), 'local-test-stack-market-'));
  try {
    const state = join(mkHome, '.intafaced', 'local-test-stack');
    const status = () => spawnSync(process.execPath, [script, 'status'], { env: homeEnv(mkHome), encoding: 'utf8' });
    // Never started: shown, and not an error by itself.
    assert.match(status().stdout, /market-maker\s+-\s+-\s+not started/);
    // Started once, process gone: DOWN, and `status` exits non-zero so a script or a glance notices.
    mkdirSync(join(state, 'run'), { recursive: true });
    writeFileSync(
      join(state, 'run', 'processes.json'),
      JSON.stringify({ 'market-maker': { pid: 99998, startedAt: '2026-10-14T00:00:00.000Z' } }),
    );
    const down = status();
    assert.match(down.stdout, /market-maker\s+-\s+99998\s+DOWN \(was running/);
    assert.equal(down.status, 1);
  } finally {
    rmSync(mkHome, { recursive: true, force: true });
  }
  // start (and restart, which ends in start) calls ensure after the services are up; it never starts one that was never started.
  // The founder console starts after the Customer app, the invitation site, the apex site and the host check, and before
  // the market check, and stops first.
  assert.match(
    source,
    /if \(on\('customer'\) && \(!only \|\| only\.includes\('customer'\)\)\) await startCustomer\(\);\s*if \(on\('invitation'\) && \(!only \|\| only\.includes\('invitation'\)\)\) await startInvitation\(\);\s*if \(on\('apex'\) && \(!only \|\| only\.includes\('apex'\)\)\) await startApex\(\);\s*if \(!only \|\| HOST_SITES\.some\(\(name\) => only\.includes\(name\)\)\) await checkLocalTestHosts\(\);\s*if \(admin && \(!only \|\| only\.includes\('admin'\)\)\) await startAdmin\(secrets\);\s*if \(admin && \(!only \|\| only\.includes\('admin'\) \|\| only\.includes\('team-tls'\)\)\) await startTeamTls\(\);\s*ensureMarket\(\);/,
  );
  // The TEST chain (local-test-chain.mjs) stops after the services that read it (svc-protocol), before NATS. A second
  // worker (`second-worker`) stops before the services, so none outlives the database or bus it runs against. The TEST
  // market maker stops first, while Edge still runs to take its order cancels.
  assert.match(
    source,
    /const order = \[\s*\/\/[^\n]*\n\s*MAKER_RECORD,\s*'team-tls',\s*'admin',\s*'apex',\s*'invitation',\s*'customer',\s*\.\.\.serviceNames\(\)\.map\(\(name\) => `\$\{name\}-2`\),\s*\.\.\.serviceNames\(\)\.reverse\(\),\s*'chain',\s*'video-store',\s*'rail-statements',\s*'test-venue',\s*'test-venue-b',\s*'test-wallet-provider',\s*'nats',?\s*\];/,
  );
  // Its session key is canonical 32-byte base64url (apps/admin/src/lib/founder-session.ts), and it never runs in prod posture.
  {
    const { mintLocalTestSecret } = await import('./local-test-stack.mjs');
    const key = mintLocalTestSecret('adminSession');
    assert.match(key, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(key, 'base64url').length, 32);
    assert.equal(Buffer.from(key, 'base64url').toString('base64url'), key);
    assert.match(source, /s\.adminSession = mintLocalTestSecret\('adminSession'\);/);
  }
  assert.match(source, /APP_ENV: 'dev',/);
  assert.match(source, /async function cmdRestart\(\s*names,\s*\{[^}]*start = cmdStart,[^}]*\}[\s\S]*?await start\(/);
  assert.match(source, /function ensureMarket\(\) \{\n\s+const r = marketTool\('ensure'\);/);
  assert.match(source, /local-test-market\.mjs'\), cmd\]/);
  console.log('local-test-stack: market supervision checks passed');
}

// /ws: blank CUSTOMER_WS_URL names the missing upstream (the upgrade body is the same JSON, not an empty 503); set, the
// Customer server proxies /ws/* to it with the prefix stripped, HTTP and WebSocket upgrade alike.
{
  const freePort = () =>
    new Promise((ok) => {
      const probe = createServer();
      probe.listen(0, '127.0.0.1', () => {
        const address = probe.address();
        const pt = typeof address === 'object' && address ? address.port : 0;
        probe.close(() => ok(pt));
      });
    });
  const serve = async (wsUrl) => {
    const home = mkdtempSync(join(tmpdir(), 'local-test-stack-ws-'));
    const port = await freePort();
    const server = spawn(process.execPath, [script, '__serve-customer', String(port)], {
      env: homeEnv(home, { CUSTOMER_WS_URL: wsUrl }),
      stdio: 'ignore',
    });
    const get = async (path) => {
      for (let i = 0; i < 50; i++) {
        try {
          const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: { host: `127.0.0.1:${port}` } });
          return { status: res.status, text: await res.text() };
        } catch {
          await new Promise((r) => setTimeout(r, 50));
        }
      }
      throw new Error('throwaway server did not answer');
    };
    const upgrade = (path) =>
      new Promise((resolve, reject) => {
        const req = httpRequest({
          host: '127.0.0.1',
          port,
          path,
          method: 'GET',
          headers: {
            Host: `127.0.0.1:${port}`,
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
          },
        });
        // The first bytes after the 101 may already be in `head`, so read them there before waiting on the socket.
        req.on('upgrade', (res, socket, head) => {
          const done = (chunk) => {
            socket.destroy();
            resolve({ status: res.statusCode, text: chunk.toString('utf8') });
          };
          if (head.length) done(head);
          else socket.once('data', done);
        });
        req.on('response', (res) => {
          const chunks = [];
          res.on('data', (chunk) => chunks.push(chunk));
          res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.end();
      });
    const stop = () => {
      server.kill('SIGTERM');
      rmSync(home, { recursive: true, force: true });
    };
    return { get, upgrade, stop };
  };

  const blank = await serve('');
  try {
    const http = await blank.get('/ws/stream');
    assert.equal(http.status, 503);
    const body = JSON.parse(http.text);
    assert.equal(body.code, 'ws.upstream_unset');
    assert.equal(body.key, 'CUSTOMER_WS_URL');
    assert.match(body.message, /CUSTOMER_WS_URL is not wired/);
    const upgrade = await blank.upgrade('/ws/stream');
    assert.equal(upgrade.status, 503);
    assert.equal(upgrade.text.length > 0, true);
    const upgradeBody = JSON.parse(upgrade.text);
    assert.equal(upgradeBody.key, 'CUSTOMER_WS_URL');
    assert.equal(upgradeBody.code, 'ws.upstream_unset');
    console.log('local-test-stack: blank /ws refusal names CUSTOMER_WS_URL');
  } finally {
    blank.stop();
  }

  // A stand-in upstream that answers each request with the path it saw, and upgrades /stream by writing one frame-free line.
  const seen = [];
  const upstream = createHttpServer((req, res) => {
    seen.push(req.url);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ path: req.url }));
  });
  upstream.on('upgrade', (req, socket) => {
    seen.push(`upgrade ${req.url}`);
    if (req.url.endsWith('&channel=chunked')) {
      socket.end(
        'HTTP/1.1 400 Bad Request\r\nConnection: close\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nbad\r\n8\r\n chunked\r\n0\r\n\r\n',
      );
      return;
    }
    if (req.url !== '/stream?market=BTC-USDT') {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 11\r\n\r\nbad channel');
      return;
    }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    socket.write(`hello ${req.url}`);
  });
  await new Promise((ok) => upstream.listen(0, '127.0.0.1', ok));
  const wired = await serve(`http://127.0.0.1:${upstream.address().port}`);
  try {
    const http = await wired.get('/ws/streams');
    assert.equal(http.status, 200);
    assert.deepEqual(JSON.parse(http.text), { path: '/streams' });
    const upgraded = await wired.upgrade('/ws/stream?market=BTC-USDT');
    assert.deepEqual(upgraded, { status: 101, text: 'hello /stream?market=BTC-USDT' });
    const refused = await wired.upgrade('/ws/stream?market=BTC-USDT&channel=balance');
    assert.deepEqual(refused, { status: 400, text: 'bad channel' });
    // A chunked refusal reaches the client whole, not as a chunked frame Node has already undone.
    const chunked = await wired.upgrade('/ws/stream?market=BTC-USDT&channel=chunked');
    assert.deepEqual(chunked, { status: 400, text: 'bad chunked' });
    assert.deepEqual(seen, [
      '/streams',
      'upgrade /stream?market=BTC-USDT',
      'upgrade /stream?market=BTC-USDT&channel=balance',
      'upgrade /stream?market=BTC-USDT&channel=chunked',
    ]);
    console.log('local-test-stack: wired /ws proxies HTTP and upgrades with the prefix stripped');
  } finally {
    wired.stop();
    upstream.close();
  }
}

// The /api/ proxy passes an API client's own request signature to Edge, as nginx does (the copied MCP setup signs
// through the Customer origin, #14869), and still drops every other x-intafaced- or x-service- header.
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

// The /api/ proxy keeps the status badge's own cache life, as nginx does, and stays no-store everywhere else.
{
  const { apiCacheControl } = await import('./local-test-stack.mjs');
  assert.equal(apiCacheControl('/api/notify/status/badge.svg', 'public, max-age=120'), 'public, max-age=120');
  assert.equal(apiCacheControl('/api/notify/status/badge.svg', 'no-cache, max-age=0'), 'no-cache, max-age=0');
  assert.equal(apiCacheControl('/api/notify/status/badge.svg', undefined), 'no-store');
  assert.equal(apiCacheControl('/api/notify/status/badge.svg', ''), 'no-store');
  for (const path of [
    '/api/notify/trpc/statusPage.badge',
    '/api/notify/status/badge.svg/',
    '/api/notify/status/badge.svgx',
    '/api/trade/trpc/orders.list',
  ]) {
    assert.equal(apiCacheControl(path, 'public, max-age=120'), 'no-store', path);
  }
}

// The Customer site carries the production security headers, and the browser's CSP reports are recorded and fail the run.
{
  const { customerSecurityHeaders, cspReportRows } = await import('./local-test-stack.mjs');
  const headers = customerSecurityHeaders();
  assert.match(headers['Content-Security-Policy'], /^default-src 'self'; script-src 'self';/);
  assert.match(headers['Content-Security-Policy'], /font-src 'self';/);
  assert.match(
    headers['Content-Security-Policy'],
    /media-src 'self' blob: http:\/\/127\.0\.0\.1:\d+;/,
    'the TEST video store stands in for the storage origin',
  );
  assert.match(
    headers['Content-Security-Policy'],
    /connect-src 'self' http:\/\/localhost:14500 https:\/\/api\.turnkey\.com;/,
    'the TEST sandbox address stands in for the sandbox API origin; the wallet provider is the fixed one (#10853)',
  );
  // On the live test network the desk reads the person's own wallet from their browser; only that origin is added.
  assert.match(
    customerSecurityHeaders({ LOCAL_STACK_USER_VENUE: 'hl-testnet' })['Content-Security-Policy'],
    /connect-src 'self' http:\/\/localhost:14500 https:\/\/api\.hyperliquid-testnet\.xyz https:\/\/api\.turnkey\.com;/,
  );
  for (const venue of ['hl-recorded', 'on', undefined])
    assert.doesNotMatch(
      customerSecurityHeaders({ LOCAL_STACK_USER_VENUE: venue })['Content-Security-Policy'],
      /hyperliquid/,
      String(venue),
    );
  assert.match(headers['Content-Security-Policy'], /; report-uri \/__csp-report$/);
  assert.equal(headers['X-Frame-Options'], 'DENY');
  const legacy = cspReportRows(
    JSON.stringify({
      'csp-report': {
        'effective-directive': 'script-src-elem',
        'blocked-uri': 'inline',
        'document-uri': 'http://127.0.0.1:3210/home?x=1',
        'line-number': 3,
      },
    }),
    't',
  );
  assert.deepEqual(legacy, [
    { at: 't', directive: 'script-src-elem', blocked: 'inline', page: 'http://127.0.0.1:3210/home', source: '', line: 3, sample: '' },
  ]);
  const modern = cspReportRows(
    JSON.stringify([
      {
        type: 'csp-violation',
        body: { effectiveDirective: 'font-src', blockedURL: 'https://fonts.example/x.woff2', documentURL: 'http://127.0.0.1:3210/' },
      },
    ]),
    't',
  );
  assert.equal(modern[0].directive, 'font-src');
  assert.deepEqual(cspReportRows('not json'), []);

  const home = mkdtempSync(join(tmpdir(), 'local-test-stack-csp-'));
  const port = await new Promise((ok) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port: pt } = probe.address();
      probe.close(() => ok(pt));
    });
  });
  // LOCAL_STACK_STATE would point the throwaway server at a running stack's record: send it to the temp folder.
  const env = { ...process.env, HOME: home, LOCAL_STACK_STATE: join(home, 'state') };
  const server = spawn(process.execPath, [script, '__serve-customer', String(port)], {
    env,
    stdio: 'ignore',
  });
  const report = (args) => spawnSync(process.execPath, [script, 'csp-report', ...args], { env, encoding: 'utf8' });
  try {
    let res;
    for (let i = 0; i < 50 && !res; i++) {
      try {
        res = await fetch(`http://127.0.0.1:${port}/some/room`);
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    assert.ok(res, 'throwaway server answered');
    assert.match(
      res.headers.get('content-security-policy') ?? '',
      /script-src 'self'/,
      'the app shell carries the CSP, even with no build',
    );
    assert.equal(report(['--fail']).status, 0, 'no violations yet');
    const posted = await fetch(`http://127.0.0.1:${port}/__csp-report`, {
      method: 'POST',
      headers: { 'content-type': 'application/csp-report' },
      body: JSON.stringify({
        'csp-report': { 'effective-directive': 'script-src-elem', 'blocked-uri': 'inline', 'document-uri': `http://127.0.0.1:${port}/` },
      }),
    });
    assert.equal(posted.status, 204);
    const red = report(['--fail']);
    assert.equal(red.status, 1, 'a recorded violation fails the run');
    assert.match(red.stdout, /script-src-elem blocked inline/);
    assert.equal(report(['--clear']).status, 0);
    assert.equal(report(['--fail']).status, 0, 'cleared');
    console.log('local-test-stack: real CSP served, violations recorded and failing');
  } finally {
    server.kill('SIGTERM');
    rmSync(home, { recursive: true, force: true });
  }
}

// A build stamp vouches only for the checkout that made it, at source no commit has changed since, with the same
// uncommitted edits (B16, 30 Oct: a branch change and a shared state folder kept an older build "up to date"). A running
// service or console started on an older build is restarted onto the new one.
{
  const { buildStillFresh, onCurrentBuild } = await import('./local-test-stack.mjs');
  const same = () => true;
  const stamp = { stampRepo: '/w/a', stampHead: 'h1', stampEdits: '' };
  assert.equal(buildStillFresh(stamp, { repo: '/w/a', head: 'h1', edits: '' }, same), true);
  assert.equal(buildStillFresh(stamp, { repo: '/w/b', head: 'h1', edits: '' }, same), false, 'another worktree is not this build');
  assert.equal(buildStillFresh(stamp, { repo: '/w/a', head: 'h1', edits: 'e1' }, same), false, 'new uncommitted edits rebuild');
  assert.equal(
    buildStillFresh({ ...stamp, stampEdits: 'e1' }, { repo: '/w/a', head: 'h1', edits: '' }, same),
    false,
    'reverted edits rebuild',
  );
  assert.equal(
    buildStillFresh(stamp, { repo: '/w/a', head: 'h2', edits: '' }, () => false),
    false,
    'a source commit rebuilds',
  );
  assert.equal(
    buildStillFresh(stamp, { repo: '/w/a', head: 'h2', edits: '' }, (a, b) => a === 'h1' && b === 'h2'),
    true,
    'a tooling-only commit does not',
  );
  assert.equal(buildStillFresh({ stampHead: 'h1' }, { repo: '/w/a', head: 'h1', edits: '' }, same), false, 'an older stamp builds once');

  // #11041: a commit that changes only a service's start settings (tooling/scripts/local-stack-services/, #11230's
  // once-a-minute sweep on the beta) moved no backend source, so the long-lived beta kept svc-trade on its old settings.
  // A move there gives the services a new build id, which restarts them onto the new settings; tooling and docs elsewhere don't.
  {
    const { serviceSettingsMoved } = await import('./local-test-stack.mjs');
    const repo = mkdtempSync(join(tmpdir(), 'settings-moved-'));
    const git = (...args) => {
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: repo, encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      return r.stdout.trim();
    };
    const commit = (file, text) => {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), text);
      git('add', '-A');
      git('commit', '-qm', file);
      return git('rev-parse', 'HEAD');
    };
    try {
      git('init', '-q');
      const c1 = commit('tooling/scripts/local-stack-services/trade.mjs', "export default () => ({ SWEEP: '3000' });\n");
      const c2 = commit('tooling/scripts/local-stack-services/trade.mjs', "export default () => ({ SWEEP: '60000' });\n");
      const c3 = commit('docs/notes.md', 'a note\n');
      const stampAt = (head) => ({ repo, head, settingsEdits: '' });
      const now = (head) => ({ repo, head, edits: '' });
      assert.equal(serviceSettingsMoved(stampAt(c1), now(c2)), true, "a service's settings changed: its services restart");
      assert.equal(serviceSettingsMoved(stampAt(c2), now(c3)), false, 'a docs-only move restarts nothing');
      assert.equal(serviceSettingsMoved(stampAt(c2), now(c2)), false, 'the same commit restarts nothing');
      assert.equal(serviceSettingsMoved(stampAt(c2), { ...now(c2), edits: 'e1' }), true, 'an uncommitted settings edit restarts them');
      assert.equal(serviceSettingsMoved({ repo, head: c2 }, now(c2)), true, 'a stamp from before settings counted restarts them once');
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  }

  assert.equal(onCurrentBuild({ build: 'b1' }, 'b1'), true);
  assert.equal(onCurrentBuild({ build: 'b1' }, 'b2'), false, 'rebuilt since it started');
  assert.equal(onCurrentBuild({}, 'b2'), false, 'started before builds had ids');
  assert.equal(onCurrentBuild({}, undefined), true, 'no build id yet: nothing to compare');

  // Each built part's start stops a process on another build first (services, helpers, console, Customer app,
  // invitation, apex, team-tls): its first act is the stop, for its own name and port. The stand-in stop ends it there.
  {
    const {
      startNodeService,
      startCustomer,
      startVideoStore,
      startRailStatements,
      startTestWalletProvider,
      startTestVenue,
      startInvitation,
      startApex,
      startAdmin,
      startTeamTls,
      localTestServiceEnvs,
    } = await import('./local-test-stack.mjs');
    const { STACK_PORTS } = await import('./local-test-facts.mjs');
    const ledger = localTestServiceEnvs().find((d) => d.name === 'ledger');
    const halt = new Error('stopped here');
    for (const [part, port, start] of [
      ['ledger', Number(ledger.env.HTTP_PORT), (stop) => startNodeService({ name: 'ledger', env: () => ledger.env }, { stop })],
      ['customer', STACK_PORTS.customer, (stop) => startCustomer({ stop })],
      ['video-store', STACK_PORTS['video-store'], (stop) => startVideoStore({}, { stop })],
      ['rail-statements', STACK_PORTS['rail-statements'], (stop) => startRailStatements({ stop })],
      ['test-wallet-provider', STACK_PORTS['test-wallet-provider'], (stop) => startTestWalletProvider({ stop })],
      ['test-venue', STACK_PORTS['test-venue'], (stop) => startTestVenue('test-venue', { stop })],
      ['test-venue-b', STACK_PORTS['test-venue-b'], (stop) => startTestVenue('test-venue-b', { stop })],
      ['invitation', STACK_PORTS.invitation, (stop) => startInvitation({ stop })],
      ['apex', STACK_PORTS.apex, (stop) => startApex({ stop })],
      ['admin', STACK_PORTS.admin, (stop) => startAdmin({}, { stop })],
      ['team-tls', STACK_PORTS['team-tls'], (stop) => startTeamTls({ stop })],
    ]) {
      const stops = [];
      await assert.rejects(
        start((...args) => {
          stops.push(args);
          throw halt;
        }),
        (err) => err === halt,
        `${part} stops a process on another build before anything else`,
      );
      assert.equal(stops.length, 1);
      assert.equal(stops[0][0], part, `${part} restarts onto a new build`);
      assert.equal(stops[0][3], port, `${part} waits on its own port`);
    }
  }
  console.log('local-test-stack: builds are fresh only for their own checkout and edits, and running parts restart onto a new build');
}

// 20a. A running service whose launch settings changed restarts onto them, as one on another build does. Before this, a
// tooling-only commit kept the build fresh and the beta's svc-trade kept the TEST venue's 3 s own-funds sweep after
// #11230 set a minute on the test network: 20 balance reads a minute went on (trade.venue_reads_minute, #11041).
{
  const { settingsMark, restartReason, startNodeService, localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const before = { TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '3000', HTTP_PORT: '17504' };
  const after = { ...before, TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '60000' };
  assert.equal(
    settingsMark(before),
    settingsMark({ HTTP_PORT: '17504', TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '3000' }),
    'key order is no change',
  );
  assert.notEqual(settingsMark(before), settingsMark(after), 'a changed value is a change');
  assert.notEqual(
    settingsMark(before),
    settingsMark({ ...before, TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: '60000' }),
    'a new key is a change',
  );
  const rec = { pid: 1, build: 'b1', settings: settingsMark(before) };
  assert.equal(restartReason(rec, 'b1', settingsMark(before)), null, 'the same build and settings keep running');
  assert.equal(restartReason(rec, 'b1', settingsMark(after)), 'new settings', 'a process on the old settings restarts');
  assert.equal(restartReason(rec, 'b2', settingsMark(before)), 'the new build');
  assert.equal(
    restartReason({ pid: 1, build: 'b1' }, 'b1', settingsMark(before)),
    'new settings',
    'a record kept before settings restarts once',
  );
  assert.equal(restartReason({ pid: 1, build: 'b1' }, 'b1', undefined), null, 'a part that passes no settings restarts on its build only');
  // With LOCAL_STACK_RESTART_ON_SETTINGS=on (the beta's), a service's start hands its own settings to the stop, so a live
  // process on other settings is stopped first. Without it (a journey's stack), the stop judges the build alone, so a
  // service keeps the one-off settings a `restart <service>` gave it through a later restart of another service.
  const ledger = localTestServiceEnvs().find((d) => d.name === 'ledger');
  const halt = new Error('stopped here');
  const stopsWith = async (value) => {
    const before = process.env.LOCAL_STACK_RESTART_ON_SETTINGS;
    if (value === undefined) delete process.env.LOCAL_STACK_RESTART_ON_SETTINGS;
    else process.env.LOCAL_STACK_RESTART_ON_SETTINGS = value;
    const stops = [];
    try {
      await assert.rejects(
        startNodeService(
          { name: 'ledger', env: () => ledger.env },
          {
            stop: (...args) => {
              stops.push(args);
              throw halt;
            },
          },
        ),
        (err) => err === halt,
      );
    } finally {
      if (before === undefined) delete process.env.LOCAL_STACK_RESTART_ON_SETTINGS;
      else process.env.LOCAL_STACK_RESTART_ON_SETTINGS = before;
    }
    return stops[0];
  };
  assert.equal((await stopsWith('on'))[4], settingsMark(ledger.env), "on the beta the stop is given the start's settings");
  assert.equal((await stopsWith(undefined))[4], undefined, "on a journey's stack the stop judges the build alone");
  console.log('local-test-stack: a running service restarts onto changed launch settings');
}

// 20b. A banner site (customer, invitation, apex) still serving another banner restarts: before #10863's fix a start
// kept a process that answered 200 with the old BANNER_TEXT, and the status table called the beta's apex DOWN.
{
  const { bannerSiteDecision } = await import('./local-test-stack.mjs');
  const { BANNER_TEXT } = await import('../../apps/customer/deployment/test-banner.mjs');
  const page = (banner) => `<html><body><div>${banner}</div></body></html>`;
  assert.equal(bannerSiteDecision({ owned: true, status: 200, text: page(BANNER_TEXT) }), 'ready');
  assert.equal(
    bannerSiteDecision({ owned: true, status: 200, text: page('LOCAL TEST STACK — TEST PRICES · TEST FUNDS · not real money') }),
    'restart',
    'a page with an older banner restarts its process',
  );
  assert.equal(bannerSiteDecision({ owned: true, status: 200, text: page(BANNER_TEXT) }, 'A NEWER BANNER'), 'restart');
  assert.equal(bannerSiteDecision({ owned: true, status: 0, text: '' }), 'start');
  assert.equal(bannerSiteDecision({ owned: false, status: 200, text: page(BANNER_TEXT) }), 'start');
  // The check itself: a live process answering with the old banner is stopped and its port waited on; today's is kept.
  const { bannerSiteReady, startCustomer, startInvitation, startApex } = await import('./local-test-stack.mjs');
  const { STACK_PORTS } = await import('./local-test-facts.mjs');
  const rec = { pid: 4242 };
  for (const [banner, kept] of [
    ['LOCAL TEST STACK — TEST PRICES · TEST FUNDS · not real money', false],
    [BANNER_TEXT, true],
  ]) {
    const stops = [];
    const answer = await bannerSiteReady('apex', rec, 'http://apex.test/', STACK_PORTS.apex, {
      alive: (r) => r === rec,
      get: async () => ({ status: 200, text: page(banner) }),
      stop: async (...args) => stops.push(args),
      open: async () => false,
    });
    assert.equal(answer, kept, kept ? "today's banner keeps the process" : 'the old banner does not');
    assert.deepEqual(stops, kept ? [] : [['apex', rec]], kept ? 'nothing stopped' : 'the stale process is stopped');
  }
  // Each banner site's start asks that check first, for its own name and port. The stand-in ends the start there.
  const halt = new Error('stopped here');
  for (const [part, start] of [
    ['customer', (ready) => startCustomer({ stop: async () => {}, ready })],
    ['invitation', (ready) => startInvitation({ stop: async () => {}, ready })],
    ['apex', (ready) => startApex({ stop: async () => {}, ready })],
  ]) {
    const asks = [];
    await assert.rejects(
      start((...args) => {
        asks.push(args);
        throw halt;
      }),
      (err) => err === halt,
    );
    assert.equal(asks.length, 1, `${part} asks the banner check once`);
    assert.equal(asks[0][0], part);
    assert.equal(asks[0][3], STACK_PORTS[part], `${part} checks its own port`);
  }
  console.log('local-test-stack: a banner site serving another banner restarts onto the current one');
}

// 21. A new TEST chain empties what services stored from the old one, so the indexer reads it from block 0 instead
// of halting on blocks the new node never made (lead, 30 Oct: indexer.halted after a restart).
{
  const { CHAIN_DERIVED, afterSeed, emptySchemaSql, forgetOldChain, startNewAnvil, withRenewed } = await import('./local-test-stack.mjs');
  assert.deepEqual(
    CHAIN_DERIVED.map((c) => c.service),
    ['indexer'],
  );
  const sql = emptySchemaSql('indexer');
  assert.match(sql, /schemaname = 'indexer'/);
  assert.match(sql, /TRUNCATE ' \|\| t \|\| ' RESTART IDENTITY CASCADE/);
  assert.doesNotMatch(sql, /DROP/, 'the tables and their applied migrations stay');
  assert.throws(() => emptySchemaSql("indexer'; DROP SCHEMA x; --"), /not a schema name/);
  assert.match(sql, /tablename <> '__migrations'/, 'the migration journal stays, so migrations never run twice');
  assert.match(sql, /^SET lock_timeout = '10s';/, 'a held lock fails the start by name instead of hanging it');
  // Only a new anvil forgets the old chain, and only once it answers and is seeded; a running chain's rows stay.
  {
    const did = [];
    const io = {
      open: async () => false,
      taken: () => did.push('taken'),
      dropRecord: () => did.push('drop record'),
      start: () => did.push('start anvil'),
    };
    assert.equal(
      await startNewAnvil({ chain: { pid: 1 } }, '/bin/anvil', { ...io, alive: () => true }),
      false,
      'a running chain is not renewed',
    );
    assert.deepEqual(did, [], 'a running chain keeps its record and its node');
    assert.equal(await startNewAnvil({}, '/bin/anvil', { ...io, alive: () => false }), true, 'a new anvil is renewed');
    assert.deepEqual(did, ['drop record', 'start anvil'], "the old node's record goes before the new node starts");
  }
  // #9873: on a slow runner the chain first answers after 30 s; the start waits for it to a deadline, and stops at once,
  // naming its log, when the chain process has died. A fake clock moves 500 ms per pause, as the real one does.
  {
    const { waitForChain, CHAIN_START_BUDGET_MS } = await import('./local-test-stack.mjs');
    const clock = () => {
      let t = 0;
      return { now: () => t, pause: async (ms) => void (t += ms) };
    };
    const stop = (msg) => {
      throw new Error(msg);
    };
    const slow = clock();
    const answersAt = (ms) => async () => (slow.now() >= ms ? '0x14a34' : null);
    await waitForChain({ ...slow, ask: answersAt(35_000), alive: () => true, stop });
    assert.equal(slow.now(), 35_000, 'a chain that first answers at 35 s (a slow runner, #9873) is waited for');
    const dead = clock();
    let asked = 0;
    await assert.rejects(
      waitForChain({ ...dead, ask: async () => (asked++, null), alive: () => asked < 3, stop }),
      /the TEST chain stopped before it answered chain id 0x14a34 on http:\/\/127\.0\.0\.1:\d+ \(see .*chain\.log\)/,
    );
    assert.equal(dead.now(), 1_000, 'a chain whose process died fails at once, not at the deadline');
    const never = clock();
    await assert.rejects(
      waitForChain({ ...never, ask: async () => '0x1', alive: () => true, stop }),
      /the TEST chain never answered chain id 0x14a34 on .* in 120 s \(see .*chain\.log\)/,
    );
    assert.equal(never.now(), CHAIN_START_BUDGET_MS, 'a chain that never answers fails at the deadline');
  }
  // A failed seed stops the start before anything is forgotten; a seeded new chain forgets; a running chain never does.
  const stopped = (msg) => {
    throw new Error(msg);
  };
  const forgot = [];
  const forget = () => (forgot.push('forgot'), ['indexer']);
  assert.throws(
    () => afterSeed({ seeded: { status: 1, output: 'no rpc' }, renewed: true, forget, stop: stopped }),
    /seeding the TEST chain failed:\nno rpc/,
  );
  assert.deepEqual(forgot, [], 'a failed seed forgets nothing');
  assert.deepEqual(afterSeed({ seeded: { status: 0, output: '' }, renewed: false, forget, stop: stopped }), []);
  assert.deepEqual(forgot, [], 'a running chain keeps its rows');
  assert.deepEqual(afterSeed({ seeded: { status: 0, output: '' }, renewed: true, forget, stop: stopped }), ['indexer']);
  assert.deepEqual(forgot, ['forgot'], 'a seeded new chain forgets once');
  // Forgetting stops a running indexer and empties its schema in the stack's one database (svc_indexer is a role, not
  // a database); an indexer that is not running is only emptied.
  {
    const ran = [];
    const stopped = [];
    const io = { stop: async (name) => (stopped.push(name), 'stopped'), run: (...args) => ran.push(args) };
    assert.deepEqual(await forgetOldChain('S', { ...io, procs: { indexer: { pid: 1 } }, alive: () => true }), ['indexer']);
    assert.deepEqual(stopped, ['indexer']);
    assert.deepEqual(ran, [['S', emptySchemaSql('indexer'), { db: 'intafaced_local_test' }]]);
    assert.deepEqual(await forgetOldChain('S', { ...io, procs: {}, alive: () => false }), [], 'nothing to bring back');
    assert.equal(ran.length, 2, 'its rows are emptied all the same');
  }
  // What it stopped comes back even under --only.
  {
    const def = (name) => ({ name });
    assert.deepEqual(
      withRenewed([def('trade')], [def('trade'), def('indexer'), def('ledger')], ['indexer']).map((d) => d.name),
      ['trade', 'indexer'],
    );
    assert.deepEqual(
      withRenewed([def('indexer')], [def('indexer')], ['indexer']).map((d) => d.name),
      ['indexer'],
      'once',
    );
  }
  console.log('local-test-stack: a new TEST chain empties the indexer and brings it back');
}

// 22. A halted indexer still answers /health, so the health table also reads its /ready and names the halt.
{
  const { serviceHealthRow, indexerHalt, healthAllOk } = await import('./local-test-stack.mjs');
  const chain = { rpcUrl: 'http://127.0.0.1:14530' };
  const ok = async () => ({ status: 200 });
  const halts = [];
  const halt = async () => (halts.push(1), 'projection mismatch');
  const row = await serviceHealthRow('indexer', { procs: { indexer: { pid: 7 } }, chain, read: ok, halt });
  assert.deepEqual(row.slice(2), [7, 'HALTED (projection mismatch)']);
  assert.equal(healthAllOk([row, ['market-maker']]), false, 'a halted indexer fails the start');
  assert.equal((await serviceHealthRow('indexer', { procs: {}, chain, read: ok, halt: async () => null }))[3], 'ok');
  halts.length = 0;
  assert.equal((await serviceHealthRow('ledger', { procs: {}, chain, read: ok, halt }))[3], 'ok', 'only the indexer reads /ready');
  assert.deepEqual(halts, []);
  // /ready names the halt and its reason; a /ready down for another reason is no halt.
  const ready = (status, text) => async () => ({ status, text });
  assert.equal(await indexerHalt(ready(503, JSON.stringify({ haltedAt: 12, reason: 'hash mismatch at 12' }))), 'hash mismatch at 12');
  assert.equal(await indexerHalt(ready(503, JSON.stringify({ haltedAt: 12 }))), 'no reason given');
  assert.equal(await indexerHalt(ready(503, JSON.stringify({ ready: false }))), null);
  assert.equal(await indexerHalt(ready(0, '')), null);
  console.log('local-test-stack: a halted indexer reads HALTED in the health table');
}

// 22b. The founder console is left out (neither built nor started) after `start --no-admin`, through every later
// `--only` start of a running stack (a journey restarting one service), until a start names it or names nothing
// (project-state #3674: its Next build alone peaks near 1.6 GB, and most journeys never open it).
{
  const { adminWantedBy, consoleRows, healthAllOk } = await import('./local-test-stack.mjs');
  assert.equal(adminWantedBy([], null, null), true, 'a plain start brings the console');
  assert.equal(adminWantedBy([], null, 'off'), true, 'a plain start brings it back');
  assert.equal(adminWantedBy(['--no-admin'], null, null), false);
  assert.equal(adminWantedBy(['--only', 'trade', '--no-admin'], ['trade'], 'on'), false);
  assert.equal(adminWantedBy(['--only', 'ledger'], ['ledger'], 'off'), false, 'a mid-run --only start keeps it out');
  assert.equal(adminWantedBy(['--only', 'ledger'], ['ledger'], null), true);
  assert.equal(adminWantedBy(['--only', 'admin'], ['admin'], 'off'), true, 'naming it brings it in');
  assert.equal(adminWantedBy(['--only', 'team-tls'], ['team-tls'], 'off'), true);
  const rows = (adminWanted, status, ok) =>
    consoleRows({ adminWanted, admin: { port: 3100, pid: undefined, status }, teamTls: { port: 3110, pid: undefined, ok } });
  const market = ['market-maker', '-', '-', 'ok'];
  assert.deepEqual(
    rows(false, 0, false).map((r) => r[3]),
    ['off (--no-admin; bring it up: pnpm local:stack restart admin)', 'off (--no-admin; bring it up: pnpm local:stack restart admin)'],
  );
  assert.equal(healthAllOk([...rows(false, 0, false), market]), true, 'left out on purpose does not fail the start');
  assert.deepEqual(
    rows(true, 0, false).map((r) => r[3]),
    ['DOWN (0)', 'DOWN'],
  );
  assert.equal(healthAllOk([...rows(true, 0, false), market]), false, 'wanted and down still fails');
  assert.deepEqual(
    rows(false, 200, true).map((r) => r[3]),
    ['ok', 'ok'],
    'one still running reads ok',
  );
  console.log('local-test-stack: --no-admin leaves the console out until a start names it');
}

// 23. A running service on another build is restarted onto the new one, so the start migrates it first (a new
// migration would otherwise be missing: svc-protocol refused to boot without protocol.listing_challenges).
{
  const { stopThenMigrate, migrateRenewed } = await import('./local-test-stack.mjs');
  const did = [];
  const def = (name) => ({ name });
  const procs = { ledger: { pid: 1, build: 'b2' }, trade: { pid: 2, build: 'b1' } };
  const toStart = await stopThenMigrate({
    wanted: [def('ledger'), def('trade'), def('identity')],
    procs,
    build: 'b2',
    secrets: 'S',
    alive: (rec) => Boolean(rec),
    stop: async (name, rec, build) => did.push(['stop', name, rec?.build ?? null, build]),
    migrateSchemas: async (secrets, schemas) => did.push(['migrate', secrets, schemas]),
  });
  assert.deepEqual(
    toStart.map((d) => d.name),
    ['trade', 'identity'],
    'a service on another build, or not running, starts; one on this build keeps running',
  );
  // The old build stops before its schema is migrated past it, and only what starts is migrated.
  assert.deepEqual(did, [
    ['stop', 'trade', 'b1', 'b2'],
    ['stop', 'identity', null, 'b2'],
    ['migrate', 'S', ['identity', 'trade']],
  ]);
  // A service stopped for a new chain that this start did not plan for is migrated before it comes back; a planned one
  // was migrated already.
  did.length = 0;
  const record = async (secrets, schemas) => did.push(schemas);
  assert.deepEqual(await migrateRenewed({ renewed: ['indexer'], toStart, secrets: 'S', migrateSchemas: record }), ['indexer']);
  assert.deepEqual(did, [['indexer']]);
  did.length = 0;
  assert.deepEqual(await migrateRenewed({ renewed: ['trade'], toStart, secrets: 'S', migrateSchemas: record }), []);
  assert.deepEqual(await migrateRenewed({ renewed: [], toStart, secrets: 'S', migrateSchemas: record }), []);
  assert.deepEqual(did, [], 'nothing extra, no migration');
  console.log('local-test-stack: a service restarted onto a new build, or for a new chain, is migrated first');
}

// 24. With no TEST chain (no anvil on the machine) the stack leaves the indexer out instead of failing the whole start
// on its indexer.venue_unset refusal (project-state LANE-4-GROUND-TRUTH.md, section 5, 3 Nov); with a chain it starts
// it as before, so CI, where every shard brings anvil, starts the same services.
{
  const { absentWhy, localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const chain = { rpcUrl: 'http://127.0.0.1:14530', factory: '0x1', router: '0x2', usdToken: null };
  assert.match(String(absentWhy('indexer', null)), /no TEST chain/);
  assert.equal(absentWhy('indexer', chain), null, 'with a chain the indexer starts');
  for (const { name } of localTestServiceEnvs())
    if (name !== 'indexer') {
      assert.equal(absentWhy(name, null), null, `${name} starts with or without a chain`);
      assert.equal(absentWhy(name, chain), null);
    }
  // Without a chain the indexer's env still names the zero venue it refuses, never an invented one.
  const ix = localTestServiceEnvs().find((d) => d.name === 'indexer').env;
  assert.equal(ix.INDEXER_VENUE_ADDRESS, '0x0000000000000000000000000000000000000000');
  const { startServices, serviceHealthRow, adapterHealthRow, adaptersWanted, healthAllOk, cmdRestart } =
    await import('./local-test-stack.mjs');
  // The start filters by it before the start order is worked out, so Edge never waits for a service that won't start.
  {
    const defs = ['ledger', 'indexer', 'edge'].map((name) => ({
      name,
      env: () => localTestServiceEnvs().find((d) => d.name === name).env,
    }));
    for (const [c, want] of [
      [null, ['ledger', 'edge']],
      [chain, ['ledger', 'indexer', 'edge']],
    ]) {
      const started = [];
      await startServices(defs, { chain: c, start: async (d) => started.push(d.name) });
      assert.deepEqual(started.sort(), [...want].sort(), c ? 'with a chain every service starts' : 'the indexer is left out');
    }
  }
  // An absent service doesn't fail the start, but a service that is DOWN still does.
  const down = async () => ({ status: 0 });
  const absentRow = await serviceHealthRow('indexer', { procs: {}, chain: null, read: down });
  assert.equal(absentRow[3], 'absent (no TEST chain)');
  // A service LOCAL_STACK_PROFILE leaves off reads off without being read, and doesn't fail the start (#11075).
  const offRow = await serviceHealthRow('p2p', { procs: {}, chain, read: down, off: (n) => n === 'p2p' });
  assert.equal(offRow[3], 'off (not in this profile)');
  assert.equal(healthAllOk([offRow, ['market-maker', '-', '-', 'down']]), true);
  assert.deepEqual(adaptersWanted({ LOCAL_STACK_PROFILE: 'launch-desk' })['test-wallet-provider'], true);
  assert.equal(
    (await serviceHealthRow('indexer', { procs: {}, chain, read: down }))[3],
    'DOWN (0)',
    'with a chain, a silent indexer is DOWN',
  );
  assert.equal((await serviceHealthRow('ledger', { procs: {}, chain: null, read: down }))[3], 'DOWN (0)');
  const okRow = ['svc-ledger', 1, 1, 'ok'];
  const marketRow = ['market-maker', '-', '-', 'DOWN'];
  assert.equal(healthAllOk([okRow, absentRow, marketRow]), true, 'absent passes (the maker is judged apart)');
  assert.equal(healthAllOk([okRow, ['svc-trade', 2, 2, 'DOWN (0)'], marketRow]), false, 'DOWN fails');
  assert.equal(healthAllOk([okRow, marketRow], { gateMarket: true, marketBad: true }), false, 'a gated dead maker fails');
  // "off" is written only for a TEST adapter this start never recorded, or a stopped venue the switch doesn't ask for; one
  // the switch asks for (and the wallet provider, always) is checked, so DOWN still fails.
  {
    const wanted = { 'test-venue': false, 'test-venue-b': false, 'test-wallet-provider': true };
    const get = async () => ({ status: 502 });
    const row = (name, procs, alive = () => false) => adapterHealthRow(name, { procs, wanted, alive, get }).then((r) => r[3]);
    assert.equal(await row('test-venue', {}), 'off (not started)', 'never recorded');
    assert.equal(await row('test-venue', { 'test-venue': { pid: 3 } }), 'off (not started)', 'stopped, not asked for');
    assert.equal(await row('test-venue', { 'test-venue': { pid: 3 } }, () => true), 'DOWN (502)', 'running is checked');
    assert.equal(await row('test-wallet-provider', { 'test-wallet-provider': { pid: 4 } }), 'DOWN (502)', 'asked for: checked');
    assert.equal(healthAllOk([okRow, ['test-venue (TEST)', 1, '-', 'off (not started)'], marketRow]), true, 'off passes');
    assert.equal(healthAllOk([okRow, ['test-wallet-provider (TEST)', 1, 4, 'DOWN (502)'], marketRow]), false);
    assert.deepEqual(adaptersWanted({}), { 'test-venue': false, 'test-venue-b': false, 'test-wallet-provider': true });
    assert.deepEqual(adaptersWanted({ LOCAL_STACK_USER_VENUE: 'on' }), {
      'test-venue': true,
      'test-venue-b': false,
      'test-wallet-provider': true,
    });
    assert.deepEqual(adaptersWanted({ LOCAL_STACK_USER_VENUE: 'two' }), {
      'test-venue': true,
      'test-venue-b': true,
      'test-wallet-provider': true,
    });
  }
  // `restart <service>` is a stop and a full start, so it takes the same path.
  {
    const did = [];
    await cmdRestart(['ledger'], {
      take: async () => did.push('take'),
      refuse: async () => did.push('refuse'),
      stop: async (names) => did.push(['stop', names]),
      start: async (flags) => did.push(['start', flags]),
    });
    assert.deepEqual(did, ['take', 'refuse', ['stop', ['ledger']], ['start', []]]);
  }
  // A stack started with --no-admin keeps its console out across a restart, unless the restart names the console.
  {
    const startsOf = async (names, wanted) => {
      const flags = [];
      await cmdRestart(names, {
        take: async () => {},
        refuse: async () => {},
        stop: async () => {},
        start: async (f) => flags.push(f),
        adminWanted: () => wanted,
      });
      return flags;
    };
    assert.deepEqual(await startsOf(['support'], 'off'), [['--no-admin']]);
    assert.deepEqual(await startsOf(['support'], 'on'), [[]]);
    assert.deepEqual(await startsOf(['support'], null), [[]]);
    assert.deepEqual(await startsOf(['admin'], 'off'), [[]]);
    assert.deepEqual(await startsOf(['team-tls'], 'off'), [[]]);
  }
  console.log('local-test-stack: with no TEST chain the indexer is left out and named, and the start still passes');
}

// The identity process has no idle sign-out and no device limit on a normal start, so no other journey loses a sign-in
// to them; LOCAL_STACK_IDENTITY_SESSION_LIMITS=on sets both from the identity profile, verbatim, for J-identity-06 #4.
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

// The build stamp and a running stack's own state (#7463): a service writing its state file under its folder in the
// checkout (services/<name>/.data/, the relative default of TRADE_MM_SEED_STATE_PATH and edge's state paths) left the
// stamp's edits stale, so every later restart in the shard rebuilt everything and ran past the 120 s tool cap. That
// write never changes the edits; a real source change, tracked or untracked, still does, and so the stamp goes stale.
{
  const { worktreeEdits, buildStillFresh, RUNTIME_STATE } = await import('./local-test-stack.mjs');
  const repo = mkdtempSync(join(tmpdir(), 'build-stamp-'));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const put = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  const SOURCE = ['services', 'packages', 'apps/customer', 'pnpm-lock.yaml'];
  try {
    git('init', '-q');
    put('services/svc-trade/src/seed.ts', 'export const a = 1;\n');
    put('packages/money/src/index.ts', 'export const b = 2;\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
    const stamp = { stampRepo: repo, stampHead: head, stampEdits: worktreeEdits(SOURCE, [], repo) };
    const now = () => ({ repo, head, edits: worktreeEdits(SOURCE, [], repo) });
    const same = (a, b) => a === b;

    // A running service's state files, written and rewritten: still fresh, so a restart rebuilds nothing.
    put('services/svc-trade/.data/mm-seed-last-run.json', '{"runs":1}');
    put('services/svc-edge/.data/edge-reconcile-last.json', '{}');
    assert.equal(worktreeEdits(SOURCE, [], repo), stamp.stampEdits, 'a service state file is no source edit');
    // The live Hyperliquid venue rewrites its recording after each call (#13608): no source edit either, new or changed.
    put('packages/venue-hyperliquid/recordings/J-cex-spot-01-hl-venue.json', '{"calls":[]}');
    put('packages/venue-hyperliquid/recordings/J-cex-spot-01-hl-venue.json.tmp', '{"calls":[1]}');
    assert.equal(worktreeEdits(SOURCE, [], repo), stamp.stampEdits, 'a recording the live venue writes is no source edit');
    put('services/svc-trade/.data/mm-seed-last-run.json', '{"runs":2}');
    assert.ok(buildStillFresh(stamp, now(), same), 'the stamp stays fresh while the seed job rewrites its state');

    // Real source changes, each from that state: every one makes the stamp stale.
    const stale = [
      ['an untracked source file', () => put('services/svc-trade/src/new.ts', 'export const c = 3;\n')],
      ['an edited tracked file', () => put('packages/money/src/index.ts', 'export const b = 3;\n')],
      ['a .data folder deeper in a service', () => put('services/svc-trade/src/.data/x.ts', 'x\n')],
      ['a .data folder in a package', () => put('packages/money/.data/x.json', '{}')],
      ['a file named .data at the service root', () => put('services/svc-trade/.data.json', '{}')],
      ['a venue-hyperliquid source file', () => put('packages/venue-hyperliquid/src/x.ts', 'export const d = 4;\n')],
    ];
    for (const [what, change] of stale) {
      change();
      assert.ok(!buildStillFresh(stamp, now(), same), `${what} makes the stamp stale`);
      git('checkout', '-q', '--', '.');
      git('clean', '-fdq');
      put('services/svc-trade/.data/mm-seed-last-run.json', '{"runs":3}');
      assert.ok(buildStillFresh(stamp, now(), same), `back to fresh after undoing ${what}`);
    }
    assert.deepEqual(
      RUNTIME_STATE,
      ['services/*/.data/**', 'packages/venue-hyperliquid/recordings/**'],
      'only the services’ own state folder and the live venue’s recordings are left out',
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
  console.log(
    'local-test-stack: a service state file or a live venue recording never stales the build stamp; a real source change still does',
  );
}

// The services that write state files get a path in the stack's own state folder, never their checkout-relative default.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const envOf = (name) => localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === name).env;
  const state = [
    ['trade', 'TRADE_MM_SEED_STATE_PATH'],
    ['edge', 'EDGE_KILL_STATE_PATH'],
    ['edge', 'EDGE_COMPLIANCE_QUEUE_PATH'],
    ['edge', 'EDGE_RECONCILE_LAST_PATH'],
    ['matching', 'MATCHING_JOURNAL_PATH'],
  ];
  for (const [name, key] of state) {
    const value = envOf(name)[key];
    assert.ok(value && value.startsWith('/') && !value.includes('/services/svc-'), `${name} ${key} is in the stack state folder`);
  }
  console.log('local-test-stack: trade and edge write their state in the stack state folder');
}

// The rebuild decision from a stamp file as the stack writes it, copied, with no stack running (#7463): with trade's
// seed-state file written where its default puts it, a restart reads "none" (nothing rebuilt); after a real source
// edit it reads "full".
{
  const { worktreeEdits, backendDecision } = await import('./local-test-stack.mjs');
  const repo = mkdtempSync(join(tmpdir(), 'build-decision-'));
  const state = mkdtempSync(join(tmpdir(), 'build-decision-state-'));
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, encoding: 'utf8' });
  const put = (rel, text) => {
    mkdirSync(dirname(join(repo, rel)), { recursive: true });
    writeFileSync(join(repo, rel), text);
  };
  const SOURCE = ['services', 'packages', 'apps/customer', 'pnpm-lock.yaml'];
  try {
    git('init', '-q');
    put('services/svc-trade/src/seed.ts', 'export const a = 1;\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    const head = git('rev-parse', 'HEAD').stdout.trim();
    // The stamp a build writes (local-test-stack.mjs, after the build), copied into a state folder of its own.
    const stampFile = join(state, 'build-stamp.json');
    writeFileSync(stampFile, JSON.stringify({ head, repo, edits: worktreeEdits(SOURCE, [], repo), customerBuilt: true }));
    const decide = () =>
      backendDecision(
        { stamp: JSON.parse(readFileSync(stampFile, 'utf8')), repo, head, edits: worktreeEdits(SOURCE, [], repo) },
        (a, b) => a === b,
      );
    assert.equal(decide(), 'none', 'a fresh stamp rebuilds nothing');
    put('services/svc-trade/.data/mm-seed-last-run.json', '{"BTC-USDT":{"runId":"r1","levels":3}}');
    assert.equal(decide(), 'none', "with trade's seed-state file in place, nothing is rebuilt");
    put('services/svc-trade/src/seed.ts', 'export const a = 2;\n');
    assert.equal(decide(), 'full', 'after a real source edit, everything is rebuilt');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(state, { recursive: true, force: true });
  }
  console.log("local-test-stack: the rebuild decision reads none with trade's seed state in place, full after a source edit");
}

// LOCAL_STACK_USER_VENUE is read by one helper in the stack and in trade's env, so a padded "on" starts the TEST venue
// and points trade at it (never one without the other), and a bad value is refused by both.
{
  const { userVenueOn, localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { testVenueKind, userVenueKind, userVenueSwitchOn } = await import('./local-test-venue.mjs');
  const saved = process.env.LOCAL_STACK_USER_VENUE;
  try {
    for (const [raw, on, second] of [
      [undefined, false, false],
      ['', false, false],
      [' off ', false, false],
      ['on', true, false],
      [' on ', true, false],
      // J-derivatives-28: `two` is the first venue and the second TEST venue beside it.
      ['two', true, true],
      // #10203: the Hyperliquid test network, recorded or live, as the one venue.
      ['hl-recorded', true, false],
      ['hl-testnet', true, false],
    ]) {
      if (raw === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
      else process.env.LOCAL_STACK_USER_VENUE = raw;
      assert.equal(userVenueOn(), on, `stack: ${JSON.stringify(raw)}`);
      const trade = localTestServiceEnvs().find((d) => d.name === 'trade').env;
      assert.equal('TRADE_USER_VENUE_URL' in trade, on, `trade env: ${JSON.stringify(raw)}`);
      assert.equal('TRADE_USER_VENUE_URLS' in trade, second, `trade env, second venue: ${JSON.stringify(raw)}`);
      if (second) assert.match(trade.TRADE_USER_VENUE_URLS, /:14562$/);
    }
    assert.throws(() => userVenueSwitchOn('yes'), /must be unset, off, on, two, hl-recorded or hl-testnet/);
    assert.equal(testVenueKind(''), 'sim');
    assert.throws(() => testVenueKind('on'), /TEST_VENUE_KIND must be sim, hl-recorded or hl-testnet/);
    // Which venue it is; the bank's TEST cash leg runs on the simulator only.
    for (const [raw, kind] of [
      ['off', null],
      ['on', 'sim'],
      ['two', 'sim'],
      ['hl-recorded', 'hl-recorded'],
      ['hl-testnet', 'hl-testnet'],
    ]) {
      assert.equal(userVenueKind(raw), kind, `kind: ${raw}`);
      // The venue process reads back exactly what the stack hands it (TEST_VENUE_KIND), the simulator included.
      if (kind !== null) assert.equal(testVenueKind(kind), kind, `TEST_VENUE_KIND: ${kind}`);
      process.env.LOCAL_STACK_USER_VENUE = raw;
      const bank = localTestServiceEnvs().find((d) => d.name === 'bank').env;
      assert.equal('BANK_TEST_CASH_LEG_VENUE_URL' in bank, kind === 'sim', `bank env: ${raw}`);
    }
  } finally {
    if (saved === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = saved;
  }
  console.log('local-test-stack: LOCAL_STACK_USER_VENUE reads the same in the stack and in trade env');
}

// On Hyperliquid's test network the seed lists no BTC-USDC spot pair (it has no bids, one stray ask at 6,100 and
// no print since 10 Nov 2026, so it showed a BTC price ten times below the venue's BTC perpetual); the TEST venue keeps it.
{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const saved = process.env.LOCAL_STACK_USER_VENUE;
  try {
    const listings = (raw) => {
      process.env.LOCAL_STACK_USER_VENUE = raw;
      return localTestServiceEnvs()
        .find((d) => d.name === 'trade')
        .env.TRADE_USER_VENUE_TEST_LISTINGS.split(',');
    };
    // Live and replayed alike: a replay lists what the live run that wrote its recording listed.
    for (const raw of ['hl-testnet', 'hl-recorded']) {
      const testnet = listings(raw);
      assert.ok(!testnet.includes('BTC-USDC'), `${raw} seeds no BTC-USDC`);
      assert.ok(testnet.includes('PURR-USDC') && testnet.includes('BTC-PERP'), `${raw} keeps PURR-USDC and BTC-PERP`);
    }
    for (const raw of ['on', 'two']) assert.ok(listings(raw).includes('BTC-USDC'), `${raw} seeds BTC-USDC`);
    // Every TEST perpetual the venue lists, one file each in packages/venue-sim/src/instruments/, is seeded, in file order.
    const { testVenuePerpetuals } = await import('./local-test-venue.mjs');
    const perps = testVenuePerpetuals();
    assert.ok(perps.length >= 13 && perps[0] === 'BTC-PERP' && perps.includes('XJRN-PERP'), `the venue's perpetuals: ${perps}`);
    assert.deepEqual(
      listings('on').filter((s) => !s.startsWith('xyz:') && s.endsWith('-PERP')),
      perps,
    );
  } finally {
    if (saved === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = saved;
  }
  console.log('local-test-stack: the Hyperliquid test network seeds no BTC-USDC spot pair');
}

// A Hyperliquid start names its recording and the address it is for, never a key; a running venue that
// answers for another source (the simulator where Hyperliquid is wanted, another recording or trader) is not kept.
{
  const { venueAnswersFor } = await import('./local-test-stack.mjs');
  const { hlSource, hlRecordingPath } = await import('./local-test-venue.mjs');
  const trader = `0x${'ab'.repeat(20)}`;
  assert.deepEqual(hlSource({}), { recording: null, trader: null });
  assert.deepEqual(hlSource({ LOCAL_STACK_HL_RECORDING: 'J-x', LOCAL_STACK_HL_TRADER: trader.toUpperCase().replace('0X', '0x') }), {
    recording: 'J-x',
    trader,
  });
  assert.throws(() => hlSource({ LOCAL_STACK_HL_RECORDING: 'J-x' }), /needs LOCAL_STACK_HL_TRADER/);
  assert.throws(() => hlSource({ LOCAL_STACK_HL_RECORDING: 'J-x', LOCAL_STACK_HL_TRADER: 'ab'.repeat(32) }), /needs LOCAL_STACK_HL_TRADER/);
  assert.throws(() => hlRecordingPath('../x'), /letters, digits/);
  const hl = { recording: 'J-x', trader };
  const health = (source) => JSON.stringify({ ok: true, label: 'TEST', ...(source ? { source } : {}) });
  assert.equal(venueAnswersFor(health(null), 'sim', hl), true);
  assert.equal(venueAnswersFor(health(null), 'hl-recorded', hl), false, 'the simulator is not kept where Hyperliquid is wanted');
  assert.equal(venueAnswersFor(health({ kind: 'hl-recorded', ...hl }), 'sim', hl), false, 'Hyperliquid is not kept where the simulator is');
  assert.equal(venueAnswersFor(health({ kind: 'hl-recorded', ...hl }), 'hl-recorded', hl), true);
  assert.equal(venueAnswersFor(health({ kind: 'hl-testnet', ...hl }), 'hl-recorded', hl), false);
  assert.equal(venueAnswersFor(health({ kind: 'hl-recorded', ...hl, recording: 'J-y' }), 'hl-recorded', hl), false);
  assert.equal(venueAnswersFor(health({ kind: 'hl-recorded', ...hl, trader: `0x${'cd'.repeat(20)}` }), 'hl-recorded', hl), false);
  assert.equal(venueAnswersFor('not json', 'sim', hl), true);
  assert.equal(venueAnswersFor('not json', 'sim', hl, true), false, 'strict mode requires health.strict === true');
  assert.equal(venueAnswersFor(JSON.stringify({ ok: true, label: 'TEST', strict: false }), 'sim', hl, true), false);
  assert.equal(venueAnswersFor(JSON.stringify({ ok: true, label: 'TEST', strict: true }), 'sim', hl, true), true);
  assert.equal(venueAnswersFor(JSON.stringify({ ok: true, label: 'TEST', strict: true }), 'sim', hl, false), false);
  const { testVenueEnv } = await import('./local-test-stack.mjs');
  const venueEnv = (env) => testVenueEnv({ kind: 'sim', hl: { recording: null, trader: null }, venueId: '', chain: null, env });
  assert.equal(venueEnv({ LOCAL_STACK_CUSTODY_LAYER: 'off' }).TEST_VENUE_STRICT, 'on', 'custody-off launch-desk defaults strict on');
  assert.equal(venueEnv({ LOCAL_STACK_CUSTODY_LAYER: 'on' }).TEST_VENUE_STRICT, 'off', 'custody-on frozen shards default strict off');
  assert.equal(venueEnv({}).TEST_VENUE_STRICT, 'off', 'unset custody defaults strict off');
  assert.equal(venueEnv({ LOCAL_STACK_CUSTODY_LAYER: 'off', LOCAL_STACK_VENUE_SIM_STRICT: 'off' }).TEST_VENUE_STRICT, 'off');
  assert.equal(venueEnv({ LOCAL_STACK_CUSTODY_LAYER: 'on', LOCAL_STACK_VENUE_SIM_STRICT: 'on' }).TEST_VENUE_STRICT, 'on');
  assert.throws(() => venueEnv({ LOCAL_STACK_VENUE_SIM_STRICT: 'maybe' }), /LOCAL_STACK_VENUE_SIM_STRICT/);
  console.log('local-test-stack: a Hyperliquid start names its recording and trader, and a venue answering for another is not kept');
}

// #11061: the live Hyperliquid test network is the hosted beta's alone. A builder's or CI's stack shares the beta's box
// and IP, and one live desk spent about 880 of the IP's 1,200 weight a minute (#11045), so `hl-testnet` alone refuses:
// it reaches the live network only beside LOCAL_STACK_LIVE_TEST_NETWORK=on, which the beta host and the daily live run
// set. The default (unset) starts no venue, and a flip of either default fails here.
{
  const { liveTestNetworkRefusal, serveTestVenue, userVenueKind } = await import('./local-test-venue.mjs');
  assert.equal(userVenueKind(undefined), null, 'unset starts no venue');
  for (const raw of [undefined, '', 'off', 'yes', '1', 'true', ' on-ish ']) {
    const env = raw === undefined ? {} : { LOCAL_STACK_LIVE_TEST_NETWORK: raw };
    assert.match(liveTestNetworkRefusal('hl-testnet', env) ?? '', /LOCAL_STACK_LIVE_TEST_NETWORK=on/, `refused: ${JSON.stringify(raw)}`);
  }
  assert.equal(liveTestNetworkRefusal('hl-testnet', { LOCAL_STACK_LIVE_TEST_NETWORK: 'on' }), null);
  assert.equal(liveTestNetworkRefusal('hl-testnet', { LOCAL_STACK_LIVE_TEST_NETWORK: ' on ' }), null);
  // Nothing but the live kind needs the switch: the simulator and the recording make no network call.
  for (const kind of [null, 'sim', 'hl-recorded']) assert.equal(liveTestNetworkRefusal(kind, {}), null, `kind ${kind}`);
  // The venue process refuses on its own too, before it listens: a stack bypassed still never reaches the live network.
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

// No stack service listens on a port the test chain uses: the TEST venue first took 14533, the chain's second gate, and
// every restart that started it refused with "in use by a process this script did not start" (journeys run 42524275189).
// Nor does one slot's stack take another slot's port (LOCAL_STACK_SLOT 0 to 3), its second workers' included.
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

// A start never calls the stack's own running service a stranger: matching's own process answered its health late on a
// busy runner and `restart notify` refused port 14505 as "in use by a process this script did not start" (journeys run
// 43663982223, J-support-public-07 #5, #8434). Its own process is waited for; only a port with no matching record refuses.
{
  const { portDecision } = await import('./local-test-stack.mjs');
  assert.equal(portDecision({ owned: true, healthy: true, portInUse: true }), 'ready');
  assert.equal(portDecision({ owned: true, healthy: false, portInUse: true }), 'wait', 'its own late service is waited for, not refused');
  assert.equal(portDecision({ owned: false, healthy: false, portInUse: true }), 'refuse', "a stranger's port still refuses");
  assert.equal(portDecision({ owned: false, healthy: false, portInUse: false }), 'start');
  assert.match(
    source,
    /if \(decision === 'wait'\) return waitHealthy\(def\.name, url, rec\.pid\);/,
    'startNodeService waits on its own late service',
  );
  console.log("local-test-stack: a start waits for the stack's own late service and refuses only a stranger's port");
}

// The health table does not call a running service DOWN on one late read: svc-matching's process kept running while one
// 2.5 s /health read went unanswered, and `restart academy` exited 1 on it (journeys run 44566531740, J-academy-11 #3,
// #9088). A running process with no answer is read again within a window; an answer, or a gone process, counts at once.
{
  const { settledHealth } = await import('./local-test-stack.mjs');
  const clock = () => {
    let t = 0;
    return { now: () => t, pause: async (ms) => void (t += ms) };
  };
  const reads = (...statuses) => {
    const seen = [];
    return { seen, read: async () => ({ status: statuses[Math.min(seen.push(1) - 1, statuses.length - 1)] }) };
  };
  let c = clock();
  let r = reads(0, 0, 200);
  assert.equal((await settledHealth(r.read, { alive: () => true, ...c })).status, 200, 'a late answer from a running service is ok');
  assert.equal(r.seen.length, 3);
  c = clock();
  r = reads(0);
  assert.equal((await settledHealth(r.read, { alive: () => false, ...c })).status, 0, 'a gone process is DOWN at once');
  assert.equal(r.seen.length, 1);
  c = clock();
  r = reads(503, 200);
  assert.equal((await settledHealth(r.read, { alive: () => true, ...c })).status, 503, 'a refusing answer is not read again');
  c = clock();
  r = reads(0);
  assert.equal(
    (await settledHealth(r.read, { alive: () => true, windowMs: 2000, pauseMs: 500, ...c })).status,
    0,
    'still silent after the window: DOWN',
  );
  assert.equal(r.seen.length, 5, 'read again only within the window');
  assert.match(
    source,
    /settledHealth\(\(\) => httpGet\(`\$\{urlOf\(n\)\}\/health`, 2500\), \{ alive: \(\) => ownedAlive\(procs\[n\]\) \}\)/,
    'the table reads each service through it',
  );
  console.log('local-test-stack: the health table waits for a running service that answers late, never for a gone one');
}

// A slot whose owner is gone is taken back; a live owner's never (takeSlot, ownerGone). Failure it prevents: on 16 Nov
// slots 0 and 1 were held by the stacks of two settled builders whose PRs had merged, so a counted build found every
// slot held (project-state#2553 comment 6903867491).
{
  const { ownerGone } = await import('./local-test-stack.mjs');
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const repo = mkdtempSync(join(tmpdir(), 'owner-'));
  const state = join(repo, 'state');
  mkdirSync(join(state, 'run'), { recursive: true });
  writeFileSync(join(state, 'run', 'processes.json'), JSON.stringify({ edge: { pid: 500 } }));
  const claim = { repo, pid: 400, state };
  const parents = () =>
    new Map([
      [500, 1],
      [501, 500],
      [600, 1],
    ]);
  const dead = () => false;
  assert.equal(
    ownerGone(claim, { alive: (pid) => pid === 400, cwds: () => new Map(), parents }),
    false,
    'a start still running owns its slot',
  );
  assert.equal(
    ownerGone(claim, {
      alive: dead,
      cwds: () =>
        new Map([
          [500, `${repo}/services/svc-edge`],
          [501, repo],
        ]),
      parents,
    }),
    true,
    'only the stack and its children left in the checkout: the owner is gone',
  );
  assert.equal(
    ownerGone(claim, {
      alive: dead,
      cwds: () =>
        new Map([
          [500, repo],
          [600, repo],
        ]),
      parents,
    }),
    false,
    "a builder's agent working in the checkout owns its slot",
  );
  assert.equal(
    ownerGone(claim, { alive: dead, cwds: () => new Map([[600, `${repo}-other`]]), parents }),
    true,
    'a sibling folder with the same prefix is not the checkout',
  );
  assert.equal(ownerGone(claim, { alive: dead, cwds: () => null, parents }), false, 'processes unreadable: the owner counts as present');
  assert.equal(
    ownerGone({ ...claim, repo: join(repo, 'removed') }, { alive: dead, cwds: () => null, parents }),
    true,
    'a removed checkout has no owner',
  );
  // An agent working outside the checkout (a scratchpad checkout's agent sits in its own worktree) owns the slot while
  // that same process lives (fresh review on #8599).
  const owned = { ...claim, owner: { pid: 700, startedAt: 1000 } };
  const onlyStack = () => new Map([[500, `${repo}/services/svc-edge`]]);
  assert.equal(
    ownerGone(owned, { alive: dead, identity: (pid) => (pid === 700 ? { startedAt: 1500 } : null), cwds: onlyStack, parents }),
    false,
    'the recorded agent still running, elsewhere: the owner is present',
  );
  assert.equal(
    ownerGone(owned, { alive: dead, identity: (pid) => (pid === 700 ? { startedAt: 999_000 } : null), cwds: onlyStack, parents }),
    true,
    'its pid reused by another process: the owner is gone',
  );
  assert.equal(
    ownerGone(owned, { alive: dead, identity: () => null, cwds: onlyStack, parents }),
    true,
    'the agent ended: the owner is gone',
  );
  // The stack's own TEST market maker counts as the stack: it records itself in the stack's one process record, and runs
  // detached with the checkout as its folder (launchd its parent) and lsof children under it. Failure it prevents: on
  // 17 Nov slots 0 and 1 stayed held 21 and 19 hours after their PRs merged, because the maker's pid lived in a file of
  // its own (run/market.json) that the owner test never read, so reap said every stack had its owner (project-state#2935).
  const finished = () =>
    new Map([
      [500, `${repo}/services/svc-edge`],
      [800, repo],
      [801, repo],
    ]);
  const marketParents = () =>
    new Map([
      [500, 1],
      [800, 1],
      [801, 800],
      [600, 1],
    ]);
  const shapedLikeSlot0 = { ...claim, owner: { pid: 700, startedAt: 1000 } };
  writeFileSync(
    join(state, 'run', 'processes.json'),
    JSON.stringify({ edge: { pid: 500 }, market: { pid: 900 }, 'market-maker': { pid: 800 } }),
  );
  assert.equal(
    ownerGone(shapedLikeSlot0, { alive: dead, identity: () => null, cwds: finished, parents: marketParents }),
    true,
    'start and agent ended, only the stack and its own market maker left in the checkout: the owner is gone',
  );
  assert.equal(
    ownerGone(shapedLikeSlot0, {
      alive: dead,
      identity: (pid) => (pid === 700 ? { startedAt: 1000 } : null),
      cwds: finished,
      parents: marketParents,
    }),
    false,
    'the same stack with its agent alive: the owner is present',
  );
  assert.equal(
    ownerGone(shapedLikeSlot0, {
      alive: dead,
      identity: () => null,
      cwds: () => new Map([...finished(), [600, repo]]),
      parents: marketParents,
    }),
    false,
    'any process in the checkout that the stack did not start: the owner is present',
  );
  // A stack started before the maker's record moved keeps it in run/market.json (the two on the Mac on 17 Nov).
  writeFileSync(join(state, 'run', 'processes.json'), JSON.stringify({ edge: { pid: 500 } }));
  writeFileSync(join(state, 'run', 'market.json'), JSON.stringify({ pid: 800 }));
  assert.equal(
    ownerGone(shapedLikeSlot0, { alive: dead, identity: () => null, cwds: finished, parents: marketParents }),
    true,
    'a stack whose maker record predates the move reads the same',
  );
  rmSync(join(state, 'run', 'market.json'));
  // And `stop` stops that maker through its own stop (first, asserted with the stop order): none is left quoting.
  assert.match(source, /if \(name === MAKER_RECORD\) \{\n[^\n]*\n\s+const r = marketTool\('stop'\);/, "the maker's own stop does it");
  const { agentOwner } = await import('./local-test-stack.mjs');
  const chain = () =>
    new Map([
      [process.pid, 40],
      [40, 30],
      [30, 20],
      [20, 1],
    ]);
  const names = (top) => () =>
    new Map([
      [40, 'node'],
      [30, '/bin/zsh'],
      [20, top],
    ]);
  assert.deepEqual(
    agentOwner(chain, names('agent'), () => ({ startedAt: 42 })),
    { pid: 20, startedAt: 42 },
    'a start records the first process above it that is not a shell or launcher: the agent',
  );
  const nested = () =>
    new Map([
      [process.pid, 50],
      [50, 40],
      [40, 30],
      [30, 20],
      [20, 1],
    ]);
  assert.deepEqual(
    agentOwner(
      nested,
      () =>
        new Map([
          [50, 'pnpm'],
          [40, 'bash'],
          [30, '-zsh'],
          [20, 'agent'],
        ]),
      () => ({ startedAt: 7 }),
    ),
    { pid: 20, startedAt: 7 },
    'a shell inside a shell is passed over too: the owner is never a shell that ends with its command',
  );
  assert.equal(agentOwner(chain, names('zsh')), null, 'only launchers up to launchd: no owner, the folder test decides');
  assert.equal(
    agentOwner(chain, names('agent'), () => null),
    null,
    'an agent whose start time cannot be read records none',
  );

  console.log('local-test-stack: a slot whose owner is gone is taken back, and a live owner keeps its own');
}

// The owner's vendor keys (the box's sealed vendors.local.json): a service gets them only when its own switch asks, and no
// refusal ever carries a value.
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
  const prior = { wallet: process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET, screener: process.env.LOCAL_STACK_PAY_SCREENER };
  try {
    delete process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET;
    delete process.env.LOCAL_STACK_PAY_SCREENER;
    const plain = localTestServiceEnvs(PLAN_SECRETS);
    for (const { name, env } of plain)
      for (const key of [...names, 'OPENSANCTIONS_API_KEY']) assert.equal(env[key], undefined, `${name} gets no ${key} by default`);
    assert.equal(envOf(plain, 'protocol').PROTOCOL_EMBEDDED_WALLET_PROVIDER, 'TEST:test');
    assert.equal(envOf(plain, 'pay').PAY_SCREENING_SCREENER, 'local-test');
    // With the switch and no sealed file in this state folder, the start stops, naming the switch and the file.
    process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET = 'turnkey';
    assert.throws(() => localTestServiceEnvs(PLAN_SECRETS), /LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET=turnkey needs TURNKEY_ORGANIZATION_ID/);
    delete process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET;
    process.env.LOCAL_STACK_PAY_SCREENER = 'opensanctions';
    assert.throws(() => localTestServiceEnvs(PLAN_SECRETS), /LOCAL_STACK_PAY_SCREENER=opensanctions needs OPENSANCTIONS_API_KEY/);
  } finally {
    for (const [key, value] of [
      ['LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET', prior.wallet],
      ['LOCAL_STACK_PAY_SCREENER', prior.screener],
    ])
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  }
}

// 25. Beta-profile static invariants (#12371):
// (1) every /api/<module> the shown rooms in beta-screens.json read is enabled in PROFILES['launch-desk'];
// (2) every start* helper in local-test-stack.mjs calls stopForNewBuild and records its build;
// (3) every outside host in the beta's stack settings passes BETA_ROUND_HOSTS.
// Each invariant is also verified to fail on a planted fault.
{
  const { parseSync } = await import('oxc-parser');
  const { PROFILES } = await import('./local-stack-profile.mjs');
  const { recordName } = await import('../codemod/call-records/index.mjs');
  const { UPSTREAMS } = await tsImport('../../services/svc-edge/src/routes.ts', import.meta.url);
  const { betaRoomList } = await tsImport('../../apps/customer/src/app/beta-volt.ts', import.meta.url);
  const { betaOffFeatureFor } = await tsImport('../../apps/customer/src/app/feature-registry.ts', import.meta.url);
  const { BETA_OWN_HOSTS, BETA_ROUND_HOSTS, betaPaths, outsideAddresses, stackEnv } = await import('../beta/beta-host.mjs');
  const { customerSiteEnv, localTestServiceEnvs, PLAN_SECRETS, testVenueEnv, testWalletProviderEnv } =
    await import('./local-test-stack.mjs');
  const { hlSource, testVenueId, userVenueKind } = await import('./local-test-venue.mjs');

  const readTextFile = (file) => readFileSync(file, 'utf8');
  const custSrc = join(repo, 'apps', 'customer', 'src');

  // --- (1) Launch-desk profile covers every /api/<module> read by shown beta-screens.json rooms (#11940, #12371) ---
  const betaRoomsJson = JSON.parse(readTextFile(join(custSrc, 'app', 'beta-screens.json'))).rooms;
  const allRooms = [];
  for (const area of ['public', 'home', 'money', 'trade', 'pay', 'more', 'person', 'team', 'web3']) {
    const mod = await tsImport(`../../apps/customer/src/app/rooms/${area}.ts`, import.meta.url);
    allRooms.push(...mod[`${area}Rooms`]);
  }
  const roomByPath = new Map(allRooms.map((r) => [r.path, r]));
  const prevBeta = globalThis.__BETA_VOLT_ROOMS__;
  let shownBetaRooms;
  try {
    globalThis.__BETA_VOLT_ROOMS__ = betaRoomList(betaRoomsJson, allRooms);
    const EVERY_NEED = { business: true, venue: true, staking: true, vaults: true };
    shownBetaRooms = betaRoomsJson.filter((p) => !betaOffFeatureFor(p, EVERY_NEED));
  } finally {
    if (prevBeta === undefined) delete globalThis.__BETA_VOLT_ROOMS__;
    else globalThis.__BETA_VOLT_ROOMS__ = prevBeta;
  }
  assert.ok(shownBetaRooms.length >= 60, `expected beta rooms, got ${shownBetaRooms.length}`);

  const resolveLocal = (fromFile, spec) => {
    if (!spec.startsWith('.')) return null;
    const base = resolve(dirname(fromFile), spec);
    for (const c of [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      join(base, 'index.ts'),
      join(base, 'index.tsx'),
      join(base, 'index.js'),
    ]) {
      if (existsSync(c) && statSync(c).isFile()) return c;
    }
    return null;
  };

  // Screen id -> entry file from apps/customer/src/app/screens.ts
  const screensFile = join(custSrc, 'app', 'screens.ts');
  const screenEntry = new Map();
  for (const m of readTextFile(screensFile).matchAll(/['"]?([a-z/-]+)['"]?\s*:\s*\(\)\s*=>\s*import\(['"]([^'"]+)['"]\)/g)) {
    const resolved = resolveLocal(screensFile, m[2]);
    if (resolved) screenEntry.set(m[1], resolved);
  }

  // Every non-screen (or AccountRoutes) room path -> its entry component file(s).
  // Every shown room in beta-screens.json must resolve here or through screens.ts; an unmapped room fails the test.
  const routeEntries = (routePath) => {
    const room = roomByPath.get(routePath);
    assert.ok(room, `beta-screens.json room ${routePath} is missing from apps/customer/src/app/rooms/`);
    if (room.screen && room.screen !== 'account') {
      const entry = screenEntry.get(room.screen);
      assert.ok(entry, `screen ${room.screen} for ${routePath} is missing from screens.ts`);
      return [entry];
    }
    const at = (...rels) => rels.map((rel) => join(custSrc, rel));
    if (routePath === '/') return at('features/trade/screen/futures/index.tsx');
    if (routePath === '/register') return at('features/public/way-in/WayInSheet.tsx');
    if (routePath === '/confirm-email') return at('features/public/ConfirmEmail.tsx');
    if (routePath === '/login') return at('features/public/AuthForm.tsx');
    if (routePath === '/findPwd' || routePath === '/completePasswordReset') return at('features/public/PasswordRecovery.tsx');
    if (routePath === '/help' || routePath === '/helpdetail') return at('features/public/PublicHelp.tsx');
    if (routePath === '/help/official-channels') return at('features/public/help/OfficialChannelsRoom.tsx');
    if (routePath === '/help/mule-policy') return at('features/public/help/MulePolicyRoom.tsx');
    if (routePath === '/developers' || routePath.startsWith('/developers/')) return at('features/developers/DevelopersRoutes.tsx');
    if (routePath === '/status') return at('features/public/status-room/StatusRoom.tsx');
    if (routePath === '/notice') return at('features/public/notices/NoticeRoom.tsx');
    if (routePath === '/fees') return at('features/public/FeesPage.tsx');
    if (routePath === '/fees/my-tier') return at('features/public/MyTierPage.tsx');
    if (routePath === '/support/guest/request') return at('features/more/guest-request/GuestRequestRoom.tsx');
    if (routePath === '/support/guest/verify') return at('features/more/GuestVerify.tsx');
    if (routePath === '/support' || routePath.startsWith('/support/')) return at('features/more/Support.tsx');
    if (routePath === '/uc/account') return at('features/account/Account.tsx');
    if (routePath === '/account/investing') return at('features/account/overview/AccountOverview.tsx');
    if (routePath === '/uc/safe') return at('features/account/Security.tsx');
    if (routePath === '/uc/safe/api-keys') return at('features/account/ApiKeys.tsx');
    if (routePath === '/uc/safe/api-keys/new') return at('features/account/ApiKeyCreate.tsx');
    if (routePath === '/uc/safe/api-keys/:keyId') return at('features/account/ApiKeyDetail.tsx');
    if (routePath === '/uc/safe/compromised') return at('features/account/Compromised.tsx');
    if (routePath === '/uc/safe/staff-access') return at('features/account/StaffAccess.tsx');
    if (routePath === '/uc/safe/post-quantum') return at('features/protocol/post-quantum/PostQuantumRoom.tsx');
    if (routePath === '/verification') return at('features/account/Verification.tsx');
    if (routePath === '/view') return at('features/account/View.tsx');
    if (routePath === '/identbusiness') return at('features/account/BusinessVerification.tsx');
    if (routePath === '/wallet') return at('features/protocol/wallet/WalletHomeRoom.tsx');
    if (routePath === '/wallet/embedded') return at('features/protocol/embedded-wallet/EmbeddedWalletRoom.tsx');
    if (routePath === '/wallet/send') return at('features/protocol/wallet/SendRoom.tsx');
    if (routePath === '/wallet/venue') return at('features/protocol/venue-wallet/VenueWalletRoom.tsx');
    if (routePath === '/uc/assets') return at('features/money/SupportedAssets.tsx');
    if (routePath === '/bank/spaces') return at('features/money/spaces/SpacesRoom.tsx');
    if (routePath === '/bank/cards') return at('features/money/cards-room/CardsRoom.tsx');
    if (routePath === '/bank/ramps/new') return at('features/money/add-money/AddMoneyRoom.tsx');
    if (routePath === '/trade/account') return at('features/trade/account/TradingAccountSheet.tsx');
    if (routePath === '/trade/analytics/:pair') return at('features/trade/market-analytics/MarketAnalyticsRoom.tsx');
    // The old Trade address forwards to the room under Developers (issue 14349).
    if (routePath === '/developers/downloads' || routePath === '/trade/markets/downloads')
      return at('features/developers/data-downloads/DataDownloadsRoom.tsx');
    if (routePath === '/trade/orders')
      return at(
        'features/trade/orders/OrderHistoryRoom.tsx',
        'features/trade/orders/VenueOrders.tsx',
        'features/trade/orders/FuturesOrdersRoom.tsx',
      );
    if (routePath === '/trade/orders/:id')
      return at(
        'features/trade/orders/OrderDetailRoom.tsx',
        'features/trade/orders/VenueOrders.tsx',
        'features/trade/orders/FuturesOrderDetail.tsx',
      );
    if (routePath === '/trade/positions')
      return at(
        'features/trade/positions/AllVenuesPositions.tsx',
        'features/trade/screen/futures/VenueBlotter.tsx',
        'features/trade/screen/perps/PerpsFrame.tsx',
      );
    if (routePath === '/trade/screener')
      return at('features/trade/screen/perps/DeskScanner.tsx', 'features/trade/screen/perps/PerpsFrame.tsx');
    if (routePath === '/p2p' || routePath === '/uc/order') return at('features/pay/P2P.tsx');
    if (routePath === '/pay/developer') return at('features/pay/portal/MerchantPortal.tsx');
    if (routePath === '/learn') return at('features/more/learn/LearnRoom.tsx');
    if (routePath === '/academy/:slug') return at('features/more/academy-reader/AcademyReaderRoom.tsx');
    if (routePath === '/agents') return at('features/more/agents-room/AgentsRoom.tsx');
    if (routePath === '/agents/:agentId') return at('features/more/agent-room/OwnAgentRoom.tsx');
    if (routePath === '/agents/connect') return at('features/more/AgentConnect.tsx');
    if (routePath === '/agents/new') return at('features/more/AgentBuilder.tsx');
    assert.fail(`unmapped shown beta-screens.json room: ${routePath}`);
  };

  // Published contracts record name -> module name
  const recordModule = new Map();
  const procDir = join(repo, 'packages', 'contracts', 'procedures');
  for (const f of readdirSync(procDir).filter((x) => x.endsWith('.schema.json'))) {
    const { procedures } = JSON.parse(readTextFile(join(procDir, f)));
    for (const r of Object.values(procedures)) if (r.module && r.path) recordModule.set(recordName(r.module, r.path), r.module);
  }

  // Edge /api/<module> -> stack service name (from svc-edge UPSTREAMS + EDGE_UPSTREAMS)
  const moduleToService = new Map([
    ['v1', 'trade'],
    ['edge', 'edge'],
  ]);
  for (const u of UPSTREAMS) {
    if (!/^\/api\/[a-z0-9-]+$/.test(u.prefix)) continue;
    moduleToService.set(u.prefix.slice('/api/'.length), u.envVar.replace(/_URL$/, '').toLowerCase().replaceAll('_', '-'));
  }

  // Symbol-aware AST analysis of a TS/TSX file: tracks which imports, property calls, and API modules each top-level
  // declaration uses, so importing a small helper (e.g. positionPath) never pulls in unrelated components in that file.
  const hiddenPathSegment = (node) => {
    if (node?.type !== 'CallExpression') return null;
    const callee = node.callee;
    const name =
      callee?.type === 'Identifier' ? callee.name : callee?.type === 'MemberExpression' && !callee.computed ? callee.property?.name : null;
    if (name !== 'isHiddenPath' || node.arguments[0]?.type !== 'Literal' || typeof node.arguments[0].value !== 'string') return null;
    return /^\/([a-z0-9-]+)/.exec(node.arguments[0].value)?.[1] ?? null;
  };

  const negatedHiddenSegments = (expr) => {
    const out = new Set();
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'UnaryExpression' && n.operator === '!') {
        const seg = hiddenPathSegment(n.argument);
        if (seg) out.add(seg);
        return;
      }
      if (n.type === 'LogicalExpression' && (n.operator === '&&' || n.operator === '||')) {
        visit(n.left);
        visit(n.right);
      }
    };
    visit(expr);
    return out;
  };

  const positiveHiddenSegments = (expr) => {
    const out = new Set();
    const visit = (n) => {
      if (!n || typeof n !== 'object') return;
      const seg = hiddenPathSegment(n);
      if (seg) {
        out.add(seg);
        return;
      }
      if (n.type === 'LogicalExpression' && n.operator === '||') {
        visit(n.left);
        visit(n.right);
      }
    };
    visit(expr);
    return out;
  };

  const collectRefsAndCalls = (rootNode) => {
    const refs = new Set();
    const directMods = new Set();
    const methodMods = new Map();
    const calledProps = new Set();
    const hiddenModules = new Set();

    const walk = (node, propName, activeHidden) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) {
        for (const item of node) walk(item, propName, activeHidden);
        return;
      }
      // Track early-return guard: `if (... || isHiddenPath('/token')) return ...;`
      if (node.type === 'BlockStatement') {
        let blockHidden = activeHidden;
        for (const stmt of node.body) {
          walk(stmt, propName, blockHidden);
          if (stmt.type === 'IfStatement') {
            const pos = positiveHiddenSegments(stmt.test);
            const cons = stmt.consequent;
            const returns =
              cons?.type === 'ReturnStatement' || (cons?.type === 'BlockStatement' && cons.body.some((s) => s.type === 'ReturnStatement'));
            if (pos.size && returns) blockHidden = new Set([...blockHidden, ...pos]);
          }
        }
        return;
      }
      // Track ternary / if guard: `!isHiddenPath('/campaigns') ? <Campaigns /> : ...`
      if (node.type === 'ConditionalExpression' || node.type === 'IfStatement') {
        walk(node.test, propName, activeHidden);
        const neg = negatedHiddenSegments(node.test);
        const pos = positiveHiddenSegments(node.test);
        // If guarded by `!isHiddenPath('/campaigns')` (where '/campaigns' is hidden on beta), skip the consequent for beta!
        if (!neg.size) walk(node.consequent, propName, activeHidden);
        else {
          for (const seg of neg) hiddenModules.add(seg);
        }
        if (node.alternate) {
          if (!pos.size) walk(node.alternate, propName, activeHidden);
          else {
            for (const seg of pos) hiddenModules.add(seg);
          }
        }
        return;
      }
      if (node.type === 'Identifier') refs.add(node.name);
      if (node.type === 'JSXIdentifier') refs.add(node.name);
      let nextProp = propName;
      if (
        node.type === 'Property' &&
        node.key?.type === 'Identifier' &&
        (node.value?.type === 'ArrowFunctionExpression' || node.value?.type === 'FunctionExpression')
      ) {
        nextProp = node.key.name;
      }
      if (node.type === 'MemberExpression' && !node.computed && node.property?.type === 'Identifier') {
        calledProps.add(node.property.name);
      }
      if (node.type === 'CallExpression') {
        const seg = hiddenPathSegment(node);
        if (seg) hiddenModules.add(seg);
        const callee = node.callee;
        const calleeName =
          callee?.type === 'Identifier'
            ? callee.name
            : callee?.type === 'MemberExpression' && !callee.computed
              ? callee.property?.name
              : null;
        const recordMod = (mod) => {
          if (!mod || activeHidden.has(mod)) return;
          if (nextProp) {
            if (!methodMods.has(nextProp)) methodMods.set(nextProp, new Set());
            methodMods.get(nextProp).add(mod);
          } else {
            directMods.add(mod);
          }
        };
        if (
          (calleeName === 'query' || calleeName === 'mutate' || calleeName === 'plain' || calleeName === 'scopedRest') &&
          node.arguments[0]?.type === 'Literal' &&
          typeof node.arguments[0].value === 'string'
        ) {
          recordMod(node.arguments[0].value);
        }
        if (calleeName === 'rest') recordMod('trade');
        if (calleeName === 'call' && node.arguments[0]?.type === 'Identifier') recordMod(recordModule.get(node.arguments[0].name));
        if (calleeName === 'callAs' && node.arguments[1]?.type === 'Identifier') recordMod(recordModule.get(node.arguments[1].name));
        if (calleeName === 'fetch' && node.arguments[0]) {
          const a0 = node.arguments[0];
          const raw =
            a0.type === 'Literal' && typeof a0.value === 'string'
              ? a0.value
              : a0.type === 'TemplateLiteral'
                ? (a0.quasis[0]?.value?.cooked ?? '')
                : '';
          const m = /^\/api\/([a-z0-9-]+)/.exec(raw);
          if (m) recordMod(m[1]);
        }
        if (calleeName !== 'call' && calleeName !== 'callAs') {
          for (const arg of node.arguments) {
            if (arg?.type === 'Identifier' && recordModule.has(arg.name)) recordMod(recordModule.get(arg.name));
          }
        }
      }
      for (const [k, v] of Object.entries(node)) {
        if (k === 'start' || k === 'end' || k === 'type') continue;
        if (node.type === 'Property' && k === 'key' && !node.computed && !node.shorthand) continue;
        if (node.type === 'MemberExpression' && k === 'property' && !node.computed) continue;
        if (node.type === 'JSXAttribute' && k === 'name') continue;
        if (v && typeof v === 'object') walk(v, nextProp, activeHidden);
      }
    };
    walk(rootNode, null, new Set());
    return { refs, directMods, methodMods, calledProps, hiddenModules };
  };

  const moduleCache = new Map();
  const analyzeTsModule = (file, overrideSrc = null) => {
    if (!overrideSrc && moduleCache.has(file)) return moduleCache.get(file);
    const src = overrideSrc ?? readTextFile(file);
    const parsed = parseSync(file, src);
    const localImports = new Map(); // localName -> { file, importedName }
    const sideEffectImports = [];
    for (const imp of parsed.module.staticImports) {
      if (imp.entries.length && imp.entries.every((e) => e.isType)) continue;
      const target = resolveLocal(file, imp.moduleRequest.value);
      if (!target) continue;
      if (!imp.entries.length) {
        sideEffectImports.push(target);
        continue;
      }
      for (const e of imp.entries) {
        if (e.isType) continue;
        const importedName =
          e.importName.kind === 'NamespaceObject' ? '*' : e.importName.kind === 'Default' ? 'default' : (e.importName.name ?? '*');
        localImports.set(e.localName.value, { file: target, name: importedName });
      }
    }
    const reexports = new Map(); // exportedName -> [{ file, name }]
    const starReexports = [];
    for (const exp of parsed.module.staticExports) {
      for (const e of exp.entries) {
        if (e.isType || !e.moduleRequest) continue;
        const target = resolveLocal(file, e.moduleRequest.value);
        if (!target) continue;
        if (e.importName.kind === 'AllButDefault' || e.exportName.kind === 'None') starReexports.push(target);
        else {
          const expName = e.exportName.name ?? 'default';
          const impName = e.importName.kind === 'Default' ? 'default' : (e.importName.name ?? '*');
          if (!reexports.has(expName)) reexports.set(expName, []);
          reexports.get(expName).push({ file: target, name: impName });
        }
      }
    }

    // Index each top-level declaration by its local name and export name
    const decls = new Map(); // localName -> analysis
    const exportsMap = new Map(); // exportName -> localName
    const topLevelEffects = [];
    const addDecl = (name, node) => {
      const analysis = collectRefsAndCalls(node);
      decls.set(name, analysis);
    };
    const indexDeclNode = (node, exportedAs = null) => {
      if (!node) return;
      if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
        const name = node.id?.name ?? '__default__';
        addDecl(name, node);
        if (exportedAs) exportsMap.set(exportedAs, name);
      } else if (node.type === 'VariableDeclaration') {
        for (const d of node.declarations) {
          if (d.id?.type === 'Identifier') {
            addDecl(d.id.name, d.init ?? d);
            if (exportedAs) exportsMap.set(exportedAs, d.id.name);
          } else {
            topLevelEffects.push(collectRefsAndCalls(d));
          }
        }
      } else if (exportedAs) {
        addDecl('__default__', node);
        exportsMap.set(exportedAs, '__default__');
      }
    };
    for (const stmt of parsed.program.body) {
      if (stmt.type === 'ImportDeclaration' || stmt.type === 'ExportAllDeclaration') continue;
      if (stmt.type === 'TSTypeAliasDeclaration' || stmt.type === 'TSInterfaceDeclaration') continue;
      if (stmt.type === 'ExportDefaultDeclaration') {
        indexDeclNode(stmt.declaration, 'default');
      } else if (stmt.type === 'ExportNamedDeclaration') {
        if (stmt.source) continue;
        if (stmt.declaration) {
          if (stmt.declaration.type === 'VariableDeclaration') {
            for (const d of stmt.declaration.declarations) {
              if (d.id?.type === 'Identifier') {
                addDecl(d.id.name, d.init ?? d);
                exportsMap.set(d.id.name, d.id.name);
              }
            }
          } else if (stmt.declaration.id?.name) {
            indexDeclNode(stmt.declaration, stmt.declaration.id.name);
          }
        }
        for (const spec of stmt.specifiers ?? []) {
          if (spec.exportKind === 'type') continue;
          const local = spec.local?.name;
          const exp = spec.exported?.name ?? local;
          if (local && exp) exportsMap.set(exp, local);
        }
      } else if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration' || stmt.type === 'VariableDeclaration') {
        indexDeclNode(stmt, null);
      } else {
        topLevelEffects.push(collectRefsAndCalls(stmt));
      }
    }
    const info = { localImports, sideEffectImports, reexports, starReexports, decls, exportsMap, topLevelEffects };
    if (!overrideSrc) moduleCache.set(file, info);
    return info;
  };

  /**
   * Traces every /api/<module> reachable from `roots` and returns any module whose stack service is not in `profileServices`.
   * Pure over `profileServices` and optional `overrides` (Map<absFile, source>) so planted-fault tests run in memory.
   */
  const checkBetaModulesAgainstProfile = (roots, profileServices, overrides = new Map()) => {
    const on = new Set(profileServices);
    const getMod = (file) => (overrides.has(file) ? analyzeTsModule(file, overrides.get(file)) : analyzeTsModule(file));
    const visitedDecls = new Set(); // file#localName
    const visitedAll = new Set(); // files visited whole
    const queue = roots.map((file) => ({ file, exportName: '*' }));
    const activeAnalyses = []; // { file, analysis }

    const visitLocal = (file, mod, localName) => {
      const key = `${file}#${localName}`;
      if (visitedDecls.has(key)) return;
      visitedDecls.add(key);
      if (mod.localImports.has(localName)) {
        const imp = mod.localImports.get(localName);
        queue.push({ file: imp.file, exportName: imp.name });
        return;
      }
      const analysis = mod.decls.get(localName);
      if (!analysis) return;
      activeAnalyses.push({ file, analysis });
      for (const ref of analysis.refs) {
        if (mod.decls.has(ref) || mod.localImports.has(ref)) visitLocal(file, mod, ref);
      }
    };

    while (queue.length) {
      const { file, exportName } = queue.pop();
      const mod = getMod(file);
      if (exportName === '*') {
        if (visitedAll.has(file)) continue;
        visitedAll.add(file);
        for (const se of mod.sideEffectImports) queue.push({ file: se, exportName: '*' });
        for (const eff of mod.topLevelEffects) {
          activeAnalyses.push({ file, analysis: eff });
          for (const ref of eff.refs) if (mod.decls.has(ref) || mod.localImports.has(ref)) visitLocal(file, mod, ref);
        }
        for (const localName of mod.decls.keys()) visitLocal(file, mod, localName);
        for (const list of mod.reexports.values()) for (const r of list) queue.push({ file: r.file, exportName: r.name });
        for (const s of mod.starReexports) queue.push({ file: s, exportName: '*' });
        continue;
      }
      if (mod.exportsMap.has(exportName)) {
        visitLocal(file, mod, mod.exportsMap.get(exportName));
      } else if (mod.reexports.has(exportName)) {
        for (const r of mod.reexports.get(exportName)) queue.push({ file: r.file, exportName: r.name });
      } else {
        for (const s of mod.starReexports) queue.push({ file: s, exportName });
      }
    }

    const calledProps = new Set();
    for (const { analysis } of activeAnalyses) for (const p of analysis.calledProps) calledProps.add(p);

    const moduleFiles = new Map();
    for (const { file, analysis } of activeAnalyses) {
      const rel = file.startsWith(custSrc) ? file.slice(custSrc.length + 1) : file;
      const record = (m) => {
        if (m === 'v2' || m === 'ledger') return;
        if (analysis.hiddenModules.has(m)) return;
        if (!moduleFiles.has(m)) moduleFiles.set(m, new Set());
        moduleFiles.get(m).add(rel);
      };
      for (const m of analysis.directMods) record(m);
      for (const [prop, mods] of analysis.methodMods) if (calledProps.has(prop)) for (const m of mods) record(m);
    }

    const missing = [];
    for (const [modName, files] of [...moduleFiles.entries()].sort()) {
      const svc = moduleToService.get(modName);
      if (!svc || !on.has(svc)) missing.push({ module: modName, service: svc ?? null, files: [...files].sort() });
    }
    return { modules: [...moduleFiles.keys()].sort(), missing };
  };

  const betaRoots = [
    ...new Set([
      ...shownBetaRooms.flatMap(routeEntries),
      join(custSrc, 'app', 'Shell.tsx'),
      join(custSrc, 'app', 'TopBar.tsx'),
      join(custSrc, 'app', 'TopSearch.tsx'),
      join(custSrc, 'app', 'AccountMenu.tsx'),
      join(custSrc, 'app', 'BetaAccess.ts'),
      join(custSrc, 'app', 'Web3Shell.tsx'),
      join(custSrc, 'features', 'session', 'session.tsx'),
    ]),
  ];
  for (const root of betaRoots) assert.ok(existsSync(root), `missing beta room root ${root}`);

  const betaCheck = checkBetaModulesAgainstProfile(betaRoots, PROFILES['launch-desk']);
  assert.ok(betaCheck.modules.includes('tax'), 'beta rooms reach svc-tax (/money/pnl)');
  assert.ok(betaCheck.modules.includes('support'), 'beta rooms reach svc-support (/support)');
  assert.ok(betaCheck.modules.includes('agents'), 'beta rooms reach svc-agents (/agents)');
  assert.ok(betaCheck.modules.includes('p2p'), 'beta rooms reach svc-p2p (/p2p, /uc/order)');
  assert.deepEqual(
    betaCheck.missing,
    [],
    `beta rooms read /api/<module> not enabled in PROFILES['launch-desk']: ${JSON.stringify(betaCheck.missing)}`,
  );

  // Planted faults for (1): removing tax (#11940), removing agents or p2p, adding an off-profile call, or dropping a guard.
  for (const dropped of ['tax', 'agents', 'p2p']) {
    const fault = checkBetaModulesAgainstProfile(
      betaRoots,
      PROFILES['launch-desk'].filter((s) => s !== dropped),
    );
    assert.ok(
      fault.missing.some((x) => x.service === dropped),
      `planted fault: removing ${dropped} from launch-desk must fail`,
    );
  }
  // An off-profile service's call (market's: academy is on the beta's profile) from a beta room fails.
  const plantedOff = join(custSrc, 'features', 'home', 'screen', 'index.tsx');
  const offFault = checkBetaModulesAgainstProfile(
    betaRoots,
    PROFILES['launch-desk'],
    new Map([[plantedOff, `export default function Home() { return fetch('/api/market/trpc/listings.list'); }`]]),
  );
  assert.ok(
    offFault.missing.some((x) => x.module === 'market'),
    'planted fault: an /api/market call from a beta room must fail',
  );
  const roomStateFile = join(custSrc, 'features', 'more', 'screen', 'room-state.ts');
  const unguardedMarketFault = checkBetaModulesAgainstProfile(
    betaRoots,
    PROFILES['launch-desk'],
    new Map([[roomStateFile, `export function useRoomStates() { return api.plain('market', '/health', s); }`]]),
  );
  assert.ok(
    unguardedMarketFault.missing.some((x) => x.module === 'market'),
    'planted fault: unguarded market health poll on /more must fail',
  );
  console.log('local-test-stack: launch-desk profile serves every /api/<module> the beta rooms read (and fails on planted faults)');

  // --- (2) Every start* helper in local-test-stack.mjs calls stopForNewBuild and records its build (#10842, #10992, #12371) ---
  // Only plumbing utilities and external infra binaries (nats-server, anvil whose restart wipes chain state) are excluded.
  const NON_BUILT_STARTS = new Set(['startProc', 'startDependencies', 'startServices', 'startNats', 'startTestChain', 'startNewAnvil']);
  const checkStartHelpersStopForNewBuild = (srcText) => {
    const parsed = parseSync('local-test-stack.mjs', srcText);
    const findings = [];
    const checked = [];
    const collectCallsAndIds = (node) => {
      const ids = new Set();
      const calls = [];
      const walk = (n) => {
        if (!n || typeof n !== 'object') return;
        if (Array.isArray(n)) {
          for (const x of n) walk(x);
          return;
        }
        if (n.type === 'Identifier') ids.add(n.name);
        if (n.type === 'CallExpression') calls.push(n);
        for (const [k, v] of Object.entries(n)) if (k !== 'start' && k !== 'end' && k !== 'type' && v && typeof v === 'object') walk(v);
      };
      walk(node);
      return { ids, calls };
    };
    for (const stmt of parsed.program.body) {
      const fn =
        stmt.type === 'FunctionDeclaration'
          ? stmt
          : stmt.type === 'ExportNamedDeclaration' && stmt.declaration?.type === 'FunctionDeclaration'
            ? stmt.declaration
            : null;
      const name = fn?.id?.name;
      if (!name || !/^start[A-Z]/.test(name) || NON_BUILT_STARTS.has(name)) continue;
      checked.push(name);
      const { ids, calls } = collectCallsAndIds(fn);
      const callsStop =
        ids.has('stopForNewBuild') &&
        calls.some((c) => {
          const callee = c.callee?.type === 'Identifier' ? c.callee.name : null;
          return callee === 'stopForNewBuild' || callee === 'stop';
        });
      if (!callsStop) findings.push(`${name} does not call stopForNewBuild`);
      const procCall = calls.find((c) => c.callee?.type === 'Identifier' && c.callee.name === 'startProc');
      const recordsBuild = procCall && procCall.arguments.length >= 5 && collectCallsAndIds(procCall.arguments[4]).ids.has('build');
      if (!recordsBuild) findings.push(`${name} does not record build in startProc`);
    }
    return { checked, findings };
  };

  const stackText = readTextFile(script);
  const helpersCheck = checkStartHelpersStopForNewBuild(stackText);
  assert.ok(helpersCheck.checked.length >= 10, `expected >= 10 start* helpers, got ${helpersCheck.checked.join(', ')}`);
  assert.deepEqual(helpersCheck.findings, [], `start* helpers missing stopForNewBuild/build: ${helpersCheck.findings.join('; ')}`);

  // Planted faults for (2): a helper omitting stopForNewBuild, and one omitting { build } in startProc.
  const plantedNoStop = checkStartHelpersStopForNewBuild(
    `${stackText}\nasync function startPlantedHelper() { startProc('planted', [process.execPath, SCRIPT, '__serve-planted'], baseEnv(), REPO, { build }); }\n`,
  );
  assert.ok(
    plantedNoStop.findings.some((f) => /startPlantedHelper does not call stopForNewBuild/.test(f)),
    'planted fault: start* helper without stopForNewBuild must fail',
  );
  const plantedNoBuild = checkStartHelpersStopForNewBuild(
    `${stackText}\nasync function startPlantedNoBuild({ stop = stopForNewBuild } = {}) { await stop('p', {}, build, 1); startProc('p', [process.execPath], baseEnv(), REPO); }\n`,
  );
  assert.ok(
    plantedNoBuild.findings.some((f) => /startPlantedNoBuild does not record build/.test(f)),
    'planted fault: start* helper without build in startProc must fail',
  );
  console.log('local-test-stack: every start* helper calls stopForNewBuild and records build (and fails on planted faults)');

  // --- (3) Every outside host in the beta's stack settings passes BETA_ROUND_HOSTS (#11417, #12371) ---
  const beta = stackEnv(betaPaths('/home/x'), {}, false, null);
  const savedBeta = Object.fromEntries(Object.keys(beta).map((k) => [k, process.env[k]]));
  let betaProcessEnvs;
  try {
    Object.assign(process.env, beta);
    const launchSet = new Set(PROFILES['launch-desk']);
    betaProcessEnvs = [
      { name: 'beta-stackEnv', env: beta },
      ...localTestServiceEnvs(PLAN_SECRETS).filter((s) => launchSet.has(s.name)),
      { name: 'test-wallet-provider', env: testWalletProviderEnv(beta) },
      { name: 'customer', env: customerSiteEnv(beta) },
      {
        name: 'test-venue',
        env: testVenueEnv({
          kind: userVenueKind(beta.LOCAL_STACK_USER_VENUE) ?? '',
          hl: hlSource(beta),
          venueId: testVenueId(beta.LOCAL_STACK_TEST_VENUE_ID) ?? '',
          chain: null,
          env: beta,
        }),
      },
    ];
  } finally {
    for (const [k, v] of Object.entries(savedBeta)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  const betaHostFindings = (procs, allow) =>
    procs.flatMap(({ name, env }) => outsideAddresses(Object.entries(env), allow).map((hit) => ({ process: name, ...hit })));

  assert.deepEqual(
    betaHostFindings(betaProcessEnvs, BETA_ROUND_HOSTS),
    [],
    'every outside host in the beta stack settings and launch-desk process envs passes BETA_ROUND_HOSTS',
  );

  // Planted faults for (3):
  // - Replay of #11417: BETA_OWN_HOSTS lacks the Arbitrum Sepolia RPC host in test-wallet-provider's TEST_WALLET_PROVIDER_RPC_URLS.
  const replay11417 = betaHostFindings(betaProcessEnvs, BETA_OWN_HOSTS);
  assert.ok(
    replay11417.some((f) => f.process === 'test-wallet-provider' && f.key === 'TEST_WALLET_PROVIDER_RPC_URLS'),
    'planted fault (#11417): missing RPC host in allowlist must fail',
  );
  // - An unlisted outside host (not loopback or RFC 2606 reserved) planted in a beta setting fails against BETA_ROUND_HOSTS.
  const plantedHost = betaHostFindings(
    [...betaProcessEnvs, { name: 'planted', env: { EXTRA_RPC_URL: 'https://rpc.unlisted-testnet.xyz/rpc' } }],
    BETA_ROUND_HOSTS,
  );
  assert.ok(
    plantedHost.some((f) => f.process === 'planted' && f.host === 'rpc.unlisted-testnet.xyz'),
    'planted fault: an unlisted outside host must fail against BETA_ROUND_HOSTS',
  );
  console.log('local-test-stack: every outside host in beta stack settings passes BETA_ROUND_HOSTS (and fails on planted faults)');
}

// Local and hosted stacks mint a per-host secret TRADE_AGENT_KEY_SEED in secrets.json instead of passing the
// public TEST phrase from tooling/profiles/test-owner-values/trade.json.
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
