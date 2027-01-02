import { hexOf } from '@intafaced/feature-kit';
import type { Address } from 'viem';
import type { App } from './app.js';
import type { Db } from './db.js';
import type { Head } from './network.js';

/**
 * One block of the network, what a wallet has in it, and which of its payments and links have left it by then. All of it is asked by the block's own hash.
 * What our rounds have seen of a payment isn't enough: one that couldn't be read stays as it was while the rounds go on, and where the network takes blocks
 * back, a payment that we have seen can be missing in the block that counts now.
 */
export interface At {
  readonly has: bigint;
  readonly block: bigint;
  /** Taken from `has` already. One that nobody has asked about is never in here, so it counts as one that can still go. */
  readonly gone: readonly string[];
}
interface Whose {
  readonly id: string;
  readonly wallet: Address;
}
/** Signed, and the last word on it isn't spoken, or only in a block above this one. */
const mayBeThere = (db: Db, block: bigint) =>
  db`is_signed AND (outcome IS NULL OR (outcome IN ('paid', 'collected', 'returned', 'kept') AND seen_block > ${block}))`;
/** With a shared card somebody else signed, and its owner's dollars pay. */
const itsPayer = (db: Db, { id, wallet }: Whose) =>
  db`COALESCE(card_owner, owner) = ${id} AND COALESCE(card_wallet, from_wallet) = ${wallet}`;
/** Under whom the token has its number: with a shared card its contract pays (`spendTermsOf`). */
const itsNumber = (db: Db) => db`CASE WHEN card_owner IS NULL THEN from_wallet ELSE guard END`;
/** What lies there by this block. `time`: what can only be taken later needs no look. */
export async function lies(
  { sql, network }: App,
  { id: me, wallet }: Whose,
  { block, hash, time }: Pick<Head, 'block' | 'hash' | 'time'>,
): Promise<At> {
  const has = await network.balance(wallet, hash);
  // Read after the block: whoever signs later can't be in it.
  const open = await sql<{ id: string; nonce: string; by: Address }[]>`
    SELECT id, nonce, from_wallet AS by FROM payments WHERE from_user = ${me} AND from_wallet = ${wallet} AND ${mayBeThere(sql, block)} AND valid_after < ${time}
    UNION ALL SELECT id, link_id AS nonce, from_wallet AS by FROM links WHERE owner = ${me} AND from_wallet = ${wallet} AND ${mayBeThere(sql, block)}
    UNION ALL SELECT id, spend_id AS nonce, ${itsNumber(sql)} AS by FROM spends WHERE ${itsPayer(sql, { id: me, wallet })} AND ${mayBeThere(sql, block)}`;
  const unused = await Promise.all(open.map(({ nonce, by }) => network.isUnused({ from: by, nonce: hexOf(nonce) }, hash)));
  return { has, block, gone: open.flatMap(({ id }, i) => (unused[i] ? [] : [id])) };
}
/** Signed away from this wallet, due, and not gone by that block. One that is being stopped counts until the network shows it: it can still be paid. */
export async function heldBy(
  db: Db,
  { id: me, wallet }: Whose,
  { before, block, gone }: Omit<At, 'has'> & { readonly before: bigint },
): Promise<bigint> {
  const open = db`${mayBeThere(db, block)} AND id <> ALL(${gone}::uuid[])`;
  const its = db`from_wallet = ${wallet} AND ${open}`;
  const [row] = await db<{ units: string }[]>`
    SELECT ((SELECT coalesce(sum(units), 0) FROM payments WHERE from_user = ${me} AND ${its} AND valid_after < ${before})
      + (SELECT coalesce(sum(units), 0) FROM links WHERE owner = ${me} AND ${its})
      + (SELECT coalesce(sum(units - coalesce(from_savings, 0)), 0) FROM spends WHERE ${itsPayer(db, { id: me, wallet })} AND ${open}))::text AS units`;
  return BigInt(row?.units ?? '0');
}
/** What somebody has signed away and our rounds haven't seen leave, for whoever can't look into a wallet. */
export async function goingFrom(db: Db, me: string, before: bigint | null): Promise<bigint> {
  const [row] = await db<{ units: string }[]>`
    SELECT ((SELECT coalesce(sum(units), 0) FROM payments WHERE from_user = ${me} AND is_signed AND outcome IS NULL AND seen IS NULL
        ${before === null ? db`` : db`AND valid_after < ${before}`})
      + (SELECT coalesce(sum(units), 0) FROM links WHERE owner = ${me} AND is_signed AND outcome IS NULL AND seen IS NULL)
      + (SELECT coalesce(sum(units - coalesce(from_savings, 0)), 0) FROM spends WHERE COALESCE(card_owner, owner) = ${me} AND is_signed AND outcome IS NULL AND seen IS NULL))::text AS units`;
  return BigInt(row?.units ?? '0');
}
