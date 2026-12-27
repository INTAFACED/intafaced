import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { type AddressInfo, createServer as createTcpServer } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { sleep as pause } from '@intafaced/contracts/sleep';
import { EmailChannel } from '../channels/adapters.js';
import { buildMailboxRelay } from './relay.js';

const credential = 'synthetic-relay-credential-at-least-32-characters';
const sendToken = 'synthetic-mailbox-credential-different-from-relay';
const resources: Array<() => Promise<unknown>> = [];
async function upstream(handle?: (res: ServerResponse) => void | Promise<void>) {
  const messages: unknown[] = [];
  const authorization: unknown[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    messages.push(JSON.parse(body));
    authorization.push(req.headers.authorization);
    if (handle) await handle(res);
    else res.writeHead(204).end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  resources.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/send`;
  const fetchImpl: typeof fetch = (_url, init) => fetch(url, init);
  return { messages, authorization, fetchImpl, url };
}
async function relay(db: TestDatabase, fetchImpl: typeof fetch, timeoutMs = 1000) {
  const app = buildMailboxRelay({ sql: db.sql, credential, sendUrl: 'https://mailbox.fixture/send', sendToken, timeoutMs, fetchImpl });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  resources.push(() => app.close());
  return { app, url, email: new EmailChannel({ url: url + '/send', token: credential, timeoutMs: timeoutMs + 1000 }) };
}
function envelope() {
  return {
    channel: 'email',
    notificationId: randomUUID(),
    to: 'local-proof@example.invalid',
    locale: 'en',
    severity: 'info',
    kind: 'staff_follow_up',
    subject: 'Synthetic subject',
    text: 'Synthetic private message',
    href: null,
    titleKey: 'notify.outreach.staff_follow_up.title',
    bodyKey: 'notify.outreach.staff_follow_up.body',
  };
}
const request = (url: string, key: string, body: ReturnType<typeof envelope>, signal?: AbortSignal) =>
  fetch(url + '/send', {
    method: 'POST',
    headers: { authorization: `Bearer ${credential}`, 'idempotency-key': key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

describe('independent mailbox receipt restore boundary (actual SQL + HTTP)', () => {
  let independent: TestDatabase;
  beforeAll(async () => {
    independent = await createTestDatabase({
      service: 'notify',
      migrations: [readFileSync(new URL('../../drizzle/gateway/0000_mailbox_relay.sql', import.meta.url), 'utf8')],
    });
  }, 30_000);
  beforeEach(async () => {
    await independent.truncateAll();
  });
  afterEach(async () => {
    for (const close of resources.splice(0).reverse()) await close();
  });
  afterAll(async () => {
    await independent?.drop();
  }, 30_000);
  it('serializes simultaneous attempts, rejects changed delivery, and stores only opaque receipts', async () => {
    const entered = gate(),
      release = gate();
    const wire = await upstream(async (res) => {
      entered.release();
      await release.promise;
      res.writeHead(204).end();
    });
    const gateway = await relay(independent, wire.fetchImpl);
    const key = `synthetic-claim:${randomUUID()}`,
      body = envelope();
    const firstAttempt = request(gateway.url, key, body);
    await entered.promise;
    const concurrent = await request(gateway.url, key, { ...body, notificationId: randomUUID() });
    expect(concurrent.status).toBe(503);
    expect(await concurrent.json()).toEqual({ code: 'notify.relay.acceptance_unknown' });
    release.release();
    const firstResponse = await firstAttempt;
    expect(firstResponse.status).toBe(200);
    const accepted = await firstResponse.json();
    const duplicate = await request(gateway.url, key, { ...body, notificationId: randomUUID(), locale: 'fr', severity: 'critical' });
    expect(duplicate.status).toBe(200);
    expect(await duplicate.json()).toEqual(accepted);
    const changed = await request(gateway.url, key, { ...body, text: 'Different private message' });
    expect(changed.status).toBe(409);
    expect(wire.messages).toHaveLength(1);
    const rows = await independent.sql`SELECT * FROM notify.mailbox_relay_receipts`;
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]!).sort()).toEqual([
      'attempted_at',
      'deadline_at',
      'envelope_hash',
      'gateway_id',
      'key_hash',
      'settled_at',
      'status',
      'upstream_status',
    ]);
    const stored = JSON.stringify(rows);
    for (const value of [key, body.to, body.subject, body.text, body.notificationId, credential, sendToken])
      expect(stored).not.toContain(value);
    expect(rows[0]).toMatchObject({
      key_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      envelope_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      status: 'accepted',
    });
    await expect(independent.sql`UPDATE notify.mailbox_relay_receipts SET status='attempting',settled_at=NULL`).rejects.toThrow();
    await expect(independent.sql`DELETE FROM notify.mailbox_relay_receipts`).rejects.toThrow();
  });
  it.each([401, 403, 422])('durably refuses upstream %s without retaining or exposing its body', async (status) => {
    const sensitive = `${sendToken} local-proof@example.invalid Synthetic private message`;
    const wire = await upstream((res) => {
      res.writeHead(status).end(sensitive);
    });
    const gateway = await relay(independent, wire.fetchImpl);
    const key = `synthetic-refused:${randomUUID()}`,
      body = envelope();
    const refused = await request(gateway.url, key, body);
    expect(refused.status).toBe(status);
    expect(await refused.json()).toEqual({ code: 'notify.relay.upstream_refused' });
    const restarted = await relay(independent, wire.fetchImpl);
    expect((await request(restarted.url, key, body)).status).toBe(status);
    expect(wire.messages).toHaveLength(1);
    expect(JSON.stringify(await independent.sql`SELECT * FROM notify.mailbox_relay_receipts`)).not.toContain(sensitive);
  });
  it('refuses redirects without forwarding the upstream bearer credential', async () => {
    const destination = await upstream();
    const redirect = await upstream((res) => {
      res.writeHead(302, { location: destination.url }).end();
    });
    const gateway = await relay(independent, redirect.fetchImpl);
    const key = `synthetic-redirect:${randomUUID()}`;
    expect((await request(gateway.url, key, envelope())).status).toBe(503);
    expect(redirect.messages).toHaveLength(1);
    expect(destination.messages).toHaveLength(0);
    expect((await independent.sql`SELECT status FROM notify.mailbox_relay_receipts`)[0]!.status).not.toBe('accepted');
  });
  it('rejects unauthorized, unbounded and non-strict requests before creating an attempt', async () => {
    const wire = await upstream(),
      gateway = await relay(independent, wire.fetchImpl);
    const body = envelope(),
      key = `synthetic-input:${randomUUID()}`;
    const post = (authorization: string, input: unknown, idempotencyKey = key) =>
      fetch(gateway.url + '/send', {
        method: 'POST',
        headers: { authorization, 'idempotency-key': idempotencyKey, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
    expect((await post('Bearer incorrect', body)).status).toBe(401);
    expect((await post(`Bearer ${credential}`, { ...body, extra: 'not allowed' })).status).toBe(400);
    expect((await post(`Bearer ${credential}`, body, 'short')).status).toBe(400);
    expect((await post(`Bearer ${credential}`, { ...body, text: 'x'.repeat(40_000) })).status).toBe(413);
    expect((await independent.sql`SELECT count(*)::int AS count FROM notify.mailbox_relay_receipts`)[0]!.count).toBe(0);
    expect(wire.messages).toHaveLength(0);
  });
});

describe('compiled independent relay boot and reboot (actual SQL/HTTP)', () => {
  const entry = fileURLToPath(new URL('../../dist/gateway/index.js', import.meta.url));
  const bearer = 'synthetic-independent-relay-private-bearer';
  const upstreamToken = 'synthetic-distinct-upstream-private-token';
  const sendUrl = 'https://not-contacted.example.invalid/send';
  async function freePort() {
    const server = createTcpServer();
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
