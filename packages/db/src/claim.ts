import type { PendingQuery, Row, TransactionSql } from 'postgres';
import { isPool, type Queryable } from './connection.js';

export const ROW_LOCK = /\bFOR\s+(?:NO\s+KEY\s+UPDATE|UPDATE|SHARE|KEY\s+SHARE)\b/iu;

export interface ClaimRowInput<TRow extends Row, Out> {
  readonly lock: (tx: TransactionSql) => PendingQuery<TRow[]>;
  readonly decide: (rows: readonly TRow[], tx: TransactionSql) => Promise<Out>;
  readonly lockTimeoutMs?: number;
}

export class UnlockedClaimError extends Error {
  readonly code = 'db.claim_unlocked';
  constructor(text: string) {
    super(`claimRow: the lock query takes no row lock (FOR UPDATE): ${text.replace(/\s+/gu, ' ').trim().slice(0, 160)}`);
  }
}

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

export async function claimRow<TRow extends Row, Out>(db: Queryable, input: ClaimRowInput<TRow, Out>): Promise<Out> {
  // A reserved connection comes with the transaction that its owner began on it by hand.
  if (!isPool(db)) return lockAndDecide(db as TransactionSql, input);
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
