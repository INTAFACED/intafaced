import { randomUUID } from 'node:crypto';
import { connect } from 'nats';
import { recordInfraProbe } from '@intafaced/db';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { BUS_DELIVERED, JetStreamEventBus } from './jetstream-bus.js';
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


describe.skipIf(!available)('JetStreamEventBus — the at-least-once contract every handler is written against', () => {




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
      const before = Date.now();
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
