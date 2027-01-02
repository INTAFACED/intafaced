import postgres from 'postgres';
import { fieldOf } from '@intafaced/feature-kit';
import type { Plan } from '@intafaced/savings-pool';
import type { Address, Hex } from 'viem';

export type Sql = postgres.Sql<{ bigint: bigint }>;
/** The pool or a transaction on it. */
export type Db = postgres.ISql<{ bigint: bigint }>;

export const openDatabase = (url: string, max: number): Sql =>
  postgres(url, {
    max,
    onnotice: () => undefined,
    connection: { search_path: 'savings', application_name: 'svc-savings', statement_timeout: 20_000 },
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
/** One person, one decision at a time, whichever device or service of ours it comes from. */
export const onePersonAtATime = (tx: Db, id: string) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`savings:${id}`}, 0))`;

export interface PersonRow {
  readonly user_id: string;
  readonly wallet: Address;
  readonly pool: Address;
  readonly over_since: Date | null;
  readonly held_at: Date | null;
  readonly day: 'calm' | 'dry';
  readonly to_do: 'month' | 'loss' | null;
  readonly made: boolean;
}
export interface PlanRow {
  readonly id: string;
  readonly user_id: string;
  readonly wallet: Address;
  readonly pool: Address;
  readonly runner: Address;
  /** The contract of ours that it was signed for. Null: our first one. */
  readonly savings: Address | null;
  readonly keep: string;
  readonly most: string;
  readonly number: bigint;
  readonly ends_at: bigint;
  readonly permits: boolean;
  readonly permit_until: bigint;
  readonly dollars_nonce: string;
  readonly shares_nonce: string;
  readonly signature: Hex | null;
  readonly signed_at: Date | null;
  readonly for_dollars: Hex | null;
  readonly for_shares: Hex | null;
  readonly allow_sent_at: Date | null;
  readonly off_at: Date | null;
  readonly stop_signature: Hex | null;
  readonly stop_sent_at: Date | null;
}
export interface MoveRow {
  readonly id: string;
  readonly user_id: string;
  readonly plan_id: string;
  /** The contract of its plan, as in `PlanRow`. */
  readonly savings: Address | null;
  readonly wallet: Address;
  readonly way: 'in' | 'out';
  readonly everything: boolean;
  readonly because: 'level' | 'payment' | 'off';
  readonly units: string;
  /** What has to come out at least. */
  readonly least: string;
  readonly run: Hex;
  readonly before: bigint;
  readonly created_at: Date;
  readonly promised_at: Date | null;
  readonly sent_at: Date | null;
  readonly sent_tx: Hex | null;
  /** The highest number that it went out with in our own name. */
  readonly sent_nonce: bigint | null;
  readonly problem: string | null;
  readonly over: 'pool_short' | 'ran_out' | 'wallet_off' | 'frozen' | null;
  /** The network has had it, and could still take it. It isn't sent again. */
  readonly gave_up: 'pool_short' | 'ran_out' | 'frozen' | null;
  /** Given up, and the network is past `sent_nonce` without it: it can't happen any more. */
  readonly dead_at: Date | null;
  readonly fee_wei: string | null;
  /** From `runs`: what became of it. Null: nothing yet. */
  readonly run_units: string | null;
  readonly run_tx: Hex | null;
  /** What it was sent for: one that was given up can still land, under the number of the next. Null: nothing landed, or nobody knows. */
  readonly run_because: MoveRow['because'] | null;
  readonly run_block: bigint | null;
}
export interface CountedRow {
  readonly final_block: bigint;
  readonly final_hash: Hex;
  readonly final_time: bigint;
  readonly head_block: bigint;
  readonly head_hash: Hex;
  readonly head_time: bigint;
}

export const planOf = (row: PlanRow): Plan => ({
  person: row.wallet,
  runner: row.runner,
  pool: row.pool,
  keep: BigInt(row.keep),
  most: BigInt(row.most),
  number: row.number,
  endsAt: row.ends_at,
});
/** With what became of each. */
export const movesWhere = (db: Db, where: postgres.PendingQuery<postgres.Row[]>) => db<MoveRow[]>`
  SELECT m.*, (SELECT savings FROM plans WHERE id = m.plan_id) AS savings, r.units AS run_units, r.tx AS run_tx, r.block AS run_block, (
    SELECT o.because FROM moves o WHERE o.user_id = m.user_id AND o.sent_tx = r.tx ORDER BY o.created_at LIMIT 1) AS run_because
  FROM moves m LEFT JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way ${where}`;
/** Whether nothing goes in by the plan `p` any more: it is switched off, or they signed another one since. What it was decided by doesn't hold now. */
export const isOutdated = (db: Db) => db`(p.off_at IS NOT NULL OR EXISTS (
  SELECT 1 FROM plans later WHERE later.user_id = p.user_id AND later.signature IS NOT NULL AND later.number > p.number))`;
/** The plan that counts: of all that they signed, the one with the highest number. */
export async function planNow(db: Db, userId: string): Promise<PlanRow | undefined> {
  const [row] = await db<PlanRow[]>`SELECT * FROM plans WHERE user_id = ${userId} AND signature IS NOT NULL ORDER BY number DESC LIMIT 1`;
  return row;
}
