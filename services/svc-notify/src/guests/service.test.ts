import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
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

describe('Guest notification durable boundary (isolated PostgreSQL)', () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createTestDatabase({
      service: 'notify',
      migrations: [readFileSync(new URL('../../drizzle/0009_guest_notifications.sql', import.meta.url), 'utf8')],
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
    await db.truncateAll();
  });
  it('accepts one contact acknowledgement on the actual socket and never claims questionnaire completion or delivery', async () => {
    const wire = await gateway((res) => {
      res.writeHead(202);
      res.end('{"id":"gateway-accepted-1"}');
    });
    const input = request();
    const service = new GuestNotificationService(db.sql, wire.email);
    const accepted = await service.send(input);
    expect(accepted).toMatchObject({ status: 'accepted', code: null, reference: 'gateway-accepted-1' });
    expect(accepted.attemptedAt).not.toBeNull();
    expect(accepted.acceptedAt).not.toBeNull();
    expect(wire.messages).toEqual([
      expect.objectContaining({
        to: input.recipientEmail,
        href: null,
        subject: 'Your INTAFACED enquiry',
        text: 'Thanks for your interest in INTAFACED. We’ve received your contact details. The team reviews enquiries before arranging calls.',
      }),
    ]);
    expect(await new GuestNotificationService(db.sql, wire.email).send(input)).toEqual(accepted);
    expect(wire.messages).toHaveLength(1);
    expect(wire.keys).toEqual([expect.stringMatching(/^guest-email-v1:[a-f0-9]{64}$/)]);
    expect(wire.keys[0]).not.toContain(accepted.notificationId);
    expect(wire.keys[0]).not.toContain(input.businessKey);
    expect(accepted).not.toHaveProperty('deliveredAt');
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
              const result = await target.begin(...args); // Actual PostgreSQL COMMIT, not a fabricated claim.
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
  it('gateway acceptance followed by a SQL-write failure expires to unresolved after restart, with no second send', async () => {
    const seen: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      seen.push(JSON.parse(body) as Record<string, unknown>);
      return new Response('{"id":"accepted-before-crash"}', { status: 202, headers: { 'content-type': 'application/json' } });
    };
    const email = new EmailChannel(
      { url: 'http://127.0.0.1:9/send', token: 'fixture-gateway-token-at-least-16', timeoutMs: 2000 },
      fetchImpl,
    );
    await db.sql.unsafe(`CREATE FUNCTION notify.inject_guest_crash() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.status = 'accepted' THEN RAISE EXCEPTION 'injected acceptance write crash'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER inject_guest_crash BEFORE UPDATE ON notify.guest_notifications FOR EACH ROW EXECUTE FUNCTION notify.inject_guest_crash();`);
    try {
      const input = request();
      // Deadline stays 100ms. The old 120ms lease left 20ms after the claim, so a
      // slow commit stored acceptance_unknown and never called the gateway. The
      // lease is longer than a claim. The gateway answers in this turn, so the
      // deadline is not a race against a socket. Lease expiry is moved in SQL.
      const options = { timeoutMs: 100, leaseMs: 30_000 };
      await expect(new GuestNotificationService(db.sql, email, options).send(input)).rejects.toMatchObject({
        code: 'guest.storage_unavailable',
      });
      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ to: input.recipientEmail, channel: 'email' });
      const [held] = await db.sql`SELECT status, code FROM notify.guest_notifications WHERE business_key = ${input.businessKey}`;
      expect(held).toMatchObject({ status: 'attempting', code: null });
      expect(await new GuestNotificationService(db.sql, email, options).send(input)).toMatchObject({ status: 'attempting' });
      await db.sql`UPDATE notify.guest_notifications SET lease_until = clock_timestamp() - interval '1 millisecond' WHERE business_key = ${input.businessKey}`;
      expect(await new GuestNotificationService(db.sql, email, options).send(input)).toMatchObject({
        status: 'unresolved',
        code: 'guest.acceptance_unknown',
      });
      expect(seen).toHaveLength(1);
    } finally {
      await db.sql.unsafe('DROP TRIGGER inject_guest_crash ON notify.guest_notifications; DROP FUNCTION notify.inject_guest_crash()');
    }
  });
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
    // Privacy verification inspects owned durable storage: a receipt alone
    // cannot prove the confidential original was actually purged.
    const [stored] =
      await db.sql`SELECT payload, fingerprint, reference, erased_at FROM notify.guest_notifications WHERE id = ${accepted.notificationId}`;
    expect(stored!.payload).toBeNull();
    expect(stored!.reference).toBeNull();
    expect(stored!.erased_at).not.toBeNull();
    await expect(service.eraseSubmission({ requestId: randomUUID(), submissionId: input.submissionId })).resolves.toMatchObject({
      erasedCount: 0,
    });
  });
  it.each(['call_invitation', 'follow_up'] as const)('sends a fixed %s wrapper around an attributed saved staff action', async (kind) => {
    const wire = await gateway((res) => {
      res.writeHead(202);
      res.end('{}');
    });
    const input = { ...request(), message: { kind, activityId: randomUUID(), staffText: 'Please let us know what works for you.' } };
    expect(await new GuestNotificationService(db.sql, wire.email).send(input)).toMatchObject({ status: 'accepted' });
    expect(wire.messages[0]).toMatchObject({ to: input.recipientEmail, kind, href: null });
    expect(wire.messages[0]!.text).toContain(input.message.staffText);
    expect(wire.messages[0]).not.toHaveProperty('html');
  });
});
