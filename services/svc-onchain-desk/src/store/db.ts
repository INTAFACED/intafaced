import { overSafeLine } from '@intafaced/db';
import { fieldOf } from '@intafaced/feature-kit';
import postgres from 'postgres';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

export function openDatabase(url: string, max: number): Sql {
  return overSafeLine(
    postgres(url, {
      infer: true,
      max,
      onnotice: () => undefined,
      connection: { search_path: 'onchain_desk', application_name: 'svc-onchain-desk' },
      types: { bigint: postgres.BigInt },
    }),
  );
}

export function one<T>(rows: readonly T[], what: string): T {
  const row = rows[0];
  if (row === undefined) throw new Error(`expected a row: ${what}`);
  return row;
}

/** What the work gives back. It may well give nothing, so what it gave stands in a box. */
async function inOne<T>(sql: Sql, options: string, work: (tx: Db) => Promise<T>): Promise<T> {
  const done: { gave: T }[] = [];
  await sql.begin(options, async (tx) => void done.push({ gave: await work(tx) }));
  return one(done, 'a finished transaction').gave;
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
