// tooling-tests: first. It starts seven hosts one after the other.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  besideSocketPath,
  HOST_SCRIPT,
  encodeHostSpawnEnv,
  extractUrlValues,
  hostArgv,
  hostRequest,
  hostSocketPath,
  isHostArgv,
} from './local-test-host.mjs';
import { environEntries, outsideAddresses } from '../beta/beta-host.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Every service here opens port 0 and writes down which one it got: a port that is only looked at first can be taken by the time it is opened (#19268). */
const portIn = (file) => Number(/PORT:(\d+)/.exec(fs.readFileSync(file, 'utf8'))[1]);
const REPO = path.resolve(HERE, '..', '..');

/** How long `hostHealth` in local-test-stack.mjs waits for one answer. */
const ONE_LOOK_MS = 3_000;

/**
 * Lets the caller's first look at a busy host run out at once instead of after its 3 s, and calls `release` then, or when the
 * caller sends a start without looking. So a host that is busy until `release` always outlasts one look, and no test sits it out.
 */
function firstLookRunsOut(release) {
  const real = http.request;
  const seen = { ranOut: 0, stop: () => (http.request = real) };
  http.request = (options, onAnswer) => {
    const req = real(options, onAnswer);
    if (options.path === '/start') release();
    if (options.path === '/health' && seen.ranOut === 0) {
      const wait = req.setTimeout.bind(req);
      req.setTimeout = (ms, onTimeout) =>
        ms === ONE_LOOK_MS
          ? wait(150, () => {
              seen.ranOut += 1;
              release();
              onTimeout();
            })
          : wait(ms, onTimeout);
    }
    return req;
  };
  return seen;
}

test('encodeHostSpawnEnv preserves every hosted service URL in OS environ for beta fundsCheck', () => {
  const spawnEnv = encodeHostSpawnEnv({ PATH: '/usr/bin', HOME: '/home/test' }, [
    { name: 'edge', env: { PATH: '/usr/bin', SHARED_URL: 'http://127.0.0.1:14501', SERVICE_NAME: 'svc-edge' } },
    {
      name: 'trade',
      env: {
        PATH: '/usr/bin',
        SHARED_URL: 'http://127.0.0.1:14501',
        SERVICE_NAME: 'svc-trade',
        FOREIGN_URL: 'https://live.exchange.io/api',
      },
    },
  ]);
  assert.equal(spawnEnv.INTAFACED_HOST_SHARED__SHARED_URL, 'http://127.0.0.1:14501');
  assert.equal(spawnEnv.INTAFACED_HOST_ENV__EDGE__SERVICE_NAME, 'svc-edge');
  assert.equal(spawnEnv.INTAFACED_HOST_ENV__TRADE__SERVICE_NAME, 'svc-trade');
  const rawEnviron =
    Object.entries(spawnEnv)
      .map(([k, v]) => `${k}=${v}`)
      .join('\0') + '\0';
  const found = outsideAddresses(environEntries(rawEnviron));
  assert.deepEqual(found, [{ key: 'INTAFACED_HOST_ENV__TRADE__FOREIGN_URL', scheme: 'https', host: 'live.exchange.io' }]);
  assert.ok(extractUrlValues(spawnEnv).has('https://live.exchange.io/api'));
});

test('isHostArgv matches only exact checkout host script and stateDir', () => {
  const stateDir = '/tmp/stack-state';
  assert.equal(isHostArgv(hostArgv(stateDir), REPO, stateDir), true);
  assert.equal(isHostArgv([process.execPath, HOST_SCRIPT, '/tmp/other'], REPO, stateDir), false);
  assert.equal(isHostArgv([process.execPath, '--import', 'file:///x.mjs', HOST_SCRIPT, stateDir], REPO, stateDir), false);
});

