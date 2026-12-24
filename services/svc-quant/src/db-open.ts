import postgres, { type Sql } from 'postgres';
import { QUANT_DATABASE_POOL_MAX_UNSET, QUANT_DATABASE_URL_UNSET, QuantError } from './errors.js';

export type QuantDbEnv = { DATABASE_URL?: string | undefined; DATABASE_POOL_MAX?: string | undefined; sql?: Sql | undefined };
type QuantDbUnsetCode = typeof QUANT_DATABASE_URL_UNSET | typeof QUANT_DATABASE_POOL_MAX_UNSET;

export const noopQuantClose = async (): Promise<void> => undefined;

export function refuseQuantRepository<T extends object>(code: QuantDbUnsetCode, detail: string): T;
export function refuseQuantRepository(code: QuantDbUnsetCode, detail: string): object {
  const fail = async (): Promise<never> => {
    throw new QuantError(code, detail);
  };
  return new Proxy<Record<PropertyKey, unknown>>(
    {},
    {
      get: (_target, prop) => (prop === 'then' ? undefined : fail),
    },
  );
}

export function resolveQuantDb(
  env: QuantDbEnv,
): { ok: true; url: string; pool: number } | { ok: false; code: QuantDbUnsetCode; detail: string } {
  const url = env.DATABASE_URL?.trim();
  if (!url) return { ok: false, code: QUANT_DATABASE_URL_UNSET, detail: 'DATABASE_URL is unset' };
  const rawPool = env.DATABASE_POOL_MAX?.trim() ?? '';
  if (!rawPool) return { ok: false, code: QUANT_DATABASE_POOL_MAX_UNSET, detail: 'DATABASE_POOL_MAX is unset' };
  const pool = Number(rawPool);
  if (!Number.isInteger(pool) || pool < 1 || pool > 200) {
    return { ok: false, code: QUANT_DATABASE_POOL_MAX_UNSET, detail: 'DATABASE_POOL_MAX must be an integer from 1 to 200' };
  }
  return { ok: true, url, pool };
}

export function acquireQuantPool(env: QuantDbEnv, db: { url: string; pool: number }): { sql: Sql; close: () => Promise<void> } {
  if (env.sql) return { sql: env.sql, close: noopQuantClose };
  const sql = postgres(db.url, { max: db.pool, idle_timeout: 15, onnotice: () => undefined });
  return { sql, close: () => sql.end({ timeout: 5 }) };
}

export function openQuantRepository<T extends object>(
  env: QuantDbEnv,
  create: (sql: Sql) => T,
): { repository: T; close: () => Promise<void> } {
  const db = resolveQuantDb(env);
  if (!db.ok) return { repository: refuseQuantRepository<T>(db.code, db.detail), close: noopQuantClose };
  const { sql, close } = acquireQuantPool(env, db);
  return { repository: create(sql), close };
}
