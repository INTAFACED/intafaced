import { overSafeLine } from '@intafaced/db';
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
      connect_timeout: 10,
      connection: { search_path: 'strategy_lab', application_name: 'svc-strategy-lab' },
      types: { bigint: postgres.BigInt },
    }),
  );
}

/** Any plain value as jsonb. Amounts must already be text: JSON has no exact numbers. */
export function jsonb(db: Db, value: unknown): postgres.Parameter {
  const plain: postgres.JSONValue = JSON.parse(JSON.stringify(value));
  return db.json(plain);
}

/** One writer per account at a time, for as long as the transaction lasts. Counts and "only once" rules are decided under it. */
export async function lockAccount(tx: Db, accountId: string): Promise<void> {
  await tx`SELECT 1 FROM accounts WHERE id = ${accountId} FOR UPDATE`;
}
