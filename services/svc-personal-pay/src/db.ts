import postgres from 'postgres';
import { fieldOf } from '@intafaced/feature-kit';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

export const openDatabase = (url: string, max: number): Sql =>
  postgres(url, {
    max,
    onnotice: () => undefined,
    connection: { search_path: 'personal_pay', application_name: 'svc-personal-pay', statement_timeout: 20_000 },
    types: { bigint: postgres.BigInt },
  });

/** One transaction. Two that wait for each other's rows are told so by Postgres; the loser runs again. */
export async function transact<T>(sql: Sql, work: (tx: Db) => Promise<T>): Promise<T> {
  for (let left = 3; ; left--) {
    const done: { its: T }[] = [];
    try {
      await sql.begin(async (tx) => void done.push({ its: await work(tx) }));
      const [first] = done;
      if (!first) throw new Error('a transaction ended without an answer');
      return first.its;
    } catch (err) {
      const code = fieldOf(err, 'code');
      if (left === 0 || (code !== '40P01' && code !== '40001')) throw err;
    }
  }
}
