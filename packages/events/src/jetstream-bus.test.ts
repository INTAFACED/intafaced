import { randomUUID } from 'node:crypto';
import { connect } from 'nats';
import { recordInfraProbe } from '@intafaced/db';
import { afterAll, describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import { ACK_WAIT_NS, BUS_DELIVERED, JetStreamEventBus, nakBackoffMs } from './jetstream-bus.js';
import { streamName } from './subject.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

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

afterAll(async () => {
  await Promise.all(buses.map((b) => b.close().catch(() => undefined)));
});

describe('nak backoff', () => {
  it('treats a missing or nonsense redelivery count as the first attempt', () => {
    expect(nakBackoffMs(0)).toBe(1_000);
    expect(nakBackoffMs(-3)).toBe(1_000);
    expect(nakBackoffMs(Number.NaN)).toBe(1_000);
  });
});

describe.skipIf(!available)('JetStreamEventBus — the at-least-once contract every handler is written against', () => {
  it('delivers a published event to a durable subscriber', async () => {
    const b = await bus();
    const seen: string[] = [];
    const payload = user();

    await b.subscribe(
      'userCreated',
      async (p) => {
        seen.push(p.userId);
      },
      { durable: `d-${randomUUID().slice(0, 8)}` },
    );

    await b.publish('userCreated', payload);

    expect(await until(() => seen.includes(payload.userId))).toBe(true);
  });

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

  it('spaces the retries instead of spending the whole budget at once', async () => {
    const b = await bus();
    const payload = user();
    const at: number[] = [];

    await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId !== payload.userId) return;
        at.push(TEST_NOW_MS);
        throw new Error('transient');
      },
      { durable: `d-${randomUUID().slice(0, 8)}`, maxDeliver: 3 },
    );

    await b.publish('userCreated', payload);

    expect(await until(() => at.length >= 2, 12_000)).toBe(true);
    expect(at[1]! - at[0]!).toBeGreaterThan(400);
  });

  it('stops redelivering at maxDeliver rather than retrying forever', async () => {
    const b = await bus();
    const payload = user();
    let attempts = 0;

    const durable = `d-${randomUUID().slice(0, 8)}`;
    await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId !== payload.userId) return;
        attempts += 1;
        throw new Error('permanently broken');
      },
      { durable, maxDeliver: 3 },
    );

    await b.publish('userCreated', payload);

    expect(await until(() => attempts >= 3)).toBe(true);
    await untilBrokerDone(durable);
    expect(attempts).toBe(3);
  });

  it('writes one timed line per delivery, in the consuming process, holding no payload (#8657)', async () => {
    const b = await bus();
    const payload = user();
    const durable = `d-${randomUUID().slice(0, 8)}`;
    const lines: string[] = [];
    const realLog = console.log;
    console.log = (...args: unknown[]) => {
      lines.push(String(args[0]));
    };
    try {
      let calls = 0;
      let handled = false;
      await b.subscribe(
        'userCreated',
        async (p) => {
          calls += 1;
          if (p.userId === payload.userId) handled = true;
        },
        { durable },
      );
      const before = TEST_NOW_MS;
      await b.publish('userCreated', payload);
      const delivered = () =>
        lines
          .map((line) => {
            try {
              return JSON.parse(line) as Record<string, unknown>;
            } catch {
              return null;
            }
          })
          .filter((entry) => entry?.event === BUS_DELIVERED && entry?.durable === durable);
      expect(await until(() => handled)).toBe(true);
      const mine = delivered();
      expect(mine).toHaveLength(calls);
      for (const line of mine) {
        expect(line).toMatchObject({ level: 30, subject: 'intafaced.identity.user.created', attempt: 1, msg: 'bus delivered' });
        expect(Object.keys(line ?? {}).sort()).toEqual(['attempt', 'durable', 'event', 'level', 'msg', 'subject', 'time']);
      }
      expect(mine.at(-1)!.time as number).toBeGreaterThanOrEqual(before);
      expect(lines.join('\n')).not.toContain(payload.userId);
    } finally {
      console.log = realLog;
    }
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

  it('a second durable name gets its own copy — one stream, independent consumers', async () => {
    const b = await bus();
    const payload = user();
    const a: string[] = [];
    const c: string[] = [];

    await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId === payload.userId) a.push(p.userId);
      },
      { durable: `d-${randomUUID().slice(0, 8)}` },
    );
    await b.subscribe(
      'userCreated',
      async (p) => {
        if (p.userId === payload.userId) c.push(p.userId);
      },
      { durable: `d-${randomUUID().slice(0, 8)}` },
    );

    await b.publish('userCreated', payload);

    expect(await until(() => a.length >= 1 && c.length >= 1)).toBe(true);
  });

  it('unsubscribe stops delivery without closing the connection', async () => {
    const b = await bus();
    const seen: string[] = [];

    const durable = `d-${randomUUID().slice(0, 8)}`;
    const sub = await b.subscribe(
      'userCreated',
      async (p) => {
        seen.push(p.userId);
      },
      { durable },
    );
    await sub.unsubscribe();
    await vi.waitFor(async () => expect((await brokerHolds(durable)).pulls).toBe(0), { timeout: 10_000, interval: 50 });

    const before = await brokerHolds(durable);

    const after = user();
    await b.publish('userCreated', after);
    await vi.waitFor(async () => expect(await brokerHolds(durable)).toEqual({ ...before, undelivered: before.undelivered + 1 }), {
      timeout: 10_000,
      interval: 50,
    });

    expect(seen).not.toContain(after.userId);
  });
});
