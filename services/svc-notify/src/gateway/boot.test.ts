import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { sleep as pause } from '@intafaced/contracts/sleep';

const entry = fileURLToPath(new URL('../../dist/gateway/index.js', import.meta.url));
const bearer = 'synthetic-independent-relay-private-bearer';
const upstreamToken = 'synthetic-distinct-upstream-private-token';
const sendUrl = 'https://not-contacted.example.invalid/send';
async function freePort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  return port;
}
function start(databaseUrl: string, port: number, overrides: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, [entry], {
    env: {
      ...process.env,
      DATABASE_URL: undefined,
      NOTIFY_RELAY_DATABASE_URL: databaseUrl,
      NOTIFY_RELAY_HOST: '127.0.0.1',
      NOTIFY_RELAY_PORT: String(port),
      NOTIFY_RELAY_TOKEN: bearer,
      NOTIFY_RELAY_SEND_URL: sendUrl,
      NOTIFY_RELAY_SEND_TOKEN: upstreamToken,
      NOTIFY_RELAY_TIMEOUT_MS: '1000',
      ...overrides,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (value) => (output += value));
  child.stderr.on('data', (value) => (output += value));
  const exited = once(child, 'exit');
  return { child, exited, output: () => output, origin: `http://127.0.0.1:${port}` };
}
async function stop(child: ChildProcess, exited: Promise<unknown>) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  const ended = await Promise.race([exited.then(() => true), pause(3000).then(() => false)]);
  if (!ended) {
    child.kill('SIGKILL');
    await exited;
    throw new Error('Synthetic relay did not terminate cleanly');
  }
}

describe('compiled independent relay boot and reboot (actual SQL/HTTP)', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase({ service: 'notify' });
  }, 30000);
  afterAll(async () => {
    await database?.drop();
  });

  it('refuses invalid configuration without printing credentials', async () => {
    const invalid = start(database.url, await freePort(), { NOTIFY_RELAY_SEND_URL: `http://invalid.test/${upstreamToken}` });
    try {
      const [code] = (await Promise.race([
        invalid.exited,
        pause(15000).then(() => {
          throw new Error('Configuration failure did not terminate');
        }),
      ])) as [number];
      expect(code).toBe(1);
      expect(invalid.output().trim()).toBe('notify.relay.startup_unavailable');
      expect(invalid.output()).not.toContain(upstreamToken);
      expect(invalid.output()).not.toContain(database.url);
    } finally {
      await stop(invalid.child, invalid.exited);
    }
  }, 30000);
});
