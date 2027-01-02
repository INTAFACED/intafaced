/**
 * A TEST chain that goes on from its last copy has lost what came after it, and the rooms have no reason to look: to them a final payment is over for good,
 * as it is on a real network. So it is said here which minutes those were, and each of them is named. It only reads: nothing is sent, paid or changed (#23600).
 */

/** Where each room writes down what it counts as final, and above which block the copy can't have it. `database`: one of the room's own. */
export const FINAL_IN_ROOMS = Object.freeze([
  {
    room: 'Get paid',
    table: 'get_paid.payments',
    sql: `SELECT id::text, seen_tx AS tx FROM get_paid.payments WHERE outcome = 'paid' AND seen_tx IS NOT NULL AND seen_block > $1`,
  },
  {
    room: 'Pay',
    table: 'personal_pay.payments',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.payments WHERE outcome = 'paid' AND seen_tx IS NOT NULL AND seen_block > $1`,
  },
  {
    room: 'Pay, by link',
    table: 'personal_pay.links',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.links WHERE outcome IN ('collected', 'returned') AND seen_tx IS NOT NULL AND seen_block > $1`,
  },
  {
    room: 'Pay, at a shop',
    table: 'personal_pay.spends',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.spends WHERE outcome IS NOT NULL AND outcome <> 'missed' AND seen_tx IS NOT NULL AND seen_block > $1`,
  },
  {
    room: 'Pay, refunds',
    table: 'personal_pay.spend_refunds',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.spend_refunds WHERE outcome = 'arrived' AND seen_tx IS NOT NULL AND seen_block > $1`,
  },
  {
    room: 'Payouts',
    table: 'payout_desk.landings',
    database: 'payout_desk_in_app',
    sql: `SELECT p.id::text, l.tx_hash AS tx FROM payout_desk.payouts p JOIN payout_desk.landings l ON l.payout_id = p.id WHERE p.final AND l.block_number > $1`,
  },
  {
    room: 'Savings',
    table: 'savings.runs',
    sql: `SELECT run AS id, tx FROM savings.runs WHERE block > $1 AND block <= (SELECT final_block FROM savings.counted)`,
  },
  {
    room: 'Promised dollars',
    table: 'money.promises',
    sql: `SELECT room || ' ' || key AS id, seen_tx AS tx FROM money.promises WHERE ended = 'final' AND seen_block > $1`,
  },
]);

export const gapLine = (kept, now = Date.now()) =>
  `  chain: payments between ${new Date(kept.savedAt).toISOString()} and ${new Date(now).toISOString()} may be missing on it`;

/** `read(sql, [block], database)` gives the rows, and null where that room has no tables here. `ask` calls the chain. Gives a line for each room with something to say. */
export async function missingOnChain({ block, read, ask, rooms = FINAL_IN_ROOMS }) {
  const lines = [];
  const onIt = new Map();
  const isOnIt = (tx) => {
    if (!onIt.has(tx))
      onIt.set(
        tx,
        Promise.resolve(ask('eth_getTransactionReceipt', [tx])).then((its) => its?.status === '0x1'),
      );
    return onIt.get(tx);
  };
  for (const { room, table, database, sql } of rooms)
    try {
      const gone = [];
      for (const { id, tx } of (await read({ sql, table, database }, [block])) ?? []) if (!(await isOnIt(tx))) gone.push(`${id} (${tx})`);
      if (gone.length) lines.push(`  chain: ${room} counts ${gone.length} as final that it doesn't hold any more: ${gone.join(', ')}`);
    } catch (err) {
      lines.push(`  chain: what ${room} counts as final could not be compared with it (${err.message})`);
    }
  return lines;
}
