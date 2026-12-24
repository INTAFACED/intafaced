import { createHash } from 'node:crypto';
import type { Context } from '@intafaced/contracts';
import { TRPCError } from '@intafaced/contracts/trpc';
import type { Sql } from 'postgres';
import {
  QUANT_DATABASE_URL_UNSET,
  QUANT_IDEMPOTENCY_KEY_INVALID,
  QUANT_IDEMPOTENCY_KEY_REQUIRED,
  QUANT_IDEMPOTENCY_KEY_REUSED,
  QUANT_KEY_NO_SUCH_ENDPOINT,
  QuantError,
} from '../errors.js';

type Principal = NonNullable<Context['principal']>;
type KeyScope = 'quant:read' | 'quant:run';

const QUANT_KEY_API: Readonly<Record<string, KeyScope>> = {
  'studio.list': 'quant:read',
  'studio.get': 'quant:read',
  'backtest.history': 'quant:read',
  'backtest.result': 'quant:read',
  'backtest.report': 'quant:read',
  'backtest.start': 'quant:run',
};

const QUANT_KEY_API_DOCS = '/developers/quant' as const;

const KEY_SHAPE = /^[\x21-\x7e]{1,128}$/;

export function refuseKeyCall(principal: Principal | null, paths: readonly string[]): void {
  if (!principal?.kid) return;
  for (const path of paths) {
    const scope = QUANT_KEY_API[path];
    if (!scope) {
      throw new TRPCError({
        code: 'NOT_FOUND',
        message: `${path} is not in the strategy API; an API key can't call it (see ${QUANT_KEY_API_DOCS})`,
        cause: new QuantError(QUANT_KEY_NO_SUCH_ENDPOINT, `${path} — no such endpoint for an API key`),
      });
    }
    if (!principal.scopes.includes(scope)) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: `Scope "${scope}" is required for ${path}`,
        cause: Object.assign(new Error(`Scope "${scope}" is required`), { code: 'scope.denied', docs: QUANT_KEY_API_DOCS }),
      });
    }
  }
}

export type QuantContext = Context & { readonly idempotencyKeyHeader?: string | null };

export function idempotencyKeyHeaderOf(headers: Record<string, string | string[] | undefined>): string | null {
  const raw = headers['idempotency-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === 'string' ? value : null;
}

export interface KeyIdempotencyRepository {
  claim(input: { readonly accountId: string; readonly key: string; readonly requestHash: string; readonly at: Date }): Promise<string>;
}

export function createMemoryKeyIdempotencyRepository(): KeyIdempotencyRepository {
  const rows = new Map<string, string>();
  return {
    async claim({ accountId, key, requestHash }) {
      const id = `${accountId}\u0000${key}`;
      if (!rows.has(id)) rows.set(id, requestHash);
      return rows.get(id)!;
    },
  };
}

function createPostgresKeyIdempotencyRepository(sql: Sql): KeyIdempotencyRepository {
  return {
    async claim({ accountId, key, requestHash, at }) {
      await sql`
        INSERT INTO quant.api_idempotency (account_id, idempotency_key, request_hash, created_at)
        VALUES (${accountId}, ${key}, ${requestHash}, ${at})
        ON CONFLICT (account_id, idempotency_key) DO NOTHING`;
      const [row] = await sql<{ request_hash: string }[]>`
        SELECT request_hash FROM quant.api_idempotency WHERE account_id = ${accountId} AND idempotency_key = ${key}`;
      if (!row) throw new Error('quant.api_idempotency: the claimed row is missing');
      return row.request_hash;
    },
  };
}

function refusingKeyIdempotencyRepository(): KeyIdempotencyRepository {
  return {
    async claim() {
      throw new QuantError(QUANT_DATABASE_URL_UNSET, 'DATABASE_URL is unset');
    },
  };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export async function claimKeyIdempotency(
  ctx: QuantContext,
  accountId: string,
  procedure: string,
  input: unknown,
  store: KeyIdempotencyRepository,
  at: Date,
): Promise<void> {
  if (!ctx.principal?.kid) return;
  const key = ctx.idempotencyKeyHeader;
  if (key === null || key === undefined || key === '') {
    throw new QuantError(QUANT_IDEMPOTENCY_KEY_REQUIRED, 'Idempotency-Key — an API key must send one to start a backtest');
  }
  if (!KEY_SHAPE.test(key)) {
    throw new QuantError(QUANT_IDEMPOTENCY_KEY_INVALID, 'Idempotency-Key — 1 to 128 printable characters, no spaces');
  }
  const requestHash = createHash('sha256')
    .update(`${procedure}\n${canonical(input)}`)
    .digest('hex');
  const stored = await store.claim({ accountId, key, requestHash, at });
  if (stored !== requestHash) {
    throw new QuantError(QUANT_IDEMPOTENCY_KEY_REUSED, 'Idempotency-Key — this key was used for a different request; nothing was run');
  }
}

export function openKeyIdempotencyRepository(
  env: { DATABASE_URL?: string | undefined; DATABASE_POOL_MAX?: string | undefined; sharedSql?: Sql | undefined },
  connect: (url: string, max: number) => Sql,
): { repository: KeyIdempotencyRepository; close: () => Promise<void> } {
  const url = env.DATABASE_URL?.trim();
  const pool = Number(env.DATABASE_POOL_MAX?.trim() ?? '');
  if (!url || !Number.isInteger(pool) || pool < 1 || pool > 200) {
    return { repository: refusingKeyIdempotencyRepository(), close: async () => undefined };
  }
  if (env.sharedSql) return { repository: createPostgresKeyIdempotencyRepository(env.sharedSql), close: async () => undefined };
  const sql = connect(url, pool);
  return { repository: createPostgresKeyIdempotencyRepository(sql), close: () => sql.end({ timeout: 5 }) };
}
