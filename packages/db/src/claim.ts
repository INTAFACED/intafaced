/**
 * The one way money code reads a row it decides from and then writes: lock, decide, record, in one transaction.
 *
 * A read without the row lock is a snapshot. Anything else that moves the row between that read and the write (a
 * funding charge, a fill, a cancel, a second tick) makes the write miss or act twice: a replay under the same ledger
 * key plans a different body and is refused for good, or a second path posts the same money under its own key.
 *
 * `claimRow` takes the row lock first, so every other writer of the row queues behind it and, under READ COMMITTED,
 * re-reads the row once the lock frees, seeing what this one wrote. Inside `decide`:
 *   - re-check every guard the caller's earlier, unlocked list applied (status, live claims of other paths): a list is
 *     a snapshot and only the locked row is the truth;
 *   - record what was decided (a state move, the amounts the ledger posts will carry) through `tx`.
 * Posts whose bodies come from the row are built from what was recorded, never from a fresh read: a replay after a
 * crash then posts the same bodies under the same keys. Posting inside `decide` holds the lock across the post (as a
 * position close does); a post after it runs from the committed record, and its finish is another `claimRow`.
 *
 * The lock query must lock (`FOR UPDATE`, `FOR NO KEY UPDATE`, `FOR SHARE`, `FOR KEY SHARE`): one that does not is
 * refused before it runs. `garden/no-unlocked-read-modify-write` counts the hand copies this replaces.
 */
import type { PendingQuery, Row, TransactionSql } from 'postgres';
import { type Queryable } from './connection.js';

export const ROW_LOCK = /\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|SHARE|KEY\s+SHARE)\b/iu;

export interface ClaimRowInput<TRow extends Row, Out> {
  /** Reads the row (or rows) to decide from, with a row lock. */
  readonly lock: (tx: TransactionSql) => PendingQuery<TRow[]>;
  /** Decides from the locked rows and writes what it decided through `tx`. Throwing rolls everything back. */
  readonly decide: (rows: readonly TRow[], tx: TransactionSql) => Promise<Out>;
  /** Postgres `lock_timeout` for the transaction `claimRow` opens, so a wedged holder cannot pin a connection. */
  readonly lockTimeoutMs?: number;
}

export class UnlockedClaimError extends Error {
  readonly code = 'db.claim_unlocked';
  constructor(text: string) {
    super(`claimRow: the lock query takes no row lock (FOR UPDATE): ${text.replace(/\s+/gu, ' ').trim().slice(0, 160)}`);
  }
}

/** The SQL text of a tagged query, its holes as `?`; undefined for anything else. postgres.js sends a query only once it
 *  is awaited, so one refused here never runs. */
function textOf(query: object): string | undefined {
  const strings: unknown = Reflect.get(query, 'strings');
  return Array.isArray(strings) && strings.every((s) => typeof s === 'string') ? strings.join('?') : undefined;
}

async function lockAndDecide<TRow extends Row, Out>(tx: TransactionSql, input: ClaimRowInput<TRow, Out>): Promise<Out> {
  const query = input.lock(tx);
  const text = textOf(query) ?? '';
  if (!ROW_LOCK.test(text)) throw new UnlockedClaimError(text);
  const rows = await query;
  return input.decide(rows, tx);
}

/**
 * Lock the row, decide, and record what was decided, in one READ COMMITTED transaction (the lock orders the writers;
 * `transaction()`'s note on isolation says why that is the right level here). Given a transaction, it runs inside it.
 */
export async function claimRow<TRow extends Row, Out>(db: Queryable, input: ClaimRowInput<TRow, Out>): Promise<Out> {
  if (!('begin' in db)) return lockAndDecide(db, input);
  const timeout = input.lockTimeoutMs;
  if (timeout !== undefined && !(Number.isInteger(timeout) && timeout > 0)) throw new RangeError(`claimRow: lockTimeoutMs ${timeout}`);
  let out: { readonly value: Out } | undefined;
  await db.begin('isolation level read committed', async (tx) => {
    if (timeout !== undefined) await tx.unsafe(`SET LOCAL lock_timeout = ${timeout}`);
    out = { value: await lockAndDecide(tx, input) };
  });
  if (!out) throw new Error('claimRow: the transaction returned without deciding');
  return out.value;
}
