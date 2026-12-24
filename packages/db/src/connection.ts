import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql, type TransactionSql } from 'postgres';

export interface DbOptions {
  url: string;
  schema: string;
  max: number;
  ssl?: boolean;
  statementTimeoutMs?: number;
  idleInTransactionTimeoutMs?: number;
  idleTimeoutSeconds?: number;
  onNotice?: (notice: unknown) => void;
}

export interface Db<TSchema extends Record<string, unknown> = Record<string, never>> {
  readonly drizzle: PostgresJsDatabase<TSchema>;
  readonly sql: Sql;
  close(): Promise<void>;
}

export function createDb<TSchema extends Record<string, unknown>>(options: DbOptions, schema: TSchema): Db<TSchema> {
  const sql = postgres(options.url, {
    max: publishedPoolMax(options.max),
    ssl: options.ssl ? 'require' : false,
    connection: {
      search_path: `${options.schema},public`,
      application_name: options.schema,
      statement_timeout: options.statementTimeoutMs ?? 15_000,
      idle_in_transaction_session_timeout: options.idleInTransactionTimeoutMs ?? 60_000,
    },
    connect_timeout: 10,
    idle_timeout: options.idleTimeoutSeconds ?? 60,
    onnotice: options.onNotice ?? (() => undefined),
  });

  return {
    drizzle: drizzle(sql, { schema }),
    sql,
    close: async () => {
      await sql.end({ timeout: 5 });
    },
  };
}

export type Queryable = Sql | TransactionSql;

export function requireConnection(db: Queryable): Sql {
  if ('begin' in db) return db;
  throw new Error('requireConnection: a transaction cannot begin another; use savepoint');
}

export type Isolation = 'serializable' | 'repeatable read' | 'read committed';

export interface TransactionOptions {
  isolation?: Isolation;
  maxAttempts?: number;
}

export async function transaction<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>, options: TransactionOptions = {}): Promise<T> {
  const isolation = options.isolation ?? 'serializable';
  const maxAttempts = options.maxAttempts ?? 5;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return (await sql.begin(`isolation level ${isolation}`, fn)) as T;
    } catch (err) {
      lastError = err;
      if (!isSerializationFailure(err) || attempt === maxAttempts) throw err;
      await sleep(Math.random() * 2 ** attempt * 5);
    }
  }

  throw lastError;
}

export async function serializable<T>(sql: Sql, fn: (tx: TransactionSql) => Promise<T>, maxAttempts = 5): Promise<T> {
  return transaction(sql, fn, { isolation: 'serializable', maxAttempts });
}

export function isSerializationFailure(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  return code === '40001' || code === '40P01';
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function publishedPoolMax(value: number | undefined | null): number {
  if (value === undefined || value === null) {
    throw new Error('createDb max is unset — refuse to invent 10');
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('createDb max is not a legal pool — refuse to invent 10');
  }
  return value;
}
