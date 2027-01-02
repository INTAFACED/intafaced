import {
  connect,
  type NatsConnection,
  type JetStreamClient,
  type JetStreamManager,
  type ConsumerInfo,
  RetentionPolicy,
  AckPolicy,
  DeliverPolicy,
} from 'nats';
import type { ModuleId } from '@intafaced/config';
import { EVENT_CATALOG, type EventDef, type EventName } from './catalog.js';
import { streamName, wildcard } from './subject.js';
import { decodeEnvelope, encodeEnvelope, type Envelope } from './envelope.js';
import {
  acceptEnvelope,
  buildEnvelope,
  type EventBus,
  type Handler,
  type Payload,
  type PublishOptions,
  type SubscribeOptions,
  type Subscription,
} from './bus.js';

export const JS_API_TIMEOUT_MS = 15_000;

export const TRANSIENT_JS_CODES: ReadonlySet<string> = new Set([
  'TIMEOUT',
  '503',
  '408',
  'CONNECTION_REFUSED',
  'CONNECTION_CLOSED',
  'CONNECTION_TIMEOUT',
  'DISCONNECT',
]);

export const JS_SETUP_RETRY_FOR_MS = 30_000;
const JS_SETUP_PAUSE_MS = 1_000;

export interface JetStreamRetryOptions {
  retryForMs?: number;
  pauseMs?: number;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
}

function errorCode(err: unknown): string {
  if (typeof err !== 'object' || err === null || !('code' in err)) return '';
  return String(err.code);
}

export async function retryTransientJetStream<T>(op: () => Promise<T>, opts: JetStreamRetryOptions = {}): Promise<T> {
  const retryForMs = opts.retryForMs ?? JS_SETUP_RETRY_FOR_MS;
  const pauseMs = opts.pauseMs ?? JS_SETUP_PAUSE_MS;
  const now = opts.now ?? Date.now;
  const pause = opts.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const until = now() + retryForMs;
  for (;;) {
    try {
      return await op();
    } catch (err) {
      if (!TRANSIENT_JS_CODES.has(errorCode(err)) || now() >= until) throw err;
      await pause(pauseMs);
    }
  }
}

export interface JetStreamBusOptions {
  servers: string;
  producer: string;
  streamPrefix?: string;
  ownedStreams?: readonly ModuleId[];
  name?: string;
  setupRetry?: JetStreamRetryOptions;
}

/**
 * Where the bus is, and who asks: a server gives each service an address with its own name and key in it (`nats://svc-trade:<key>@nats:4222`).
 * Answers then come to an inbox that only this service may read.
 */
export function busAddress(servers: string): { servers: string; user?: string; pass?: string; inboxPrefix?: string } {
  const [, scheme = '', user, pass, host] = /^([a-z]+:\/\/)?([^:@/]+):([^@/]+)@([^@/]+)\/?$/i.exec(servers.trim()) ?? [];
  if (user === undefined || pass === undefined || host === undefined) return { servers };
  return { servers: `${scheme}${host}`, user: decodeURIComponent(user), pass: decodeURIComponent(pass), inboxPrefix: `_INBOX.${user}` };
}

export class JetStreamEventBus implements EventBus {
  private readonly nc: NatsConnection;
  private readonly js: JetStreamClient;
  private readonly jsm: JetStreamManager;
  private readonly opts: Required<Pick<JetStreamBusOptions, 'producer' | 'streamPrefix'>>;
  private readonly subs: Subscription[] = [];
  private readonly setupRetry?: JetStreamRetryOptions;

  private constructor(init: {
    nc: NatsConnection;
    js: JetStreamClient;
    jsm: JetStreamManager;
    opts: Required<Pick<JetStreamBusOptions, 'producer' | 'streamPrefix'>>;
    setupRetry?: JetStreamRetryOptions;
  }) {
    this.nc = init.nc;
    this.js = init.js;
    this.jsm = init.jsm;
    this.opts = init.opts;
    this.setupRetry = init.setupRetry;
  }

  static async connect(opts: JetStreamBusOptions): Promise<JetStreamEventBus> {
    const nc = await connect({ ...busAddress(opts.servers), name: opts.name ?? opts.producer });
    const prefix = opts.streamPrefix ?? 'INTAFACED';
    try {
      const jsm = await retryTransientJetStream(() => nc.jetstreamManager({ timeout: JS_API_TIMEOUT_MS }), opts.setupRetry);
      const js = nc.jetstream({ timeout: JS_API_TIMEOUT_MS });

      for (const service of opts.ownedStreams ?? []) {
        await retryTransientJetStream(() => ensureStream(jsm, service, prefix), opts.setupRetry);
      }

      return new JetStreamEventBus({
        nc,
        js,
        jsm,
        opts: { producer: opts.producer, streamPrefix: prefix },
        setupRetry: opts.setupRetry,
      });
    } catch (err) {
      if (typeof nc.close === 'function') await nc.close().catch(() => undefined);
      throw err;
    }
  }

  async publish<K extends EventName>(name: K, payload: Payload<K>, opts: PublishOptions = {}): Promise<Envelope<Payload<K>>> {
    const def = EVENT_CATALOG[name] as EventDef;
    const env = buildEnvelope(name, payload, this.opts.producer, opts);
    await this.js.publish(def.subject, encodeEnvelope(env as Envelope), { msgID: env.idempotencyKey });
    return env;
  }

