import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const entry = fileURLToPath(new URL('../../dist/outreach/archive-receiver.js', import.meta.url));
const fixtureEnvironment = (url: string, port: number) => ({
  PATH: process.env.PATH,
  OPS_ERASURE_ARCHIVE_URL: 'https://private-archive.example.test',
  OPS_ERASURE_ARCHIVE_DATABASE_URL: url,
  OPS_ERASURE_ARCHIVE_SECRET: randomBytes(40).toString('base64url'),
  OPS_ERASURE_ARCHIVE_ENCRYPTION_KEY: randomBytes(32).toString('base64url'),
  OPS_ERASURE_ARCHIVE_TLS_INGRESS: 'trusted_loopback',
  OPS_ERASURE_ARCHIVE_PORT: String(port),
});
const CHILD_KILL_MS = 30_000;
function child(environment: NodeJS.ProcessEnv) {
  const process = spawn(globalThis.process.execPath, [entry], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '',
    stdout = '';
  process.stderr.on('data', (chunk) => {
    stderr += String(chunk);
  });
  process.stdout.on('data', (chunk) => {
    stdout += String(chunk);
  });
  const timeout = setTimeout(() => process.kill('SIGKILL'), CHILD_KILL_MS);
  timeout.unref();
  const done = once(process, 'exit')
    .then(([code, signal]) => ({ code, signal, stderr, stdout }))
    .finally(() => clearTimeout(timeout));
  return { process, done };
}
it.concurrent(
  'compiled configuration failure emits only a fixed code',
  async () => {
    const run = child({ OPS_ERASURE_ARCHIVE_URL: 'redaction-fixture-private-input' });
    const result = await run.done;
    expect(result).toEqual({ code: 1, signal: null, stderr: 'ops.crm.archive_startup_failed\n', stdout: '' });
  },
  45_000,
);
describe.runIf(Boolean(process.env.TEST_DATABASE_URL))(
  'compiled archive receiver owned boot boundary',
  { timeout: 60_000, concurrent: true },
  () => {
    let db: TestDatabase;
    beforeAll(async () => {
      db = await createTestDatabase({ service: 'ops' });
    });
    afterAll(async () => {
      await db.drop();
    });
    it('sanitizes real SQL migration failure and terminates', async () => {
      const url = new URL(db.url);
      url.username = 'redaction_fixture_nonexistent_role';
      const run = child(fixtureEnvironment(url.href, 4122));
      const result = await run.done;
      expect(result).toEqual({ code: 1, signal: null, stderr: 'ops.crm.archive_startup_failed\n', stdout: '' });
    });
    it('sanitizes listen failure after migration and closes the SQL/app', async () => {
      const occupied = createServer();
      await new Promise<void>((resolve) => occupied.listen(0, '127.0.0.1', resolve));
      const address = occupied.address();
      if (!address || typeof address === 'string') throw new Error('fixture listener missing');
      try {
        const result = await child(fixtureEnvironment(db.url, address.port)).done;
        expect(result).toEqual({ code: 1, signal: null, stderr: 'ops.crm.archive_startup_failed\n', stdout: '' });
      } finally {
        await new Promise<void>((resolve, reject) => occupied.close((error) => (error ? reject(error) : resolve())));
      }
    });
  },
);
