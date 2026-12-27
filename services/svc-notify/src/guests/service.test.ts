import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { GuestNotificationService } from './service.js';
import { EmailChannel } from '../channels/adapters.js';

const request = () => ({
  businessKey: `acknowledgement:${randomUUID()}`,
  contactId: randomUUID(),
  submissionId: randomUUID(),
  recipientEmail: 'prospect@example.com',
  message: { kind: 'enquiry_acknowledgement' as const },
});
const servers: Server[] = [];
async function gateway(answer: (res: ServerResponse) => void) {
  const messages: Array<Record<string, unknown>> = [];
  const keys: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      messages.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      keys.push(String(req.headers['idempotency-key']));
      answer(res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/send`;
  return { messages, keys, email: new EmailChannel({ url, token: 'fixture-gateway-token-at-least-16', timeoutMs: 2000 }) };
}

const drizzle = new URL('../../drizzle/', import.meta.url);

describe('Guest notification durable boundary (isolated PostgreSQL)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({
      service: 'notify',
      migrations: readdirSync(drizzle)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => readFileSync(new URL(f, drizzle), 'utf8')),
    });
  }, 30_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);
  afterEach(async () => {
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
  beforeEach(async () => {
    await db.sql`TRUNCATE notify.guest_notifications, notify.guest_erased_submissions, notify.guest_erasure_requests, notify.guest_address_rate_windows CASCADE`;
  });
  it.each([0, -3600000])(
    'a delayed committed claim cannot first hand off after erase, including wall-clock shift %i',
    async (wallShift) => {
      const wire = await gateway((res) => {
        res.writeHead(202);
        res.end('{}');
      });
      let committed!: () => void, release!: () => void;
      const claimCommitted = new Promise<void>((resolve) => {
        committed = resolve;
      });
      const delayedReturn = new Promise<void>((resolve) => {
        release = resolve;
      });
      const delayedSql = new Proxy(db.sql, {
        get(target, property, receiver) {
          if (property === 'begin')
            return async (...args: Parameters<typeof db.sql.begin>) => {
              const result = await target.begin(...args);
              committed();
              await delayedReturn;
              return result;
            };
          return Reflect.get(target, property, receiver);
        },
      });
      const input = request();
      const pending = new GuestNotificationService(delayedSql, wire.email, { timeoutMs: 100, leaseMs: 150 }).send(input);
      try {
        await claimCommitted;
        expect(
          (await db.sql`SELECT status,payload FROM notify.guest_notifications WHERE business_key=${input.businessKey}`)[0],
        ).toMatchObject({ status: 'attempting', payload: input });
        await db.sql`SELECT pg_sleep(0.18)`;
        const other = new GuestNotificationService(db.sql, wire.email);
        const erased = await other.eraseSubmission({ requestId: randomUUID(), submissionId: input.submissionId });
        expect(erased.erasedCount).toBe(1);
        if (wallShift) vi.spyOn(Date, 'now').mockReturnValue(Date.now() + wallShift);
        release();
        const result = await pending;
        expect(result).toMatchObject({ status: 'unresolved', code: 'guest.acceptance_unknown', reference: null, acceptedAt: null });
        expect(wire.messages).toHaveLength(0);
        expect(await other.get({ businessKey: input.businessKey })).toEqual(result);
        expect(
          (await db.sql`SELECT payload,erased_at FROM notify.guest_notifications WHERE business_key=${input.businessKey}`)[0],
        ).toMatchObject({ payload: null, erased_at: expect.any(Date) });
        expect(
          (await db.sql`SELECT submission_id FROM notify.guest_erased_submissions WHERE submission_id=${input.submissionId}`)[0],
        ).toMatchObject({ submission_id: input.submissionId });
      } finally {
        release();
        await pending.catch(() => undefined);
        vi.restoreAllMocks();
      }
    },
  );
  it.each(['accepted', 'unresolved'] as const)('%s erasure purges recipient and staff text without rewriting outcomes', async (outcome) => {
    const wire = await gateway((res) => {
      if (outcome === 'unresolved') return res.destroy();
      res.writeHead(202);
      res.end('{"id":"opaque-acceptance"}');
    });
    const input = {
      ...request(),
      message: { kind: 'information_request' as const, activityId: randomUUID(), staffText: 'Private founder request to remove.' },
    };
    const service = new GuestNotificationService(db.sql, wire.email);
    const accepted = await service.send(input);
    expect(accepted.status).toBe(outcome);
    await service.eraseSubmission({ requestId: randomUUID(), submissionId: input.submissionId });
    expect(await service.get({ businessKey: input.businessKey })).toEqual({ ...accepted, reference: null });
    const [stored] =
      await db.sql`SELECT payload, fingerprint, reference, erased_at FROM notify.guest_notifications WHERE id = ${accepted.notificationId}`;
    expect(stored!.payload).toBeNull();
    expect(stored!.reference).toBeNull();
    expect(stored!.erased_at).not.toBeNull();
    await expect(service.eraseSubmission({ requestId: randomUUID(), submissionId: input.submissionId })).resolves.toMatchObject({
      erasedCount: 0,
    });
  });
});
