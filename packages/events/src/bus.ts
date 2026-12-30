import type { EventDef, EventName, EventCatalog } from './catalog.js';
import { EVENT_CATALOG } from './catalog.js';
import { createEnvelope, type Envelope } from './envelope.js';
import type { z } from 'zod';

export type Payload<K extends EventName> = z.infer<EventCatalog[K]['schema']>;

export interface PublishOptions {
  idempotencyKey?: string;
  traceparent?: string;
  causationId?: string;
  correlationId?: string;
  occurredAt?: Date;
}

export interface Handler<K extends EventName> {
  (payload: Payload<K>, envelope: Envelope<Payload<K>>): Promise<void> | void;
}

export interface SubscribeOptions {
  durable: string;
  maxDeliver?: number;
  signal?: AbortSignal;
}

export interface Subscription {
  unsubscribe(): Promise<void>;
  /** How many events wait for this subscriber, or were given to it and aren't finished. */
  behind(): Promise<number>;
}

export interface EventBus {
  publish<K extends EventName>(name: K, payload: Payload<K>, opts?: PublishOptions): Promise<Envelope<Payload<K>>>;
  subscribe<K extends EventName>(name: K, handler: Handler<K>, opts: SubscribeOptions): Promise<Subscription>;
  close(): Promise<void>;
}

export class EventValidationError extends Error {
  constructor(
    readonly subject: string,
    readonly issues: readonly string[],
  ) {
    super(`Payload rejected for "${subject}":\n  - ${issues.join('\n  - ')}`);
    this.name = 'EventValidationError';
  }
}

export class EventSchemaDriftError extends Error {
  constructor(
    readonly subject: string,
    readonly producer: string,
    readonly dropped: readonly string[],
  ) {
    super(
      `Schema drift on "${subject}" from producer "${producer}": this build's schema does not declare ` +
        `${dropped.map((k) => `"${k}"`).join(', ')}, so validation would have DROPPED ` +
        `${dropped.length === 1 ? 'it' : 'them'} silently. Refused instead. ` +
        `Rebuild @intafaced/events and this service against the same catalog (a stale dist is the usual cause).`,
    );
    this.name = 'EventSchemaDriftError';
  }
}

export class EventVersionMismatchError extends Error {
  constructor(
    readonly subject: string,
    readonly producer: string,
    readonly envelopeVersion: number,
    readonly catalogVersion: number,
  ) {
    super(
      `Version mismatch on "${subject}" from producer "${producer}": envelope is v${envelopeVersion}, ` +
        `this build's catalog is v${catalogVersion}. The catalog holds exactly ONE schema per subject, ` +
        `so there is no schema here that can read v${envelopeVersion} — parsing it would be a guess. Refused.`,
    );
    this.name = 'EventVersionMismatchError';
  }
}

export class EventSubjectMismatchError extends Error {
  constructor(
    readonly expectedSubject: string,
    readonly envelopeSubject: string,
    readonly producer: string,
  ) {
    super(
      `Subject mismatch on delivery from producer "${producer}": subscription expects "${expectedSubject}", ` +
        `envelope carries "${envelopeSubject}". Refused — the payload must not be read under the wrong catalog entry.`,
    );
    this.name = 'EventSubjectMismatchError';
  }
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function droppedPaths(raw: unknown, parsed: unknown, prefix = ''): string[] {
  const out: string[] = [];

  if (isPlainObject(raw) && isPlainObject(parsed)) {
    for (const key of Object.keys(raw)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (raw[key] === undefined) continue;
      if (!(key in parsed)) out.push(path);
      else out.push(...droppedPaths(raw[key], parsed[key], path));
    }
    return out;
  }

  if (Array.isArray(raw) && Array.isArray(parsed) && raw.length === parsed.length) {
    for (let i = 0; i < raw.length; i++) out.push(...droppedPaths(raw[i], parsed[i], `${prefix}[${i}]`));
  }

  return out;
}

export function validatePayload<K extends EventName>(name: K, payload: unknown, producer = 'unknown'): Payload<K> {
  const def = EVENT_CATALOG[name] as EventDef;
  const result = def.schema.safeParse(payload);
  if (!result.success) {
    throw new EventValidationError(
      def.subject,
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }

  const dropped = droppedPaths(payload, result.data);
  if (dropped.length > 0) throw new EventSchemaDriftError(def.subject, producer, dropped);

  return result.data as Payload<K>;
}

export function acceptEnvelope<K extends EventName>(name: K, envelope: Envelope): Payload<K> {
  const def = EVENT_CATALOG[name] as EventDef;
  if (envelope.subject !== def.subject) {
    throw new EventSubjectMismatchError(def.subject, envelope.subject, envelope.producer);
  }
  if (envelope.version !== def.version) {
    throw new EventVersionMismatchError(def.subject, envelope.producer, envelope.version, def.version);
  }
  return validatePayload(name, envelope.payload, envelope.producer);
}

export function buildEnvelope<K extends EventName>(
  name: K,
  payload: Payload<K>,
  producer: string,
  opts: PublishOptions = {},
): Envelope<Payload<K>> {
  const def = EVENT_CATALOG[name] as EventDef;
  const validated = validatePayload(name, payload, producer);
  const env = createEnvelope<Payload<K>>({
    subject: def.subject,
    version: def.version,
    producer,
    idempotencyKey: opts.idempotencyKey ?? crypto.randomUUID(),
    payload: validated,
    ...(opts.occurredAt ? { occurredAt: opts.occurredAt } : {}),
    ...(opts.traceparent ? { traceparent: opts.traceparent } : {}),
    ...(opts.causationId ? { causationId: opts.causationId } : {}),
    ...(opts.correlationId ? { correlationId: opts.correlationId } : {}),
  });
  return env;
}

export interface SeenStore {
  checkAndSet(key: string): Promise<boolean>;
  commit(key: string): Promise<void>;
  release?(key: string): Promise<void>;
}

export class MemorySeenStore implements SeenStore {
  private readonly seen = new Set<string>();
  private readonly claimed = new Set<string>();
  constructor(private readonly max = 100_000) {}

  async checkAndSet(key: string): Promise<boolean> {
    if (this.seen.has(key)) return true;
    this.claimed.add(key);
    return false;
  }

  async commit(key: string): Promise<void> {
    this.claimed.delete(key);
    if (this.seen.has(key)) return;
    if (this.seen.size >= this.max) {
      const oldest = this.seen.values().next();
      if (!oldest.done) this.seen.delete(oldest.value);
    }
    this.seen.add(key);
  }

  async release(key: string): Promise<void> {
    this.claimed.delete(key);
  }
}

const inflightByStore = new WeakMap<SeenStore, Set<string>>();

function inflightFor(store: SeenStore): Set<string> {
  let held = inflightByStore.get(store);
  if (!held) {
    held = new Set();
    inflightByStore.set(store, held);
  }
  return held;
}

export function idempotent<K extends EventName>(handler: Handler<K>, store: SeenStore, scope: string): Handler<K> {
  const held = inflightFor(store);
  return async (payload, envelope) => {
    const key = `${scope}:${envelope.subject}:${envelope.idempotencyKey}`;
    if (held.has(key)) throw new Error('idempotent: delivery still in flight');
    held.add(key);
    try {
      if (await store.checkAndSet(key)) return;
      await handler(payload, envelope);
      await store.commit(key);
    } catch (err) {
      await store.release?.(key);
      throw err;
    } finally {
      held.delete(key);
    }
  };
}
