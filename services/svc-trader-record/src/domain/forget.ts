import type { Deleted } from '@intafaced/trader-record-contract';
import type { App } from '../app.js';
import { stopPoint } from '../stop-point.js';
import type { Db } from '../store/db.js';

const SAYS: Record<Deleted['left'], string> = {
  nothing: 'Deleted. We keep nothing about this address.',
  same_address:
    'Deleted. There is another record of the same address, so what we have read about it stays until that one is deleted too. If that one follows the address, we go on reading it.',
  named_elsewhere:
    'Deleted, with everything we had read about this address. Somebody who had a transfer with it has a record of their own, and that one still names it.',
};

/**
 * Until the end of the transaction nobody else begins or deletes a record of this address, also not another server on the same database. Two
 * that delete the last two records at once would each still see the record of the other, and both would leave what was read.
 */
export const holdAddress = (tx: Db, address: string) => tx`SELECT pg_advisory_xact_lock(hashtext(${`trader_record.address:${address}`}))`;

/**
 * Takes a record away, and with the last one of an address everything we hold about it: all of it or nothing. Nobody may be reading for it any
 * more, see `Jobs.remove`. `unaskedDays`: only if nobody has asked for it in so many days. Null: it isn't there, or somebody has.
 *
 * A signed file stays genuine. The check goes by its bytes and our key, and never by what is stored here.
 */
export async function forget(
  { sql }: Pick<App, 'sql'>,
  { id, address, unaskedDays }: { id: string; address: string; unaskedDays: number | null },
): Promise<Deleted | null> {
  const left = await sql.begin(async (tx): Promise<Deleted['left'] | null> => {
    await holdAddress(tx, address);
    const [gone] = await tx`DELETE FROM records WHERE id = ${id}
      AND (${unaskedDays}::int IS NULL OR last_asked_at < now() - make_interval(days => ${unaskedDays}::int)) RETURNING content_id`;
    if (gone === undefined) return null;
    // Whoever waited for the same reading shares its rows and files.
    const [shared] = await tx`SELECT 1 FROM records WHERE content_id = ${gone.content_id} LIMIT 1`;
    if (gone.content_id !== null && shared === undefined) {
      await tx`DELETE FROM record_events WHERE content_id = ${gone.content_id}`;
      await tx`DELETE FROM record_files WHERE content_id = ${gone.content_id}`;
      await tx`DELETE FROM contents WHERE id = ${gone.content_id}`;
    }
    stopPoint('delete.begun');
    const [other] = await tx`SELECT 1 FROM records WHERE address = ${address} LIMIT 1`;
    if (other !== undefined) return 'same_address';
    for (const table of ['fills', 'funding', 'ledger_updates', 'read_progress', 'bridge_proofs', 'readings', 'reading_answers'])
      await tx`DELETE FROM ${tx(table)} WHERE address = ${address}`;
    await tx`DELETE FROM counterparts WHERE looked_up_for = ${address}`;
    // Every row about an address hangs on this one, so nothing can be left, and nothing can come after it.
    await tx`DELETE FROM accounts WHERE address = ${address}`;
    stopPoint('delete.done');
    const has = `%${address}%`;
    const [named] = await tx`SELECT 1 WHERE EXISTS (SELECT 1 FROM ledger_updates WHERE lower(delta::text) LIKE ${has})
      OR EXISTS (SELECT 1 FROM counterparts WHERE address = ${address} OR lower(delta::text) LIKE ${has})
      OR EXISTS (SELECT 1 FROM fills WHERE app = ${address})`;
    return named === undefined ? 'nothing' : 'named_elsewhere';
  });
  return left === null ? null : { left, says: SAYS[left] };
}
