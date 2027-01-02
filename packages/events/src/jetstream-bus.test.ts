import { randomUUID } from 'node:crypto';
import { connect } from 'nats';
import { JsMsgImpl } from 'nats/lib/jetstream/jsmsg.js';
import { recordInfraProbe } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ACK_WAIT_NS, busAddress, JetStreamEventBus } from './jetstream-bus.js';
import { streamName } from './subject.js';

const URL = process.env.NATS_URL ?? 'nats://localhost:4222';

async function natsReachable(): Promise<boolean> {
  try {
    const nc = await connect({ servers: URL, timeout: 3_000, maxReconnectAttempts: 0 });
    await nc.close();
    recordInfraProbe({ dependency: 'nats', outcome: 'ran', target: URL });
    return true;
  } catch (err) {
    recordInfraProbe({
      dependency: 'nats',
      outcome: 'skipped',
      target: URL,
      reason: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}

const available = await natsReachable();

const PREFIX = `TEST${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
const buses: JetStreamEventBus[] = [];

async function bus(): Promise<JetStreamEventBus> {
  const b = await JetStreamEventBus.connect({
    servers: URL,
    producer: 'svc-identity',
    streamPrefix: PREFIX,
    ownedStreams: ['identity'],
  });
  buses.push(b);
  return b;
}

async function brokerHolds(durable: string): Promise<{ undelivered: number; unacked: number; pulls: number }> {
  const nc = await connect({ servers: URL });
  try {
    const info = await (await nc.jetstreamManager()).consumers.info(streamName('identity', PREFIX), durable);
    return { undelivered: info.num_pending, unacked: info.num_ack_pending, pulls: info.num_waiting };
  } finally {
    await nc.close();
  }
}

async function untilBrokerDone(durable: string, timeoutMs = 20_000): Promise<void> {
  await vi.waitFor(async () => expect(await brokerHolds(durable)).toMatchObject({ undelivered: 0, unacked: 0 }), {
    timeout: timeoutMs,
    interval: 50,
  });
}

function user() {
  return { userId: randomUUID(), handle: `h-${randomUUID().slice(0, 8)}` };
}

async function until(predicate: () => boolean, timeoutMs = 8_000): Promise<boolean> {
  return vi
    .waitFor(() => expect(predicate()).toBe(true), { timeout: timeoutMs, interval: 25 })
    .then(
      () => true,
      () => predicate(),
    );
}

// The bus asks the server for 1 s before the second delivery and 2 s before the third. The server here is asked for a
// twentieth of that: it still counts, holds back and redelivers by itself.
beforeAll(() => {
  const nak = JsMsgImpl.prototype.nak;
  vi.spyOn(JsMsgImpl.prototype, 'nak').mockImplementation(function (this: JsMsgImpl, millis?: number) {
    nak.call(this, millis === undefined ? undefined : millis / 20);
  });
});

afterAll(async () => {
  vi.restoreAllMocks();
  await Promise.all(buses.map((b) => b.close().catch(() => undefined)));
});

describe.skipIf(!available)('JetStreamEventBus — the at-least-once contract every handler is written against', () => {
  it('redelivers when the handler throws, and stops when it returns', async () => {
    const b = await bus();
    const payload = user();
    let attempts = 0;

    const durable = `d-${randomUUID().slice(0, 8)}`;
    await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId !== payload.userId) return;
        attempts += 1;
        if (attempts < 2) throw new Error('transient — nak me');
      },
      { durable, maxDeliver: 5 },
    );

    await b.publish('userCreated', payload);

    expect(await until(() => attempts >= 2)).toBe(true);
    await untilBrokerDone(durable);
    expect(attempts).toBe(2);
  });

  // Catches: somebody who goes on as if every event from before was read, while one is still being worked on or waits for its next try.
  it('says how many events a subscriber still has to finish', async () => {
    const b = await bus();
    const [first, second] = [user(), user()];
    let goes: () => void = () => undefined;
    const mayGo = new Promise<void>((is) => (goes = is));
    let tries = 0;
    const waits = await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId === first.userId) await mayGo;
        if (p.userId === second.userId && (tries += 1) < 2) throw new Error('TEST: not yet');
      },
      { durable: `d-${randomUUID().slice(0, 8)}` },
    );
    await b.publish('userCreated', first);
    await b.publish('userCreated', second);
    await vi.waitFor(async () => expect(await waits.behind()).toBeGreaterThanOrEqual(2), { timeout: 8_000, interval: 25 });
    goes();
    await vi.waitFor(async () => expect(await waits.behind()).toBe(0), { timeout: 8_000, interval: 25 });
    expect(tries).toBe(2);
  });

  it('says so, once, when it gives up — the message is otherwise abandoned in silence', async () => {
    const b = await bus();
    const payload = user();
    const key = `abandoned-${randomUUID()}`;
    const lines: string[] = [];
    const realError = console.error;
    console.error = (...args: unknown[]) => {
      lines.push(String(args[0]));
    };

    try {
      let attempts = 0;
      const durable = `d-${randomUUID().slice(0, 8)}`;
      await b.subscribe(
        'userCreated',
        async (p) => {
          if (p.userId !== payload.userId) return;
          attempts += 1;
          throw new Error('permanently broken');
        },
        { durable, maxDeliver: 2 },
      );

      await b.publish('userCreated', payload, { idempotencyKey: key });
      expect(await until(() => attempts >= 2)).toBe(true);
      await untilBrokerDone(durable);

      const announced = lines
        .map((line) => {
          try {
            return JSON.parse(line) as Record<string, unknown>;
          } catch {
            return null;
          }
        })
        .filter((entry) => entry?.event === 'bus.message_abandoned' && entry?.idempotencyKey === key);

      expect(announced).toHaveLength(1);
      expect(announced[0]).toMatchObject({
        subject: 'intafaced.identity.user.created',
        attempts: 2,
        reason: 'permanently broken',
      });
      expect(announced[0]!.durable).toBeTruthy();
    } finally {
      console.error = realError;
    }
  });

  it('applies a changed maxDeliver to a durable that already exists', async () => {
    const b = await bus();
    const durable = `d-${randomUUID().slice(0, 8)}`;

    const first = await b.subscribe('userCreated', async () => {}, { durable, maxDeliver: 2 });
    await first.unsubscribe();

    const second = await b.subscribe('userCreated', async () => {}, { durable, maxDeliver: 4 });
    await second.unsubscribe();

    const nc = await connect({ servers: URL });
    try {
      const info = await (await nc.jetstreamManager()).consumers.info(`${PREFIX}_IDENTITY`, durable);
      expect(info.config.max_deliver).toBe(4);
      expect(info.config.ack_wait).toBe(ACK_WAIT_NS);
    } finally {
      await nc.close();
    }
  });

  it('publishes the same idempotency key once — server-side dedupe inside the window', async () => {
    const b = await bus();
    const payload = user();
    const seen: string[] = [];
    const key = `dedupe-${randomUUID()}`;

    const durable = `d-${randomUUID().slice(0, 8)}`;
    await b.subscribe(
      'userCreated',
      async (p, env) => {
        if (p.userId === payload.userId) seen.push(env.idempotencyKey);
      },
      { durable },
    );

    await b.publish('userCreated', payload, { idempotencyKey: key });
    await b.publish('userCreated', payload, { idempotencyKey: key });

    expect(await until(() => seen.length >= 1)).toBe(true);
    await untilBrokerDone(durable);
    expect(seen).toHaveLength(1);
  });
});

// Catches: a service that leaves its name and key in the address, where the client doesn't look, and is refused on a server.
describe('where the bus is', () => {
  it('names who asks, where each service has a key of its own', () => {
    const key = randomUUID();
    expect(busAddress(`nats://svc-trade:${key}@nats:4222`)).toEqual({
      servers: 'nats://nats:4222',
      user: 'svc-trade',
      pass: key,
      inboxPrefix: '_INBOX.svc-trade',
    });
    for (const open of ['nats://127.0.0.1:4222', 'nats:4222', 'nats://a:4222,nats://b:4222'])
      expect(busAddress(open)).toEqual({ servers: open });
  });
});
