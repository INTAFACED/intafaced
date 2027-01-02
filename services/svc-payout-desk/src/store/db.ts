import postgres from 'postgres';
import { fieldOf } from '@intafaced/feature-kit';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

export function openDatabase(url: string, max: number): Sql {
  return postgres(url, {
    infer: true,
    max,
    onnotice: () => undefined,
    // Nothing here needs long. One statement that does must not hold the locks that everybody waits for.
    connection: { search_path: 'payout_desk', application_name: 'svc-payout-desk', statement_timeout: 30_000 },
    types: { bigint: postgres.BigInt },
  });
}

export function one<T>(rows: readonly T[], what: string): T {
  const row = rows[0];
  if (row === undefined) throw new Error(`expected a row: ${what}`);
  return row;
}

export const iso = (unixSeconds: bigint): string => new Date(Number(unixSeconds) * 1000).toISOString();

/** What the work gives back, as it is: the driver would first wait for whatever is in it. */
async function inOne<T>(sql: Sql, options: string, work: (tx: Db) => Promise<T>): Promise<T> {
  const done: { its: T }[] = [];
  await sql.begin(options, async (tx) => void done.push({ its: await work(tx) }));
  return one(done, 'what a transaction worked out').its;
}

/** Goes into a column as JSON writes it. */
export function jsonOf(db: Db, value: unknown): postgres.Parameter {
  const plain: postgres.JSONValue = JSON.parse(JSON.stringify(value));
  return db.json(plain);
}

/** One transaction. Two that wait for each other's rows are told so by Postgres; the loser simply runs again. */
export async function transact<T>(sql: Sql, work: (tx: Db) => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    try {
      return await inOne(sql, 'read write', work);
    } catch (err) {
      const code = fieldOf(err, 'code');
      if (left === 0 || (code !== '40P01' && code !== '40001')) throw err;
    }
  }
}

/** Reads that belong together, all from the same moment. Nothing that waits for the network belongs in here: it holds a connection. */
export async function atOneMoment<T>(sql: Sql, read: (tx: Db) => Promise<T>): Promise<T> {
  return inOne(sql, 'isolation level repeatable read read only', read);
}