test('local-test-host isolates process.env, logs, timers, and stop/restart across two concurrent services', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-host-test-'));
  const stateDir = path.join(tmp, 'state');
  const svcDirA = path.join(tmp, 'svc-alpha');
  const svcDirB = path.join(tmp, 'svc-beta');
  fs.mkdirSync(svcDirA, { recursive: true });
  fs.mkdirSync(svcDirB, { recursive: true });

  const makeService = (dir, tag) => {
    const file = path.join(dir, 'index.mjs');
    fs.writeFileSync(
      file,
      `
import http from 'node:http';
const bootName = process.env.SERVICE_NAME;
const bootSecret = process.env.ONLY_SECRET ?? 'unset';
let ticks = 0;
const iv = setInterval(() => { ticks += 1; }, 20);
iv.unref();
const server = http.createServer((req, res) => {
  const reqName = process.env.SERVICE_NAME;
  const reqSecret = process.env.ONLY_SECRET ?? 'unset';
  process.stdout.write(JSON.stringify({ tag: ${JSON.stringify(tag)}, bootName, reqName, reqSecret, ticks }) + '\\n');
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ tag: ${JSON.stringify(tag)}, bootName, bootSecret, reqName, reqSecret }));
});
await new Promise((resolve) => server.listen(Number(process.env.HTTP_PORT), '127.0.0.1', resolve));
process.stdout.write('PORT:' + server.address().port + '\\nREADY:' + bootName + '\\n');
process.once('SIGTERM', () => {
  server.close(() => {
    process.stdout.write('STOPPED:' + bootName + '\\n');
    process.exit(0);
  });
});
`,
    );
    return file;
  };

  const entryA = makeService(svcDirA, 'v1');
  const entryB = makeService(svcDirB, 'v1');

  const sock = hostSocketPath(stateDir);
  const child = spawn(process.execPath, [HOST_SCRIPT, stateDir], {
    cwd: REPO,
    env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: stateDir },
    stdio: 'pipe',
  });
  let stdout = '';
  let stderr = '';
  const ready = new Promise((resolve, reject) => {
    child.stdout.on('data', (c) => {
      stdout += String(c);
      if (stdout.includes('host ready')) resolve();
    });
    child.stderr.on('data', (c) => (stderr += String(c)));
    child.once('exit', (code) => reject(new Error(`host exited early (${code}): ${stderr}`)));
  });

  try {
    await ready;
    const health = await hostRequest(sock, 'GET', '/health');
    assert.equal(health.status, 200, `host control socket came up (stderr: ${stderr})`);
    assert.equal(health.body.ok, true);
    assert.ok(health.body.memory?.heapUsed > 0, 'host health reports live heap usage');

    const [startA, startB] = await Promise.all([
      hostRequest(sock, 'POST', '/start', {
        name: 'alpha',
        kind: 'service',
        entry: entryA,
        env: { HTTP_PORT: '0', SERVICE_NAME: 'svc-alpha', ONLY_SECRET: 'alpha-only' },
      }),
      hostRequest(sock, 'POST', '/start', {
        name: 'beta',
        kind: 'service',
        entry: entryB,
        env: { HTTP_PORT: '0', SERVICE_NAME: 'svc-beta' },
      }),
    ]);
    assert.equal(startA.status, 200, JSON.stringify(startA.body));
    assert.equal(startB.status, 200, JSON.stringify(startB.body));
    assert.equal(startA.body.pid, child.pid);
    assert.equal(startB.body.pid, child.pid);
    const portA = portIn(path.join(stateDir, 'logs', 'alpha.log'));
    const portB = portIn(path.join(stateDir, 'logs', 'beta.log'));

    const [resA, resB] = await Promise.all([
      fetch(`http://127.0.0.1:${portA}/`).then((r) => r.json()),
      fetch(`http://127.0.0.1:${portB}/`).then((r) => r.json()),
    ]);
    assert.deepEqual(resA, {
      tag: 'v1',
      bootName: 'svc-alpha',
      bootSecret: 'alpha-only',
      reqName: 'svc-alpha',
      reqSecret: 'alpha-only',
    });
    assert.deepEqual(resB, {
      tag: 'v1',
      bootName: 'svc-beta',
      bootSecret: 'unset',
      reqName: 'svc-beta',
      reqSecret: 'unset',
    });

    // Per-service log isolation.
    const logA = fs.readFileSync(path.join(stateDir, 'logs', 'alpha.log'), 'utf8');
    const logB = fs.readFileSync(path.join(stateDir, 'logs', 'beta.log'), 'utf8');
    assert.match(logA, /READY:svc-alpha/);
    assert.doesNotMatch(logA, /svc-beta/);
    assert.match(logB, /READY:svc-beta/);
    assert.doesNotMatch(logB, /svc-alpha/);

    // Stop ONLY alpha; beta stays up and serving.
    const stopA = await hostRequest(sock, 'POST', '/stop', { name: 'alpha' });
    assert.equal(stopA.status, 200);
    await assert.rejects(() => fetch(`http://127.0.0.1:${portA}/`), 'alpha port closed');
    const resBAfter = await fetch(`http://127.0.0.1:${portB}/`).then((r) => r.json());
    assert.equal(resBAfter.reqName, 'svc-beta');
    assert.match(fs.readFileSync(path.join(stateDir, 'logs', 'alpha.log'), 'utf8'), /STOPPED:svc-alpha/);

    // Shutdown cleanly closes host.
    const down = await hostRequest(sock, 'POST', '/shutdown', {});
    assert.equal(down.status, 200);
    const code = await new Promise((resolve) => child.once('exit', resolve));
    assert.equal(code, 0);
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('the next host gets every port: an open WebSocket, a taken port, a late answer and a start that broke off (#17363)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-host-ports-'));
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(path.join(stateDir, 'run'), { recursive: true });
  const listen = (port = 0) =>
    new Promise((resolve, reject) => {
      const s = net.createServer().once('error', reject);
      s.listen(port, '127.0.0.1', () => resolve(s));
    });
  const taken = await listen();
  const spare = await listen();
  const { port } = spare.address();
  await new Promise((resolve) => spare.close(resolve));
  const entry = path.join(tmp, 'desk.mjs');
  const lookedAt = path.join(tmp, 'looked-at');
  fs.writeFileSync(
    entry,
    `import fs from 'node:fs';
import http from 'node:http';
const server = http.createServer((req, res) => {
  res.end(() => { for (const until = Date.now() + 4_000; Date.now() < until && !fs.existsSync(${JSON.stringify(lookedAt)}); ); });
});
server.on('upgrade', (req, socket) => {
  socket.on('error', () => {});
  socket.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n\\r\\n');
});
await new Promise((resolve) => server.listen(${port}, '127.0.0.1', resolve));
`,
  );
  const child = spawn(process.execPath, [HOST_SCRIPT, stateDir], {
    cwd: REPO,
    env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: stateDir },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  const gone = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  try {
    await new Promise((resolve) => child.stdout.once('data', resolve));
    const sock = hostSocketPath(stateDir);

    const helperArgs = { host: '127.0.0.1', port: taken.address().port, stateDir };
    const refused = await hostRequest(sock, 'POST', '/start', { name: 'rail-statements', kind: 'helper', helperArgs });
    assert.equal(refused.status, 500, 'a helper that never got its port has not started');
    assert.match(refused.body.error, /EADDRINUSE/);

    // The same for a service that doesn't listen for the error itself: its start was never answered (#19268).
    const late = path.join(tmp, 'late.mjs');
    fs.writeFileSync(
      late,
      `import http from 'node:http';
const server = http.createServer();
await new Promise((resolve) => server.listen(${helperArgs.port}, '127.0.0.1', resolve));
`,
    );
    const unheard = await hostRequest(sock, 'POST', '/start', { name: 'late', entry: late }, 10_000);
    assert.equal(unheard.status, 500, 'a service that never got its port has not started');
    assert.match(unheard.body.error, /EADDRINUSE/);

    const started = await hostRequest(sock, 'POST', '/start', { name: 'desk', entry });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const desk = net.connect(port, '127.0.0.1').on('error', () => {});
    desk.write('GET / HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n');
    await new Promise((resolve) => desk.once('data', resolve));

    // `edge` has its record. `desk` has none, as after a start that broke off, so the next start replaces the host. It is busy for
    // longer than one look takes, which must not read as "no host runs".
    process.env.LOCAL_STACK_STATE = stateDir;
    const { settleHost } = await import('./local-test-stack.mjs');
    fs.writeFileSync(path.join(stateDir, 'run', 'processes.json'), JSON.stringify({ edge: { ...started.body, hosted: true } }));
    await fetch(`http://127.0.0.1:${port}/`);
    const look = firstLookRunsOut(() => fs.writeFileSync(lookedAt, ''));
    try {
      assert.deepEqual(await settleHost(null), ['edge', 'desk']);
    } finally {
      look.stop();
    }
    assert.equal(look.ranOut, 1, 'the host was busy for longer than one look');
    assert.equal(await gone, 0, 'the host ended by itself, not by a kill');
    await new Promise((resolve, reject) => listen(port).then((s) => s.close(resolve), reject));
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    taken.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('a switch and the start after it agree on when the shared host has to go, so none restarts with the door open', async () => {
  const { whyNewHost } = await import('./local-test-stack.mjs');
  const health = { pid: 7, units: ['identity'], bootUrlValues: ['http://127.0.0.1:1'] };
  const procs = { trade: { pid: 8 }, identity: { hosted: true, pid: 7, hostMark: 'now' } };
  const asks = (url) => [{ name: 'identity', env: { TRADE_URL: url, HTTP_PORT: '2' } }];
  const why = (over = {}, url = 'http://127.0.0.1:1', mark = 'now') => whyNewHost({ ...health, ...over }, procs, asks(url), mark);
  assert.equal(why(), null);
  assert.equal(why({}, '{"84532":"http://127.0.0.1:1"}'), null, 'an address it knows, now in a list: the TEST chain came up');
  assert.match(why({}, '{"84532":"http://127.0.0.1:1","1":"https://elsewhere.invalid"}'), /new settings/);
  assert.match(why({}, undefined, 'next'), /new build/);
  assert.match(why({}, 'http://127.0.0.1:3'), /new settings/);
  assert.match(why({ units: ['identity', 'ops'] }), /broke off \(ops\)/);
});

test('the shared host stays when one call switches the TEST venue on or off (#18826)', async () => {
  const { hostMarkNow } = await import('./local-test-stack.mjs');
  const was = process.env.LOCAL_STACK_USER_VENUE;
  try {
    const marks = ['off', 'on', 'practice'].map((venue) => {
      process.env.LOCAL_STACK_USER_VENUE = venue;
      return hostMarkNow();
    });
    assert.deepEqual(marks, [marks[0], marks[0], marks[0]]);
  } finally {
    if (was === undefined) delete process.env.LOCAL_STACK_USER_VENUE;
    else process.env.LOCAL_STACK_USER_VENUE = was;
  }
});

test('a restarted service leaves no idle connection for the next request to be lost on (#17388)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-host-idle-'));
  const stateDir = path.join(tmp, 'state');
  // The caller lets an idle connection go 2 s before the time it is told: after 1 s here. The server itself cuts it after 5 s.
  const identity = http.createServer((req, res) => res.setHeader('keep-alive', 'timeout=3').end('ok'));
  const letGo = new Promise((resolve) => {
    identity.once('connection', (socket) => {
      socket.once('end', () => resolve('the caller'));
      socket.once('close', () => resolve('the server'));
    });
  });
  await new Promise((resolve) => identity.listen(0, '127.0.0.1', resolve));
  const entry = path.join(tmp, 'edge.mjs');
  fs.writeFileSync(entry, `await (await fetch('http://127.0.0.1:${identity.address().port}/')).text();\n`);
  const child = spawn(process.execPath, [HOST_SCRIPT, stateDir], {
    cwd: REPO,
    env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: stateDir },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  try {
    await new Promise((resolve) => child.stdout.once('data', resolve));
    const sock = hostSocketPath(stateDir);
    const started = await hostRequest(sock, 'POST', '/start', { name: 'edge', entry });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    await hostRequest(sock, 'POST', '/stop', { name: 'edge' });
    assert.equal(await letGo, 'the caller', 'who closed the idle connection first');
  } finally {
    child.kill('SIGKILL');
    identity.closeAllConnections();
    identity.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// Catches: a new version that is loaded only once the old one is gone. The beta's door stood shut for 21 s on 26 December, and an order waits for 8.
test('a new version loads in a host beside the one that serves, and runs only once it is let in', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-host-beside-'));
  const stateDir = path.join(tmp, 'state');
  const told = path.join(tmp, 'told');
  const lines = () => fs.readFileSync(told, 'utf8').trim().split('\n');
  fs.writeFileSync(told, '');
  fs.writeFileSync(
    path.join(tmp, 'part.mjs'),
    `import fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(told)}, 'loaded ' + process.env.NAME + '\\n');\n`,
  );
  const entryOf = (name) => {
    const entry = path.join(tmp, `${name}.mjs`);
    fs.writeFileSync(
      entry,
      `import './part.mjs?${name}'; import fs from 'node:fs'; import http from 'node:http';
const server = http.createServer((q, a) => a.end(process.env.NAME));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.once('SIGTERM', () => server.close(() => process.exit(0)));
fs.appendFileSync(${JSON.stringify(told)}, 'runs ' + process.env.NAME + ' ' + server.address().port + '\\n');\n`,
    );
    return entry;
  };
  const host = async (extra = {}) => {
    const child = spawn(process.execPath, [HOST_SCRIPT, stateDir], {
      cwd: REPO,
      env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: stateDir, ...extra },
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    child.gone = new Promise((resolve) => child.once('exit', resolve));
    await new Promise((resolve) => child.stdout.once('data', resolve));
    return child;
  };
  const children = [];
  const ok = async (sock, what, body) => {
    const res = await hostRequest(sock, 'POST', what, body);
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };
  try {
    children.push(await host());
    const sock = hostSocketPath(stateDir);
    const one = { name: 'one', entry: entryOf('one') };
    await ok(sock, '/start', { ...one, env: { NAME: 'old-one' } });
    children.push(await host({ STACK_HOST_BESIDE: '1' }));
    const beside = besideSocketPath(stateDir, children[1].pid);
    const units = [one, { name: 'two', entry: entryOf('two') }].map((unit) => ({ ...unit, env: { NAME: `new-${unit.name}` } }));
    await Promise.all(units.map((unit) => ok(beside, '/load', unit)));
    assert.deepEqual(lines().slice(2).sort(), ['loaded new-one', 'loaded new-two'], 'loaded, each with its own settings, and none runs');
    const broken = await hostRequest(beside, 'POST', '/load', { name: 'bad', entry: path.join(tmp, 'none.mjs') });
    assert.equal(broken.status, 500, 'a version that can’t load says so while the old one still serves');
    assert.equal((await hostRequest(sock, 'GET', '/health')).body.pid, children[0].pid, 'the old host is still the one in charge');

    await hostRequest(sock, 'POST', '/shutdown', {});
    await children[0].gone;
    await ok(beside, '/enter', {});
    await Promise.all(units.map((unit) => ok(sock, '/start', unit)));
    const running = lines().slice(4).sort();
    assert.match(running.join(), /^runs new-one \d+,runs new-two \d+$/);
    const says = (line) => fetch(`http://127.0.0.1:${line.split(' ')[2]}/`).then((r) => r.text());
    assert.deepEqual(await Promise.all(running.map(says)), ['new-one', 'new-two'], 'each still reads its own settings after its wait');

    // The next host waits under a name of its own: when this one ends, it takes only its own socket along.
    children.push(await host({ STACK_HOST_BESIDE: '1' }));
    await hostRequest(sock, 'POST', '/shutdown', {});
    await children[1].gone;
    await ok(besideSocketPath(stateDir, children[2].pid), '/enter', {});
    assert.equal((await hostRequest(sock, 'GET', '/health')).body.pid, children[2].pid);
  } finally {
    for (const child of children) child.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('concurrent cold starts reuse a busy host instead of shutting it down and stranding the first unit', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'local-test-host-cold-'));
  const stateDir = path.join(tmp, 'state');
  fs.mkdirSync(path.join(stateDir, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'run'), { recursive: true });

  let markEntered;
  const entered = new Promise((resolve) => {
    markEntered = resolve;
  });
  const signalServer = http.createServer((req, res) => {
    res.end('go');
    markEntered();
  });
  await new Promise((resolve) => signalServer.listen(0, '127.0.0.1', resolve));
  const { port: signalPort } = signalServer.address();

  const slowEntry = path.join(tmp, 'slow.mjs');
  const secondAsked = path.join(tmp, 'second-asked');
  fs.writeFileSync(
    slowEntry,
    `import fs from 'node:fs';
import http from 'node:http';
await (await fetch('http://127.0.0.1:${signalPort}/')).text();
// Block the host event loop longer than one look of hostHealth() takes, before processes.json has any hosted record.
for (const until = Date.now() + 3_600; Date.now() < until && !fs.existsSync(${JSON.stringify(secondAsked)}); );
const server = http.createServer((req, res) => res.end('slow-ok'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
process.stdout.write('PORT:' + server.address().port + '\\n');
`,
  );
  const fastEntry = path.join(tmp, 'fast.mjs');
  fs.writeFileSync(
    fastEntry,
    `import http from 'node:http';
const server = http.createServer((req, res) => res.end('fast-ok'));
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
process.stdout.write('PORT:' + server.address().port + '\\n');
`,
  );

  const prevState = process.env.LOCAL_STACK_STATE;
  process.env.LOCAL_STACK_STATE = stateDir;
  let shutdownHost;
  let look;
  try {
    const mod = await import(`./local-test-stack.mjs?cold-start-race=${Date.now()}`);
    shutdownHost = mod.shutdownHost;
    const first = mod.startHostedUnit({ name: 'slow-unit', kind: 'service', entry: slowEntry, env: {} });
    // Wait until the first unit is actually running inside POST /start on host #1 before the second call asks ensureHost() for it.
    await entered;
    look = firstLookRunsOut(() => fs.writeFileSync(secondAsked, ''));
    const second = mod.startHostedUnit({ name: 'fast-unit', kind: 'service', entry: fastEntry, env: {} });
    const [recA, recB] = await Promise.all([first, second]);
    look.stop();

    assert.equal(recA.pid, recB.pid, 'both units must share the single host without replacing it mid-boot');
    const hostLog = fs.readFileSync(path.join(stateDir, 'logs', 'host.log'), 'utf8');
    const readyLines = hostLog.match(/host ready pid=\d+/g) ?? [];
    assert.equal(readyLines.length, 1, `expected one host boot, saw: ${hostLog}`);
    const says = async (name) => (await fetch(`http://127.0.0.1:${portIn(path.join(stateDir, 'logs', `${name}.log`))}/`)).text();
    assert.equal(await says('slow-unit'), 'slow-ok');
    assert.equal(await says('fast-unit'), 'fast-ok');
  } finally {
    look?.stop();
    signalServer.closeAllConnections();
    signalServer.close();
    if (shutdownHost) await shutdownHost().catch(() => {});
    if (prevState === undefined) delete process.env.LOCAL_STACK_STATE;
    else process.env.LOCAL_STACK_STATE = prevState;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
