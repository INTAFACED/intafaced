import type { Db } from './db.js';
import type { Block } from './network.js';
import { hexOf } from '@intafaced/feature-kit';

/** What has been proven about the network, by whichever copy of this service. */
export interface Proven {
  readonly final: Block;
  /** The latest time that any of us has seen on it, in seconds. */
  readonly newestTime: bigint;
}
interface Row {
  readonly final_number: bigint;
  readonly final_hash: string;
  readonly final_time: bigint;
  readonly newest_time: bigint;
}
export async function proven(db: Db): Promise<Proven | null> {
  const [row] = await db<Row[]>`SELECT * FROM network`;
  return row === undefined
    ? null
    : { final: { number: row.final_number, hash: hexOf(row.final_hash), time: row.final_time }, newestTime: row.newest_time };
}
/** It never runs backwards, whoever has seen it. A node that is behind shows an old block, and what has begun since then can go all the same. */
export async function sawTime(db: Db, known: Proven, time: bigint): Promise<void> {
  if (time > known.newestTime) await db`UPDATE network SET newest_time = GREATEST(newest_time, ${time})`;
}
/** False: another copy was faster, so what was proven was proven against a block that isn't the last one any more. */
export async function proveOn(db: Db, before: Proven | null, { final, newest }: { final: Block; newest: Block }): Promise<boolean> {
  const values = [final.number, final.hash, final.time, newest.time] as const;
  const done =
    before === null
      ? await db`
          INSERT INTO network (final_number, final_hash, final_time, newest_time) VALUES (${values[0]}, ${values[1]}, ${values[2]}, ${values[3]})
          ON CONFLICT DO NOTHING RETURNING one`
      : await db`
          UPDATE network SET final_number = ${values[0]}, final_hash = ${values[1]}, final_time = ${values[2]}, newest_time = GREATEST(newest_time, ${values[3]})
          WHERE final_hash = ${before.final.hash} RETURNING one`;
  return done.length === 1;
}
