// tooling-tests: alone. It takes the checkout's index.lock, and finds a free port that a child then binds, which a file
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, {
  closeSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { enableCompileCache, flushCompileCache, syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tsImport } from 'tsx/esm/api';

const here = dirname(fileURLToPath(import.meta.url));
/** As this file was started: some checks below change `process.env` for a moment, and no script they don't mean may start with that. */
const startEnv = { ...process.env };
function homeEnv(home, extra = {}) {
  const { LOCAL_STACK_STATE: _state, ...env } = startEnv;
  return { ...env, ...extra, HOME: home };
}
const script = resolve(here, 'local-test-stack.mjs');

/** Parts of this file run side by side, so the first that fails ends the others: what they made and started goes here. */
const TEMP = mkdtempSync(join(tmpdir(), 'local-test-stack-test-'));
const started = new Set();
process.once('exit', () => {
  for (const child of started) child.kill();
  rmSync(TEMP, { recursive: true, force: true });
});
function start(command, args, options) {
  const child = spawn(command, args, options);
  started.add(child);
  child.once('exit', () => started.delete(child));
  return child;
}

/** The TEST profile files are read and parsed once: every list of service settings below asks for all of them many times over. */
const profileDir = resolve(here, '..', 'profiles', 'test-owner-values');
const [readFromDisk, parse] = [fs.readFileSync, JSON.parse];
const profileTexts = new Map();
const profiles = new Map();
fs.readFileSync = (file, options) => {
  if (options !== 'utf8' || typeof file !== 'string' || dirname(file) !== profileDir) return readFromDisk(file, options);
  if (!profileTexts.has(file)) profileTexts.set(file, readFromDisk(file, options));
  const text = profileTexts.get(file);
  if (!profiles.has(text)) profiles.set(text, parse(text));
  return text;
};
JSON.parse = (text, reviver) => (reviver === undefined && profiles.has(text) ? profiles.get(text) : parse(text, reviver));
syncBuiltinESMExports();

/** The script is started 17 times below. Each start takes over what this one import compiled. */
const compiled = join(TEMP, 'compiled');
enableCompileCache(compiled);
await import('./local-test-stack.mjs');
flushCompileCache();
startEnv.NODE_COMPILE_CACHE = compiled;

/** Runs the script to its end beside this file, so that calls that don't need each other go side by side. */
function runScript(args, env) {
  return new Promise((resolve, reject) => {
    const child = start(process.execPath, [script, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = { stdout: '', stderr: '' };
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (text) => (out[name] += text));
    child.once('error', reject);
    child.once('close', (status) => resolve({ status, ...out }));
  });
}

const recordWith = (home, amount = '5') =>
  runScript(['seed-own-record', 'venue', 'test-venue', 'USDT', amount, '--ref', 'test-1'], homeEnv(home));

async function refusesRecords() {
  const home = mkdtempSync(join(TEMP, 'test-'));
  try {
    /** A home of its own, whose stack folder holds a marker of this kind. */
    const homeWith = (kind) => {
      const own = join(home, kind);
      const state = join(own, '.intafaced', 'local-test-stack');
      mkdirSync(join(state, 'run'), { recursive: true });
      writeFileSync(join(state, 'run', 'processes.json'), '{}');
      writeFileSync(join(state, 'LOCAL-TEST-STACK.json'), JSON.stringify({ kind, ports: { postgres: 15460 } }));
      return own;
    };
    const marked = homeWith('intafaced-local-test-stack');
    const badAmounts = ['1e3', '12.5.1', '-5', '0x10'];
    const [unmarked, other, stopped, ...refused] = await Promise.all([
      recordWith(home),
      recordWith(homeWith('something-else')),
      recordWith(marked),
      ...badAmounts.map((bad) => recordWith(marked, bad)),
    ]);
    assert.equal(unmarked.status, 1, unmarked.stderr);
    assert.match(unmarked.stderr, /refusing: marker .* not found/);
    assert.equal(other.status, 1, other.stderr);
    assert.match(other.stderr, /not a local test stack marker/);
    assert.equal(stopped.status, 1, stopped.stderr);
    assert.match(stopped.stderr, /local stack ledger is not running/);
    for (const [i, bad] of badAmounts.entries()) assert.equal(refused[i].status, 2, `${bad}: ${refused[i].stderr}`);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

async function refusesRestarts() {
  const { readProcessIdentity } = await import('./local-test-state.mjs');
  const s2sHome = mkdtempSync(join(TEMP, 's2s-'));
  const child = start('sleep', ['60'], { stdio: 'ignore' });
  try {
    let id = null;
    for (let i = 0; i < 50 && !id; i++) {
      id = readProcessIdentity(child.pid);
      if (!id) await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(id, 'the stand-in ledger process is visible to ps');
    /** Each restart has a home of its own, in which the same ledger runs in the mode that is written down there. */
    const restart = (mode, runsIn) => {
      const own = join(s2sHome, mode || 'unset');
      const run = join(own, '.intafaced', 'local-test-stack', 'run');
      mkdirSync(run, { recursive: true });
      writeFileSync(
        join(run, 'processes.json'),
        JSON.stringify({ ledger: { pid: child.pid, argv: id.command.split(' '), startedAt: new Date(id.startedAt).toISOString() } }),
      );
      if (runsIn) writeFileSync(join(run, 's2s-mode'), `${runsIn}\n`);
      return runScript(['restart', 'ledger'], homeEnv(own, { LOCAL_STACK_S2S: mode }));
    };
    const [unknown, other, unset] = await Promise.all([restart('keypair'), restart('dual'), restart('', 'dual')]);
    assert.equal(unknown.status, 2, unknown.stderr);
    assert.match(unknown.stderr, /LOCAL_STACK_S2S must be off or dual, not "keypair"/);
    assert.equal(other.status, 2, other.stderr);
    assert.match(other.stderr, /services run with LOCAL_STACK_S2S=off \(ledger\); set the same value, or stop the stack first/);
    assert.equal(unset.status, 2, unset.stderr);
    assert.match(unset.stderr, /services run with LOCAL_STACK_S2S=dual \(ledger\)/);
    assert.equal(child.exitCode, null, 'the running service was not stopped');
  } finally {
    child.kill();
    rmSync(s2sHome, { recursive: true, force: true });
  }
}

async function planIsClean() {
  const planHome = mkdtempSync(join(TEMP, 'plan-'));
  try {
    const r = await runScript(['plan', '--json'], homeEnv(planHome));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(/x{32}/.test(r.stdout), false, 'plan output must not carry any secret value');
    for (const sv of JSON.parse(r.stdout).services) assert.equal(sv.url, `http://127.0.0.1:${sv.port}`, `${sv.name} must bind loopback`);
  } finally {
    rmSync(planHome, { recursive: true, force: true });
  }
}

const customerDist = (home, dir) => runScript(['customer-dist', dir], homeEnv(home, { LOCAL_STACK_CUSTOMER_DIST: '' }));
const savedDist = (home) => join(home, '.intafaced', 'local-test-stack', 'customer-dist.json');

async function refusesOtherFolders() {
  const distHome = mkdtempSync(join(TEMP, 'refused-'));
  const outside = mkdtempSync(join(TEMP, 'outside-'));
  try {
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

    const refusals = [
      [outside, /not inside your home folder/],
      [join(distHome, 'sneaky'), /not inside your home folder/],
      [sourceDir, /contains package\.json/],
      [hiddenDir, /hidden folder \(\.intafaced\)/],
      [dotParent, /hidden folder \(\.ssh\)/],
    ];
    const answers = await Promise.all(refusals.map(([arg]) => customerDist(distHome, arg)));
    for (const [i, [arg, re]] of refusals.entries()) {
      const r = answers[i];
      assert.equal(r.status, 1, `${arg}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, re, arg);
      assert.equal(existsSync(savedDist(distHome)), false, `${arg}: must not be saved`);
    }
  } finally {
    rmSync(distHome, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
}

async function servesOnlyTheBuild() {
  const distHome = mkdtempSync(join(TEMP, 'dist-'));
  const outside = mkdtempSync(join(TEMP, 'outside-'));
  try {
    const good = join(distHome, 'review', 'dist');
    mkdirSync(good, { recursive: true });
    writeFileSync(join(good, 'index.html'), '<html><body>redesign</body></html>');
    writeFileSync(join(outside, 'index.html'), '<html></html>');

    const r = await customerDist(distHome, good);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(statSync(savedDist(distHome)).mode & 0o777, 0o600);
    // Catches: the setting written in place, so that a page asked for in that moment read an empty file and got a 503 (#20115).
    const before = readFileSync(savedDist(distHome), 'utf8');
    const reader = openSync(savedDist(distHome), 'r');
    try {
      const again = await customerDist(distHome, good);
      assert.equal(again.status, 0, again.stderr);
      assert.notEqual(readFileSync(savedDist(distHome), 'utf8'), before, 'it was written again');
      assert.equal(readFileSync(reader, 'utf8'), before, 'who was reading it still gets all of the last one');
    } finally {
      closeSync(reader);
    }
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
    const server = start(process.execPath, [script, '__serve-customer', String(port)], {
      env: homeEnv(distHome),
      stdio: 'ignore',
    });
    try {
      const get = async (path) => {
        for (const until = Date.now() + 5_000; Date.now() < until;) {
          try {
            const res = await fetch(`http://127.0.0.1:${port}${path}`);
            return { status: res.status, text: await res.text(), policy: res.headers.get('content-security-policy') };
          } catch {
            await new Promise((r) => setTimeout(r, 10));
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
      const pay = async () => (({ status, text }) => ({ status, text }))(await get('/pay/abcdefghijkl'));
      assert.deepEqual(await pay(), { status: 404, text: '' }, 'a build without the page of a link never shows the app there');
      writeFileSync(join(good, 'pay.html'), '<html>pay</html>');
      assert.deepEqual(await pay(), { status: 200, text: '<html>pay</html>' });
    } finally {
      server.kill('SIGTERM');
    }
  } finally {
    rmSync(distHome, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
}

let shipped;
/** Every service's settings with nothing switched on, worked out once for all checks that only read them. */
const shippedServices = async () => (shipped ??= (await import('./local-test-stack.mjs')).localTestServiceEnvs());

// These run the script as a program and mostly wait for it, so they go beside the rest of this file. Each is awaited in its place below.
const [records, restarts, plan, folders, build] = [
  refusesRecords(),
  refusesRestarts(),
  planIsClean(),
  refusesOtherFolders(),
  servesOnlyTheBuild(),
];

await records;
console.log('local-test-stack: a TEST record is refused before anything is posted, unless this is a running TEST stack');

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
  assert.ok(LOCAL_TEST_SECRET_SLOTS.includes('notifyVerifyCodePepper'), 'notifyVerifyCodePepper is a minted per-host secret slot');
  assert.match(mintLocalTestSecret('notifyVerifyCodePepper'), /^[0-9a-f]{64}$/, 'minted verify code pepper is 32 random bytes as hex');
  const priorVenue = process.env.LOCAL_STACK_USER_VENUE;
  try {
    for (const venue of [undefined, 'on', 'hl-testnet', 'practice']) {
      if (venue === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
      else process.env.LOCAL_STACK_USER_VENUE = venue;
      const minted = {
        ...PLAN_SECRETS,
        tradeAgentKeySeed: mintLocalTestSecret('tradeAgentKeySeed'),
        notifyVerifyCodePepper: mintLocalTestSecret('notifyVerifyCodePepper'),
      };
      const envs = localTestServiceEnvs(minted);
      const trade = envs.find((d) => d.name === 'trade').env;
      const notify = envs.find((d) => d.name === 'notify').env;
      assert.equal(notify.NOTIFY_VERIFY_CODE_PEPPER, minted.notifyVerifyCodePepper, `notify gets minted pepper (venue=${venue ?? 'off'})`);
      assert.equal(notify.NOTIFY_VERIFY_TTL_MINUTES, '15', `notify gets verify TTL (venue=${venue ?? 'off'})`);
      assert.equal(trade.TRADE_AGENT_KEY_SEED, minted.tradeAgentKeySeed, `trade gets the minted seed (venue=${venue ?? 'off'})`);
      assert.notEqual(trade.TRADE_AGENT_KEY_SEED, publicSeed, `trade never gets the public TEST seed (venue=${venue ?? 'off'})`);
      assert.equal(trade.TRADE_PARTNER_DESK_URL, '', `no order asks about a partner desk by itself (venue=${venue ?? 'off'})`);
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
      }
      if (venue === 'practice') assert.equal(trade.TRADE_VENUE_DAY_LINES_PACE_MS, '1000', 'practice paces day lines');
      if (venue === 'on') {
        assert.equal(trade.TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS, '1000', 'simulator keeps fast balance watch');
      }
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
  const stackSvcs = (await shippedServices()).map((d) => d.env.SERVICE_NAME);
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
    assert.throws(() => s2sEnv({}, 'svc-trade', 'dual'), /no stack key for svc-bank/);
    assert.equal(localTestServiceEnvs().find((d) => d.env.SERVICE_NAME === 'svc-trade').env.S2S_SIGNING_KID, 'svc-trade.local');
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_S2S;
    else process.env.LOCAL_STACK_S2S = prior;
  }
}

await restarts;
console.log('local-test-stack: a restart with a bad or different LOCAL_STACK_S2S is refused before anything stops');

{
  const services = await shippedServices();
  assert.equal(
    services.find((service) => service.name === 'p2p'),
    undefined,
    'retired p2p service must not be in local stack services',
  );
  const edge = services.find((service) => service.name === 'edge');
  assert.ok(edge, 'edge service missing');
  assert.ok(edge.env.EDGE_UPSTREAMS_OFF?.split(',').includes('P2P_URL'), 'edge must disable P2P_URL via EDGE_UPSTREAMS_OFF');
  for (const service of services) {
    assert.equal(service.env.LOCAL_TEST_KMS, undefined, `${service.name} must not set LOCAL_TEST_KMS`);
    assert.equal(service.env.LOCAL_TEST_KMS_DIR, undefined, `${service.name} must not set LOCAL_TEST_KMS_DIR`);
  }
  console.log('local-test-stack: retired p2p service absent and edge disables P2P_URL');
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
  const envs = await shippedServices();
  const edge = envs.find((service) => service.name === 'edge');
  const off = (edge.env.EDGE_UPSTREAMS_OFF ?? '').split(',').map((s) => s.trim());
  assert.ok(off.includes('PAY_URL'), 'edge keeps PAY_URL disabled via EDGE_UPSTREAMS_OFF after svc-pay removal');
  assert.equal('PAY_URL' in edge.env, false);
  for (const name of ['bank', 'identity', 'ops']) {
    const svc = envs.find((service) => service.name === name);
    assert.equal('PAY_URL' in svc.env, false, `${name} must not wire PAY_URL`);
  }
  const identity = envs.find((service) => service.name === 'identity');
  assert.equal('IDENTITY_CLOSURE_PAY_URL' in identity.env, false);
  console.log('local-test-stack: svc-pay is unwired and disabled at edge via EDGE_UPSTREAMS_OFF');
}

{
  const { LOCAL_TEST_SANCTIONED_ADDRESS } = await import('./local-stack-services/bank.mjs');
  const bank = (await shippedServices()).find((service) => service.name === 'bank');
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

// Catches: a bank or a wallet that asks a count which isn't running, and so refuses every payment, and one that doesn't ask it where it runs.
{
  const { localTestServiceEnvs, PLAN_SECRETS } = await import('./local-test-stack.mjs');
  const { ROOMS, onBeta } = await import('../beta/beta-rooms-list.mjs');
  const prior = process.env.LOCAL_STACK_ROOMS;
  const money = ROOMS.find((room) => room.name === 'money');
  const address = `http://127.0.0.1:${money.port}`;
  const asks = (rooms) => {
    if (rooms === undefined) delete process.env.LOCAL_STACK_ROOMS;
    else process.env.LOCAL_STACK_ROOMS = rooms;
    const { env } = localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank');
    return [env.BANK_MONEY_URL, env.BANK_MONEY_SIGNING];
  };
  try {
    assert.deepEqual(asks(undefined), [undefined, undefined], 'an ordinary stack runs no count');
    assert.deepEqual(asks('all'), [address, PLAN_SECRETS.moneyRooms]);
    const opened = onBeta().some((room) => room.name === 'money');
    assert.deepEqual(
      asks('on'),
      opened ? [address, PLAN_SECRETS.moneyRooms] : [undefined, undefined],
      'on the beta it opens with its room',
    );
    // A shop is paid from somebody's own wallet only where that wallet's payments run, and only with the count.
    const { sharedDay } = await import('./local-stack-services/bank.mjs');
    const pays = 'http://127.0.0.1:4038';
    assert.equal(localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'bank').env.BANK_WALLET_URL, opened ? pays : undefined);
    assert.deepEqual(sharedDay(PLAN_SECRETS, { PERSONAL_PAY_URL: pays }), {});
    assert.equal(sharedDay(PLAN_SECRETS, { MONEY_URL: address }).BANK_WALLET_URL, undefined);
    // A test chain runs only beside a started stack, so here the wallet has no dollars to count, and asks nobody.
    const wallet = localTestServiceEnvs(PLAN_SECRETS).find((d) => d.name === 'protocol').env;
    assert.equal(wallet.PROTOCOL_MONEY_URL, undefined);
    const { counted, HL_TESTNET_TAKES_IN } = await import('./local-stack-services/protocol.mjs');
    const [chain, here] = [{ usdToken: `0x${'d0'.repeat(20)}` }, { MONEY_URL: address }];
    const { PROTOCOL_DOLLARS, ...set } = counted(PLAN_SECRETS, chain, here);
    assert.deepEqual(set, { PROTOCOL_MONEY_URL: address, PROTOCOL_MONEY_SECRET: PLAN_SECRETS.moneyRooms });
    assert.deepEqual(JSON.parse(PROTOCOL_DOLLARS), {
      chainId: 84532,
      token: chain.usdToken,
      trading: [
        { chainId: 84532, token: chain.usdToken, to: '0x00000000000000000000000000000000de905170' },
        { chainId: 421614, token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5', to: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89' },
      ],
      spending: 'TEST',
      savings: 'TEST',
    });
    // Catches: the exchange takes money in somewhere else one day, and stopping payments stops what goes to trading.
    const exchange = ['network', 'http-server']
      .map((name) => readFileSync(new URL(`../../packages/venue-hyperliquid/src/${name}.ts`, import.meta.url), 'utf8'))
      .join();
    for (const one of [HL_TESTNET_TAKES_IN.token, HL_TESTNET_TAKES_IN.to]) assert.ok(exchange.includes(`: '${one}',`), one);
    assert.deepEqual(counted(PLAN_SECRETS, chain, {}), {}, 'a wallet asks no count that isn’t running');
    // Catches: a shared process that hears that address only once the TEST chain is up, and goes down halfway with every part that has started.
    const { collectPlannedHostUnits } = await import('./local-test-stack.mjs');
    process.env.LOCAL_STACK_ROOMS = 'all';
    const known = collectPlannedHostUnits(PLAN_SECRETS).filter(({ name }) => !['trade', 'edge'].includes(name));
    assert.ok(known.some(({ env }) => Object.values(env).includes(address)));
  } finally {
    if (prior === undefined) delete process.env.LOCAL_STACK_ROOMS;
    else process.env.LOCAL_STACK_ROOMS = prior;
  }
}

{
  const { localTestServiceEnvs } = await import('./local-test-stack.mjs');
  const { betaPaths, stackEnv } = await import('../beta/beta-host.mjs');
  const keys = ['LOCAL_STACK_LIVE_TEST_NETWORK', 'LOCAL_STACK_DESK_OUTSIDE_SOURCES'];
  const before = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const outside = (env) =>
    Object.fromEntries(
      ['TRADE_COIN_FACTS_SOURCE', 'TRADE_DAY_RATES_SOURCE', 'TRADE_BIG_DATES_SOURCE'].filter((k) => k in env).map((k) => [k, env[k]]),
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

await plan;
console.log('local-test-stack: the plan names no secret and binds every service to this machine');

await folders;
await build;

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

    // The stand-in's own key, and never beside a public address. With the owner's keys nobody is offered a mailed code: the wait is the owner's to say.
    const { walletProvider } = await import('./local-stack-services/identity.mjs');
    const turnkey = { LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET: 'turnkey' };
    const standIn = { ...turnkey, LOCAL_STACK_TEST_OWNER_PROVIDER: 'http://127.0.0.1:4999' };
    const none = () => assert.fail("the owner's keys are not read");
    const env = walletProvider({ vendorKeys: none }, standIn);
    assert.equal(env.TURNKEY_TEST_URL, 'TEST:http://127.0.0.1:4999');
    assert.ok(Number(env.IDENTITY_WALLET_RECOVERY_WAIT_SECONDS) > 0);
    assert.throws(() => walletProvider({ vendorKeys: none, PUBLIC_ORIGIN: 'https://beta.example' }, standIn), /without a public address/);
    assert.deepEqual(walletProvider({ vendorKeys: () => ({ KEYS: 'the owner’s' }), PUBLIC_ORIGIN: 'https://beta.example' }, turnkey), {
      KEYS: 'the owner’s',
    });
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
    natsHealthRow,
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
  const link = 'http://127.0.0.1:3210/my/till/pay/hY7kQ2mNpR4sTv8w';
  const onLink = { 'csp-report': { 'blocked-uri': `${link}?a=b`, 'document-uri': link, 'source-file': link, 'line-number': 3 } };
  const kept = cspReportRows(JSON.stringify(onLink))[0];
  assert.deepEqual([kept.blocked, kept.page, kept.source], Array(3).fill('http://127.0.0.1:3210/my/till/pay/…'), 'nor the code of a link');
  assert.equal(cspReportRows(JSON.stringify(blocked))[0].blocked, 'inline');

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
  // Catches: a journey about money failed because a running nats said 503 in the one moment it was asked (#22757).
  const nats = async (answers, runs = true) => {
    let at = 0,
      clock = 0;
    const row = await natsHealthRow({
      procs: { nats: { pid: 7 } },
      alive: () => runs,
      get: async () => answers[Math.min(at++, answers.length - 1)],
      now: () => clock,
      pause: async (ms) => void (clock += ms),
    });
    return [row[3], healthAllOk([row])];
  };
  const busy = { status: 503, text: '{"status":"unavailable"}' };
  assert.deepEqual(await nats([busy, { status: 200, text: '' }]), ['ok', true], 'asked again while it runs');
  assert.deepEqual(
    await nats([busy]),
    ['DOWN (503: {"status":"unavailable"})', false],
    'one that stays so is down, and says what it answered',
  );
  assert.deepEqual(
    await nats([{ status: 0, text: 'fetch failed' }, { status: 200 }], false),
    ['DOWN (0: fetch failed)', false],
    'one that ended is down at once',
  );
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
