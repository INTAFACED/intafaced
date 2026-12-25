import { afterEach, describe, expect, it, vi } from 'vitest';
import { EVENT_CATALOG } from './catalog.js';
import { createEnvelope, encodeEnvelope } from './envelope.js';
import { JS_API_TIMEOUT_MS, TRANSIENT_JS_CODES, retryTransientJetStream, type JetStreamRetryOptions } from './jetstream-bus.js';

const natsError = (code: string, message = code) => Object.assign(new Error(message), { name: 'NatsError', code });

const fakeClock = (): Required<Pick<JetStreamRetryOptions, 'now' | 'pause'>> & { elapsed: () => number; sleeps: number[] } => {
  let t = 0;
  const sleeps: number[] = [];
  return {
    now: () => t,
    pause: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    elapsed: () => t,
    sleeps,
  };
};

const emptyMessages = () => Object.assign((async function* () {})(), { stop: vi.fn() });

describe('JetStreamEventBus setup — transient JetStream timeouts during boot and restart (#10801)', () => {
  afterEach(() => {
    vi.doUnmock('nats');
    vi.resetModules();
  });

  it('gives JetStream API calls 15 s and retries a transient TIMEOUT from consumers.add on subscribe (trade-fills on svc-trade restart)', async () => {
    let addCalls = 0;
    const jsmOpts: unknown[] = [];
    const jsOpts: unknown[] = [];
    const consume = vi.fn(async () => emptyMessages());
    const consumer = { consume };
    const connection = {
      jetstreamManager: vi.fn(async (opts?: unknown) => {
        jsmOpts.push(opts);
        return {
          consumers: {
            add: vi.fn(async (_stream: string, cfg: unknown) => {
              addCalls += 1;
              if (addCalls === 1) throw natsError('TIMEOUT');
              return { config: cfg };
            }),
          },
        };
      }),
      jetstream: vi.fn((opts?: unknown) => {
        jsOpts.push(opts);
        return { consumers: { get: vi.fn(async () => consumer) } };
      }),
      drain: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };

    vi.resetModules();
    vi.doMock('nats', async () => ({ ...(await vi.importActual<typeof import('nats')>('nats')), connect: async () => connection }));

    const clock = fakeClock();
    const { JetStreamEventBus } = await import('./jetstream-bus.js');
    const bus = await JetStreamEventBus.connect({
      servers: 'nats://unused',
      producer: 'svc-trade',
      streamPrefix: 'LOCAL_TEST',
      setupRetry: clock,
    });
    try {
      const sub = await bus.subscribe('orderFilled', async () => undefined, { durable: 'trade-fills' });
      expect(addCalls).toBe(2);
      expect(clock.sleeps).toEqual([1_000]);
      expect(jsmOpts[0]).toMatchObject({ timeout: JS_API_TIMEOUT_MS });
      expect(jsOpts[0]).toMatchObject({ timeout: JS_API_TIMEOUT_MS });
      expect(JS_API_TIMEOUT_MS).toBeGreaterThanOrEqual(15_000);
      expect(consume).toHaveBeenCalledWith({ expires: 120_000, idle_heartbeat: 60_000 });
      await sub.unsubscribe();
    } finally {
      await bus.close();
    }
  });

  it('retries every transient NATS code and stops at once on a server refusal or after the deadline', async () => {
    for (const code of TRANSIENT_JS_CODES) {
      let calls = 0;
      const clock = fakeClock();
      const value = await retryTransientJetStream(async () => {
        calls += 1;
        if (calls === 1) throw natsError(code);
        return 'ok';
      }, clock);
      expect(value, code).toBe('ok');
      expect(calls, code).toBe(2);
    }

    let refusalCalls = 0;
    const refusalClock = fakeClock();
    await expect(
      retryTransientJetStream(async () => {
        refusalCalls += 1;
        throw natsError('404', 'stream not found');
      }, refusalClock),
    ).rejects.toThrow('stream not found');
    expect(refusalCalls).toBe(1);
    expect(refusalClock.sleeps).toEqual([]);

    let expiredCalls = 0;
    const expiredClock = fakeClock();
    await expect(
      retryTransientJetStream(
        async () => {
          expiredCalls += 1;
          throw natsError('TIMEOUT');
        },
        { ...expiredClock, retryForMs: 5_000, pauseMs: 1_000 },
      ),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(expiredCalls).toBe(6);
    expect(expiredClock.elapsed()).toBe(5_000);
  });

  it('silences bus.delivered on first attempt and logs it on redelivery', async () => {
    const payload = {
      marketId: 'btc-usdt',
      makerOrderId: '11111111-1111-4111-8111-111111111111',
      takerOrderId: '22222222-2222-4222-8222-222222222222',
      price: '64000',
      qty: '0.1',
      sequence: 1,
      ts: '2026-12-25T00:00:00.000Z',
    };
    const data = encodeEnvelope(
      createEnvelope({
        subject: EVENT_CATALOG.orderFilled.subject,
        version: EVENT_CATALOG.orderFilled.version,
        producer: 'svc-matching',
        idempotencyKey: 'delivered-log-test',
        payload,
      }),
    );
    const firstMsg = { data, ack: vi.fn(), nak: vi.fn(), info: { redeliveryCount: 1 } };
    const redeliveredMsg = { data, ack: vi.fn(), nak: vi.fn(), info: { redeliveryCount: 2 } };
    const consumer = {
      consume: vi.fn(async () =>
        Object.assign(
          (async function* () {
            yield firstMsg;
            yield redeliveredMsg;
          })(),
          { stop: vi.fn() },
        ),
      ),
    };
    const connection = {
      jetstreamManager: vi.fn(async () => ({
        consumers: { add: vi.fn(async (_stream: string, cfg: unknown) => ({ config: cfg })) },
      })),
      jetstream: vi.fn(() => ({ consumers: { get: vi.fn(async () => consumer) } })),
      drain: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
    };

    const logged: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((first?: unknown) => {
      logged.push(String(first));
    });
    vi.resetModules();
    vi.doMock('nats', async () => ({ ...(await vi.importActual<typeof import('nats')>('nats')), connect: async () => connection }));

    const { BUS_DELIVERED, JetStreamEventBus } = await import('./jetstream-bus.js');
    const bus = await JetStreamEventBus.connect({
      servers: 'nats://unused',
      producer: 'svc-trade',
      streamPrefix: 'LOCAL_TEST',
      setupRetry: fakeClock(),
    });
    try {
      const sub = await bus.subscribe('orderFilled', async () => undefined, { durable: 'trade-fills' });
      await vi.waitFor(() => {
        expect(firstMsg.ack).toHaveBeenCalledOnce();
        expect(redeliveredMsg.ack).toHaveBeenCalledOnce();
      });
      await sub.unsubscribe();

      const delivered = logged.flatMap((line) => {
        try {
          const parsed: unknown = JSON.parse(line);
          if (typeof parsed === 'object' && parsed !== null && 'event' in parsed && parsed.event === BUS_DELIVERED) {
            return [parsed];
          }
          return [];
        } catch {
          return [];
        }
      });
      expect(delivered).toHaveLength(1);
      expect(delivered[0]).toMatchObject({
        event: BUS_DELIVERED,
        subject: EVENT_CATALOG.orderFilled.subject,
        durable: 'trade-fills',
        attempt: 2,
      });
    } finally {
      logSpy.mockRestore();
      await bus.close();
    }
  });
});
