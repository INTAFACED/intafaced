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

/** One transaction. Two that wait for each other's rows are told so by Postgres; the loser simply runs again. */
export async function transact<T>(sql: Sql, work: (tx: Db) => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    try {
      // It may well give nothing, so what it gave stands in a box.
      const done: { gave: T }[] = [];
      await sql.begin(async (tx) => void done.push({ gave: await work(tx) }));
      return one(done, 'a finished transaction').gave;
    } catch (err) {
      const code = fieldOf(err, 'code');
      if (left === 0 || (code !== '40P01' && code !== '40001')) throw err;
    }
  }
}
