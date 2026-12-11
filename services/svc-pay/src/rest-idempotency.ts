import { createHash, randomUUID } from 'node:crypto';

export interface RestIdempotencyRecord {
  readonly statusCode: number;
  readonly body: unknown;
}

export type RestIdempotencyClaim =
  | { readonly kind: 'mine'; readonly token: string }
  | { readonly kind: 'replay'; readonly record: RestIdempotencyRecord }
  | { readonly kind: 'conflict' };

export interface RestIdempotencyStore {
  claim(ownerId: string, key: string, fingerprint: string): Promise<RestIdempotencyClaim>;
  put(ownerId: string, key: string, record: RestIdempotencyRecord, token: string): Promise<void>;
  abandon(ownerId: string, key: string, token: string): Promise<void>;
}

export function fingerprintRequest(method: string, path: string, body: unknown): string {
  const payload = `${method.toUpperCase()}\n${path}\n${stableStringify(body)}`;
  return createHash('sha256').update(payload).digest('hex');
}

function stableStringify(value: unknown): string {
  if (value === undefined) return '';
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      Object.defineProperty(out, key, {
        value: sortKeys(obj[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

type PendingSlot = { fingerprint: string; waiters: Array<() => void>; token: string };
type SettledSlot = { fingerprint: string; record: RestIdempotencyRecord };

export class MemoryRestIdempotencyStore implements RestIdempotencyStore {
  private readonly map = new Map<string, PendingSlot | SettledSlot>();

  async claim(ownerId: string, key: string, fingerprint: string): Promise<RestIdempotencyClaim> {
    const id = slotId(ownerId, key);
    for (;;) {
      const existing = this.map.get(id);
      if (existing && 'record' in existing) {
        if (existing.fingerprint !== fingerprint) return { kind: 'conflict' };
        return { kind: 'replay', record: existing.record };
      }
      if (existing && !('record' in existing)) {
        if (existing.fingerprint !== fingerprint) return { kind: 'conflict' };
        await new Promise<void>((resolve) => {
          existing.waiters.push(resolve);
        });
        continue;
      }
      const token = randomUUID();
      this.map.set(id, { fingerprint, waiters: [], token });
      return { kind: 'mine', token };
    }
  }

  async put(ownerId: string, key: string, record: RestIdempotencyRecord, token: string): Promise<void> {
    const id = slotId(ownerId, key);
    const existing = this.map.get(id);
    if (!existing || 'record' in existing) return;
    if (existing.token !== token) return;
    const { fingerprint, waiters } = existing;
    this.map.set(id, { fingerprint, record });
    for (const wake of waiters) wake();
  }

  async abandon(ownerId: string, key: string, token: string): Promise<void> {
    const id = slotId(ownerId, key);
    const existing = this.map.get(id);
    if (!existing || 'record' in existing) return;
    if (existing.token !== token) return;
    this.map.delete(id);
    for (const wake of existing.waiters) wake();
  }
}

export type RestIdempotencySql = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (strings: TemplateStringsArray, ...values: any[]): Promise<readonly any[]>;
};

const STALE_PENDING_MS = 15 * 60 * 1000;

const DEFAULT_POLL_MS = 50;
const DEFAULT_MAX_WAITS = 200;

export class PostgresRestIdempotencyStore implements RestIdempotencyStore {
  constructor(
    private readonly sql: RestIdempotencySql,
    private readonly opts: { pollMs?: number; maxWaits?: number } = {},
  ) {}

  async claim(ownerId: string, key: string, fingerprint: string): Promise<RestIdempotencyClaim> {
    const inserted = (await this.sql`
      INSERT INTO pay.rest_idempotency (owner_id, idempotency_key, request_fingerprint, status_code, response_body)
      VALUES (${ownerId}, ${key}, ${fingerprint}, 0, ${null})
      ON CONFLICT (owner_id, idempotency_key) DO NOTHING
      RETURNING updated_at::text AS token
    `) as ReadonlyArray<{ token: string }>;
    if (inserted[0]) return { kind: 'mine', token: inserted[0].token };

    const reclaimed = (await this.sql`
      UPDATE pay.rest_idempotency
         SET updated_at = now()
       WHERE owner_id = ${ownerId}
         AND idempotency_key = ${key}
         AND request_fingerprint = ${fingerprint}
         AND status_code = 0
         AND updated_at < now() - ${`${STALE_PENDING_MS} milliseconds`}::interval
      RETURNING updated_at::text AS token
    `) as ReadonlyArray<{ token: string }>;
    if (reclaimed[0]) return { kind: 'mine', token: reclaimed[0].token };

    const pollMs = this.opts.pollMs ?? DEFAULT_POLL_MS;
    const maxWaits = this.opts.maxWaits ?? DEFAULT_MAX_WAITS;
    for (let i = 0; i < maxWaits; i++) {
      const rows = (await this.sql`
        SELECT request_fingerprint, status_code, response_body
        FROM pay.rest_idempotency
        WHERE owner_id = ${ownerId} AND idempotency_key = ${key}
      `) as ReadonlyArray<{
        request_fingerprint: string;
        status_code: number;
        response_body: unknown;
      }>;
      const row = rows[0];
      if (!row) {
        return this.claim(ownerId, key, fingerprint);
      }
      if (row.request_fingerprint !== fingerprint) return { kind: 'conflict' };
      if (row.status_code !== 0) {
        return {
          kind: 'replay',
          record: { statusCode: row.status_code, body: row.response_body },
        };
      }
      await new Promise((r) => setTimeout(r, pollMs));
    }
    throw new Error(`rest idempotency claim for ${ownerId}/${key} stalled while pending`);
  }

  async put(ownerId: string, key: string, record: RestIdempotencyRecord, token: string): Promise<void> {
    await this.sql`
      UPDATE pay.rest_idempotency
      SET status_code = ${record.statusCode},
          response_body = ${record.body as never},
          updated_at = now()
      WHERE owner_id = ${ownerId}
        AND idempotency_key = ${key}
        AND status_code = 0
        AND updated_at::text = ${token}
    `;
  }

  async abandon(ownerId: string, key: string, token: string): Promise<void> {
    await this.sql`
      DELETE FROM pay.rest_idempotency
      WHERE owner_id = ${ownerId}
        AND idempotency_key = ${key}
        AND status_code = 0
        AND updated_at::text = ${token}
    `;
  }
}

function slotId(ownerId: string, key: string): string {
  return `${ownerId}\0${key}`;
}
