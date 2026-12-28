import { isRecord } from '@intafaced/contracts/guards';
import postgres from 'postgres';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

export function openDatabase(url: string, max: number): Sql {
  return postgres(url, {
    infer: true,
    max,
    onnotice: () => undefined,
    connection: { search_path: 'trader_record', application_name: 'svc-trader-record' },
    types: { bigint: postgres.BigInt },
  });
}

/** Goes into a column as JSON writes it. */
export function jsonOf(db: Db, value: unknown): postgres.Parameter {
  const plain: postgres.JSONValue = JSON.parse(JSON.stringify(value));
  return db.json(plain);
}
/** For a column of text that is only ever read back as it was written. */
export const jsonText = (value: unknown): string => JSON.stringify(value);
/** What came out of such a column, when it is an object there. */
export function objectOf(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error('this column holds an object');
  return value;
}
