import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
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
const REPO = path.resolve(HERE, '..', '..');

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
process.stdout.write('READY:' + bootName + '\\n');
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

  // Grab 2 ephemeral ports cleanly.
  const freePort = async () => {
    const net = await import('node:net');
    return new Promise((resolve, reject) => {
      const s = net.createServer();
      s.listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close((err) => (err ? reject(err) : resolve(port)));
      });
    });
  };
  const portA = await freePort();
  const portB = await freePort();

  const sock = hostSocketPath(stateDir);
  const child = spawn(process.execPath, [HOST_SCRIPT, stateDir], {
    cwd: REPO,
    env: { PATH: process.env.PATH, HOME: os.homedir(), LOCAL_STACK_STATE: stateDir },
    stdio: 'pipe',
  });
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += String(c)));

  try {
    let healthy = false;
    for (const until = Date.now() + 15_000; Date.now() < until;) {
      if (fs.existsSync(sock)) {
        try {
          const r = await hostRequest(sock, 'GET', '/health');
          if (r.status === 200 && r.body.ok) {
            healthy = true;
            break;
          }
        } catch {}
      }
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- polling a freshly spawned child process's Unix control socket until it binds
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(healthy, true, `host control socket came up (stderr: ${stderr})`);

    const [startA, startB] = await Promise.all([
      hostRequest(sock, 'POST', '/start', {
        name: 'alpha',
        kind: 'service',
        entry: entryA,
        env: { HTTP_PORT: String(portA), SERVICE_NAME: 'svc-alpha', ONLY_SECRET: 'alpha-only' },
      }),
      hostRequest(sock, 'POST', '/start', {
        name: 'beta',
        kind: 'service',
        entry: entryB,
        env: { HTTP_PORT: String(portB), SERVICE_NAME: 'svc-beta' },
      }),
    ]);
    assert.equal(startA.status, 200, JSON.stringify(startA.body));
    assert.equal(startB.status, 200, JSON.stringify(startB.body));
    assert.equal(startA.body.pid, child.pid);
    assert.equal(startB.body.pid, child.pid);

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
