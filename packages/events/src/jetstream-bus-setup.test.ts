import { afterEach, describe, expect, it, vi } from 'vitest';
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
});
