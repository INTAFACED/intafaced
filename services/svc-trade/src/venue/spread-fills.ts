import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type AmountString } from '@intafaced/ledger-client/money';
import { venueClientOrderId, type UserVenueAccount } from '@intafaced/venue-contracts';
import { pieceFillKey } from './spread.js';

/** The order over time that a fill is a piece of: each piece goes out as an order of its own, and the person placed only one. */
export interface PieceOf {
  readonly id: string;
  /** What the whole order wants. */
  readonly total: AmountString;
  /** Nothing is sent after this piece. */
  readonly last: boolean;
}
export interface SpreadRow {
  readonly id: string;
  readonly client_key: string;
  readonly total_qty: string;
  readonly spread_stop: string | null;
  readonly pieces: number;
  readonly next_slice: number;
}

/** Every piece that went out so far, or is going out now, under the name the venue gives its fills. */
export function piecesOf(rows: readonly SpreadRow[], { venueId, owner }: Pick<UserVenueAccount, 'venueId' | 'owner'>) {
  const pieces = new Map<string, PieceOf>();
  for (const row of rows) {
    const total = formatAmount(parseAmount(row.total_qty));
    const order = {
      venueId,
      owner: owner.toLowerCase(),
      clientKey: row.client_key,
      ...(row.spread_stop === null ? {} : { stop: parseAmount(row.spread_stop) }),
    };
    for (let i = 0; i < Math.min(row.next_slice + 1, row.pieces); i += 1)
      pieces.set(venueClientOrderId(venueId, pieceFillKey(order, i)), { id: row.id, total, last: i === row.pieces - 1 });
  }
  return pieces;
}

/** `since`: the oldest fill that is asked about. An order that ended before it has none among them. */
export async function spreadPieces(sql: Sql, account: UserVenueAccount, since: Date): Promise<ReadonlyMap<string, PieceOf>> {
  if (account.subAccount !== null) return new Map();
  const rows = await sql<SpreadRow[]>`
    SELECT id, client_key, total_qty::text, spread_stop::text, jsonb_array_length(plan) AS pieces, next_slice
      FROM trade.user_venue_algo_orders
     WHERE venue_id = ${account.venueId} AND owner = ${account.owner.toLowerCase()}
       AND updated_at >= ${new Date(since.getTime() - 60 * 60_000)}`;
  return piecesOf(rows, account);
}
