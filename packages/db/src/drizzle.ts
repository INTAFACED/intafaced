// The only entry that loads drizzle: about 100 files, and Node reads its 130 kB list of exports again for each of them.
import { timestamp } from 'drizzle-orm/pg-core';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import { databaseRetrySeconds } from './connection.js';
import { sslFor } from './line.js';

export const createdAt = () => timestamp('created_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const updatedAt = () => timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow();
export const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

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
    // The type of a value comes from JavaScript, as in version 3 of the driver. Left to the server, a `Date` in a `date` column can move by a day.
    infer: true,
    max: publishedPoolMax(options.max),
    ...sslFor(options.url, options.ssl ?? false),
    connection: {
      search_path: `${options.schema},public`,
      application_name: options.schema,
      statement_timeout: options.statementTimeoutMs ?? 15_000,
      idle_in_transaction_session_timeout: options.idleInTransactionTimeoutMs ?? 60_000,
    },
    connect_timeout: 10,
    backoff: databaseRetrySeconds,
    idle_timeout: options.idleTimeoutSeconds ?? 30,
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

function publishedPoolMax(value: number | undefined | null): number {
  if (value === undefined || value === null) {
    throw new Error('createDb max is unset — refuse to invent 10');
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    throw new Error('createDb max is not a legal pool — refuse to invent 10');
  }
  return value;
}
