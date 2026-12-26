import type { Hex } from 'viem';
import { notUpToDate } from '../errors.js';
import type { Db } from '../store/db.js';
import type { Block } from './chain.js';
import { CHAIN } from './network.js';

/** Seconds. By the blocks' own time, as everything about money. */
export const DAY = 86_400n;

/** How far our copy of the chain goes. */
export interface Cursor {
  readonly head: Block;
  /** The newest block we know that is old enough to say "paid". */
  readonly counted: bigint;
  /** The newest block that nothing can replace any more. */
  readonly final: Block;
  /**
   * Everything up to `head` is read. Not so between two steps of a long round after the chain has changed, or after a pause: then a payment
   * can stand in a block that we have not come to yet, and nothing may be decided.
   */
  readonly whole: boolean;
}
interface CursorRow {
  contract: string;
  head_number: bigint;
  head_hash: Hex;
  head_time: bigint;
  counted_number: bigint;
  final_number: bigint;
  final_hash: Hex;
  final_time: bigint;
  whole: boolean;
  stopped: string | null;
}

export async function readCursor(db: Db, lock = false): Promise<(Cursor & { contract: string; stopped: string | null }) | null> {
  const [row] = await db<CursorRow[]>`SELECT * FROM scan_cursor WHERE chain_id = ${CHAIN.id} ${lock ? db`FOR UPDATE` : db``}`;
  if (!row) return null;
  return {
    contract: row.contract,
    stopped: row.stopped,
    head: { number: row.head_number, hash: row.head_hash, time: row.head_time },
    counted: row.counted_number,
    final: { number: row.final_number, hash: row.final_hash, time: row.final_time },
    whole: row.whole,
  };
}

/** Seconds. Base makes several blocks in one, so a newest block that is older by a real clock is no picture of now. */
const OLD = 120n;
export const isOld = (head: Block): boolean => BigInt(Math.floor(Date.now() / 1000)) - head.time > OLD;

const STOPPED = 'This service stands still until a person has looked at it. Nothing is sent, and nothing new can be made or approved.';
/** Nothing new while we stand still. */
export async function notStopped(db: Db): Promise<void> {
  if ((await readCursor(db))?.stopped != null) throw notUpToDate(STOPPED);
}
/**
 * The newest block of our own line. An approval ends by its time and not by that of whichever node answers. Refused when it is old, and while
 * our picture is not whole.
 */
export async function ownHead(db: Db): Promise<Block> {
  const cursor = await readCursor(db);
  if (cursor !== null && cursor.stopped !== null) throw notUpToDate(STOPPED);
  if (cursor === null || isOld(cursor.head))
    throw notUpToDate('We have not heard of a new block for a while, so nothing can be approved now. Try again in a few minutes.');
  if (!cursor.whole) throw notUpToDate('We are reading the newest blocks right now. Try again in a moment.');
  return cursor.head;
}

export async function writeCursor(tx: Db, contract: string, { head, counted, final, whole }: Cursor): Promise<void> {
  await tx`
    INSERT INTO scan_cursor (chain_id, contract, head_number, head_hash, head_time, counted_number, final_number, final_hash, final_time, whole)
    VALUES (${CHAIN.id}, ${contract}, ${head.number}, ${head.hash}, ${head.time}, ${counted}, ${final.number}, ${final.hash}, ${final.time}, ${whole})
    ON CONFLICT (chain_id) DO UPDATE SET head_number = excluded.head_number, head_hash = excluded.head_hash, head_time = excluded.head_time,
      counted_number = excluded.counted_number, final_number = excluded.final_number, final_hash = excluded.final_hash,
      final_time = excluded.final_time, whole = excluded.whole`;
  for (const block of [head, final])
    await tx`
      INSERT INTO scan_checkpoints (chain_id, block_number, block_hash, block_time) VALUES (${CHAIN.id}, ${block.number}, ${block.hash}, ${block.time})
      ON CONFLICT (chain_id, block_number) DO UPDATE SET block_hash = excluded.block_hash, block_time = excluded.block_time`;
  await tx`DELETE FROM scan_checkpoints WHERE chain_id = ${CHAIN.id} AND (block_number < ${final.number} OR block_number > ${head.number})`;
}
