import type { ReservedSql, Sql, TransactionSql } from 'postgres';

export type Queryable = Sql | TransactionSql | ReservedSql;

/** A transaction has a `begin` too, which makes a savepoint. Only a pool has no `savepoint`. A reserved connection has neither. */
export const isPool = (db: Queryable): db is Sql => 'begin' in db && !('savepoint' in db);

export function requireConnection(db: Queryable): Sql {
  if (isPool(db)) return db;
  throw new Error('requireConnection: a transaction cannot begin another; use savepoint');
}

/**
 * How long a pool waits, in seconds, before it knocks again on a database that is away. The library's own rule counts the
 * failed tries of all its connections together: ten of them reach its longest wait, 10 to 20 seconds, within the first second,
 * and everybody waits that long after the database is back.
 */
export const databaseRetrySeconds = (): number => 0.25 + Math.random() * 0.5;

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