  async subscribe<K extends EventName>(name: K, handler: Handler<K>, opts: SubscribeOptions): Promise<Subscription> {
    const def = EVENT_CATALOG[name] as EventDef;
    const stream = streamName(def.service, this.opts.streamPrefix);

    const maxDeliver = opts.maxDeliver ?? DEFAULT_MAX_DELIVER;

    await retryTransientJetStream(
      () =>
        ensureConsumer(this.jsm, stream, {
          durable_name: opts.durable,
          ack_policy: AckPolicy.Explicit,
          deliver_policy: DeliverPolicy.All,
          filter_subject: def.subject,
          max_deliver: maxDeliver,
          ack_wait: ACK_WAIT_NS,
        }),
      this.setupRetry,
    );

    const consumer = await retryTransientJetStream(() => this.js.consumers.get(stream, opts.durable), this.setupRetry);
    const messages = await consumer.consume({ expires: 120_000, idle_heartbeat: 60_000 });

    let stopped = false;
    const pump = (async () => {
      for await (const msg of messages) {
        if (stopped) break;
        announceDelivered(def.subject, opts.durable, () => msg.info.redeliveryCount);
        try {
          const env = decodeEnvelope(msg.data);
          const validated = acceptEnvelope(name, env);
          await handler(validated, env as Envelope<Payload<K>>);
          msg.ack();
        } catch (err) {
          const attempt = msg.info.redeliveryCount;
          if (attempt >= maxDeliver) announceAbandoned(def.subject, opts.durable, attempt, msg.data, err);
          msg.nak(nakBackoffMs(attempt));
          if (!(err instanceof Error)) throw err;
        }
      }
    })();

    const sub: Subscription = {
      unsubscribe: async () => {
        stopped = true;
        messages.stop();
        await pump.catch(() => undefined);
      },
      behind: async () => {
        const { num_pending: waiting, num_ack_pending: open } = await this.jsm.consumers.info(stream, opts.durable);
        return waiting + open;
      },
    };

    if (opts.signal) opts.signal.addEventListener('abort', () => void sub.unsubscribe(), { once: true });
    this.subs.push(sub);
    return sub;
  }

  async close(): Promise<void> {
    await Promise.all(this.subs.map((s) => s.unsubscribe()));
    await this.nc.drain();
  }

  whenClosed(): Promise<void> {
    return this.nc.closed().then(() => undefined);
  }
}

export const BUS_DELIVERED = 'bus.delivered';

function announceDelivered(subject: string, durable: string, attempt: () => number): void {
  try {
    const deliveryAttempt = attempt();
    if (!(deliveryAttempt > 1)) return;
    console.log(
      JSON.stringify({
        level: 30,
        time: Date.now(),
        event: BUS_DELIVERED,
        subject,
        durable,
        attempt: deliveryAttempt,
        msg: 'bus delivered',
      }),
    );
  } catch {}
}

function announceAbandoned(subject: string, durable: string, attempt: number, data: Uint8Array, err: unknown): void {
  let idempotencyKey = 'unknown';
  let producer = 'unknown';
  try {
    const env = decodeEnvelope(data);
    idempotencyKey = env.idempotencyKey;
    producer = env.producer;
  } catch {}

  console.error(
    JSON.stringify({
      level: 'error',
      event: 'bus.message_abandoned',
      subject,
      durable,
      producer,
      idempotencyKey,
      attempts: attempt,
      reason: err instanceof Error ? err.message : String(err),
      msg:
        'event bus gave up on this message — max_deliver is spent, JetStream will not redeliver it, ' +
        'and nothing downstream will retry it. The stream retains it for 90 days: it can be replayed ' +
        'by resetting this durable consumer once the cause is fixed.',
    }),
  );
}

export function nakBackoffMs(redeliveryCount: number): number {
  const attempt = Number.isFinite(redeliveryCount) && redeliveryCount > 0 ? Math.floor(redeliveryCount) : 1;
  return Math.min(1_000 * 2 ** (attempt - 1), 8_000);
}

export const DEFAULT_MAX_DELIVER = 5;

export const ACK_WAIT_MS = 30_000;

export const ACK_WAIT_NS = ACK_WAIT_MS * 1_000_000;

async function ensureConsumer(jsm: JetStreamManager, stream: string, cfg: ConsumerConfigInput): Promise<void> {
  let live: ConsumerInfo;
  try {
    live = await jsm.consumers.add(stream, cfg);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/already exists|already in use/i.test(message)) throw err;
    live = await jsm.consumers.info(stream, cfg.durable_name);
  }

  if (live.config.max_deliver === cfg.max_deliver && live.config.ack_wait === cfg.ack_wait) return;

  await jsm.consumers.update(stream, cfg.durable_name, {
    max_deliver: cfg.max_deliver,
    ack_wait: cfg.ack_wait,
  });
}

interface ConsumerConfigInput {
  durable_name: string;
  ack_policy: AckPolicy;
  deliver_policy: DeliverPolicy;
  filter_subject: string;
  max_deliver: number;
  ack_wait: number;
}

export async function ensureStream(jsm: JetStreamManager, service: ModuleId, prefix = 'INTAFACED'): Promise<void> {
  const name = streamName(service, prefix);
  const config = {
    name,
    subjects: [wildcard(service)],
    retention: RetentionPolicy.Limits,
    max_age: 90 * 24 * 60 * 60 * 1_000_000_000,
    duplicate_window: 2 * 60 * 1_000_000_000,
  };

  try {
    await jsm.streams.add(config);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/already in use|stream name already/i.test(message)) {
      await jsm.streams.update(name, config);
      return;
    }
    throw err;
  }
}
