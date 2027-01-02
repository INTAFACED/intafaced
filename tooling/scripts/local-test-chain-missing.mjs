import fs from 'node:fs';
import path from 'node:path';

/**
 * A TEST chain that goes on from its last copy has lost what came after it, and the rooms have no reason to look: to them a final payment is over for good,
 * as it is on a real network. So it is said here which minutes those were, each of them is named, and then it is open again: the room's own look at the
 * chain says what became of it. Only here and never in a service, because a real network takes nothing back once it is final (#23600).
 *
 * NOTHING GOES OUT AGAIN BY ITSELF. What somebody had signed for it is dropped, or marked as given up, in the same step in which it is opened again.
 */

const UNSEEN = 'outcome = NULL, seen = NULL, seen_tx = NULL, seen_block = NULL, seen_block_hash = NULL, sent_at = NULL, problem = NULL';
/** As before anybody had said yes to it: it goes only with a new one. Not `held_at`, by which Pay tells people that their account was frozen. */
const UNSIGNED = `${UNSEEN}, signature = NULL, asked_signature = NULL, signed_at = NULL, sent_tx = NULL, before_tx = NULL`;

/**
 * Where each room writes down what it counts as final, and above which block the copy can't have it. `database`: one of the room's own. `practice`: the
 * newest database of that name, where the beta keeps what the room did in practice, and the usual one where there is none.
 * `reopen` takes the ids. The payout desk has none: it stands still until a person has looked, and says so itself (its README.md).
 */
export const FINAL_IN_ROOMS = Object.freeze([
  {
    room: 'Get paid',
    table: 'get_paid.payments',
    practice: 'practice_get_paid_',
    sql: `SELECT id::text, seen_tx AS tx FROM get_paid.payments WHERE outcome = 'paid' AND seen_tx IS NOT NULL AND seen_block > $1`,
    reopen: `UPDATE get_paid.payments SET ${UNSEEN}, seen_units = NULL, seen_at = NULL, was_sent = true, undone_at = now(),
      dead_at = COALESCE(dead_at, now()) WHERE id = ANY ($1::uuid[]) AND outcome = 'paid'`,
  },
  {
    room: 'Pay',
    table: 'personal_pay.payments',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.payments WHERE outcome = 'paid' AND seen_tx IS NOT NULL AND seen_block > $1`,
    reopen: `UPDATE personal_pay.payments SET ${UNSIGNED}, hurried_at = NULL,
      kept_no = CASE WHEN promised_at IS NOT NULL THEN COALESCE(kept_no, take_no, 0) END WHERE id = ANY ($1::uuid[]) AND outcome = 'paid'`,
  },
  {
    room: 'Pay, by link',
    table: 'personal_pay.links',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.links WHERE outcome IN ('collected', 'returned') AND seen_tx IS NOT NULL AND seen_block > $1`,
    reopen: `UPDATE personal_pay.links SET ${UNSIGNED}, seen_to = NULL, collect_to = NULL, collect_signature = NULL, collect_at = NULL,
      collected_at = NULL, back_signature = NULL, cancel_signature = NULL WHERE id = ANY ($1::uuid[]) AND outcome IN ('collected', 'returned')`,
  },
  {
    room: 'Pay, at a shop',
    table: 'personal_pay.spends',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.spends WHERE outcome IS NOT NULL AND outcome <> 'missed' AND seen_tx IS NOT NULL AND seen_block > $1`,
    reopen: `UPDATE personal_pay.spends SET ${UNSIGNED}, held_at = now(), left_tx = NULL, said = NULL, said_signature = NULL
      WHERE id = ANY ($1::uuid[]) AND outcome IS NOT NULL AND outcome <> 'missed'`,
  },
  {
    room: 'Pay, refunds',
    table: 'personal_pay.spend_refunds',
    sql: `SELECT id::text, seen_tx AS tx FROM personal_pay.spend_refunds WHERE outcome = 'arrived' AND seen_tx IS NOT NULL AND seen_block > $1`,
    reopen: `UPDATE personal_pay.spend_refunds SET ${UNSEEN.replace('outcome = NULL', "outcome = 'missed'")}, signature = NULL, sent_tx = NULL, before_tx = NULL,
      due_back = false WHERE id = ANY ($1::uuid[]) AND outcome = 'arrived'`,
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
    reopen: `UPDATE savings.moves SET gave_up = 'ran_out' WHERE run = ANY ($1::text[]) AND over IS NULL AND gave_up IS NULL`,
  },
  {
    room: 'Promised dollars',
    table: 'money.promises',
    // Only the promise is open again. What was signed keeps its `went`: to this service it has gone, so it never waits for it again, and it goes on counting
    // against that person's day, which is the careful side. A refund is given up (`over_at`, which its table allows only without `went`), or nobody could ever
    // make it anew. Get paid lets a new one begin only when the time of the lost one is over.
    sql: `SELECT room || ' ' || key AS id, seen_tx AS tx FROM money.promises WHERE ended = 'final' AND seen_block > $1`,
    reopen: `WITH its AS (
      UPDATE money.promises SET ended = NULL, seen = NULL, seen_tx = NULL, seen_log = NULL, seen_units = NULL, seen_block = NULL, seen_block_hash = NULL,
        seen_at = NULL WHERE room || ' ' || key = ANY ($1::text[]) AND ended = 'final' RETURNING wallet, nonce)
      UPDATE money.refunds r SET over_at = COALESCE(over_at, now()), went = NULL, went_at = NULL FROM its WHERE r.wallet = its.wallet AND r.nonce = its.nonce`,
  },
  {
    room: 'Dollars that came back',
    table: 'money.came_back',
    // No block is written down with it, so all of them are asked about.
    sql: `SELECT DISTINCT tx AS id, tx FROM money.came_back WHERE sure AND $1::bigint IS NOT NULL`,
    reopen: `DELETE FROM money.came_back WHERE tx = ANY ($1::text[])`,
  },
]);

/**
 * How far each room has read, put back to the block that was kept: it lies on both sides of the gap. Without that they refuse the chain, as they have to
 * (#23244), or leave out what stands in the blocks between.
 */
const HOW_FAR = Object.freeze([
  {
    room: 'Promised dollars',
    table: 'money.network',
    sql: `WITH cards AS (UPDATE money.cards SET looked = $1 WHERE looked > $1),
      sends AS (UPDATE money.sends SET after_block = $1 WHERE went IS NULL AND after_block > $1)
      UPDATE money.network SET final_number = $1, final_hash = $2, final_time = $3 WHERE final_number > $1 RETURNING 1`,
    with: ({ number, hash, time }) => [number, hash, time],
  },
  {
    room: 'Savings',
    table: 'savings.counted',
    sql: `UPDATE savings.counted SET final_block = $1, final_hash = $2, final_time = $3, head_block = $1, head_hash = $2, head_time = $3
      WHERE final_block > $1 RETURNING 1`,
    with: ({ number, hash, time }) => [number, hash, time],
  },
  {
    room: 'Pay, refunds',
    table: 'personal_pay.refunds_read',
    sql: `UPDATE personal_pay.refunds_read SET block = $1 WHERE block > $1 RETURNING 1`,
    with: ({ number }) => [number],
  },
]);

export const gapLine = (kept, now = Date.now()) =>
  `  chain: payments between ${new Date(kept.savedAt).toISOString()} and ${new Date(now).toISOString()} may be missing on it`;

/**
 * `read(where, [block])` gives the rows, and null where that room has no tables here. `ask` calls the chain. `reopen(where, [ids])`, where it is given, opens
 * them again. Gives a line for each room with something to say, and whether one of them could not be looked at or put right.
 */
export async function missingOnChain({ block, read, ask, reopen = null, rooms = FINAL_IN_ROOMS }) {
  const lines = [];
  let failed = false;
  const onIt = new Map();
  const isOnIt = (tx) => {
    if (!onIt.has(tx))
      onIt.set(
        tx,
        Promise.resolve(ask('eth_getTransactionReceipt', [tx])).then((its) => its?.status === '0x1'),
      );
    return onIt.get(tx);
  };
  for (const { room, sql, reopen: again, ...where } of rooms)
    try {
      const gone = [];
      for (const one of (await read({ sql, ...where }, [block])) ?? []) if (!(await isOnIt(one.tx))) gone.push(one);
      if (gone.length === 0) continue;
      const names = gone.map(({ id, tx }) => `${id} (${tx})`).join(', ');
      const line = `  chain: ${room} counts ${gone.length} as final that it doesn't hold any more: ${names}`;
      lines.push(line);
      if (reopen === null) continue;
      if (again === undefined) {
        lines[lines.length - 1] = `${line}; they stay until a person has looked`;
        continue;
      }
      await reopen({ sql: again, ...where }, [gone.map(({ id }) => id)]);
      lines[lines.length - 1] = `${line}; they count as paid no longer, and nothing was sent again`;
    } catch (err) {
      failed = true;
      lines.push(
        `  chain: what ${room} counts as final could not be compared with it${reopen === null ? '' : ' or put right'} (${err.message})`,
      );
    }
  return { lines, failed };
}

/** Puts back how far the rooms have read. Gives how many of them were ahead, and a line for each where that failed. */
export async function readFromKept({ block, ask, write }) {
  const at = await ask('eth_getBlockByNumber', [`0x${block.toString(16)}`, false]);
  if (!at?.hash) throw new Error(`block ${block}, which was kept, is not on the chain`);
  const kept = { number: block, hash: at.hash, time: Number(at.timestamp) };
  const lines = [];
  let ahead = 0;
  for (const { room, sql, with: values, ...where } of HOW_FAR)
    try {
      ahead += (await write({ sql, ...where }, values(kept)))?.length ?? 0;
    } catch (err) {
      lines.push(`  chain: how far ${room} has read could not be put back (${err.message})`);
    }
  return { ahead, lines };
}

/** What was lost last, until it is put right, and after that the word by which whoever keeps the rooms knows that they have to begin anew. */
export const chainGapPath = (state) => path.join(state, 'test-chain-gap.json');
export function readGap(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
const writeGap = (file, gap) => {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(gap), { mode: 0o600 });
  fs.renameSync(`${file}.tmp`, file);
};
/** Written before anything else is done about it, so that a start that dies in between leaves it to the next one. Two that follow each other are one. */
export function openGap(file, { block, savedAt }, until = Date.now()) {
  const was = readGap(file);
  const open = was?.open ? was : null;
  const gap = {
    ...(was?.anew && { anew: was.anew }),
    open: true,
    block: Math.min(block, open?.block ?? block),
    savedAt: Math.min(savedAt, open?.savedAt ?? savedAt),
    until,
  };
  writeGap(file, gap);
  return gap;
}
/**
 * `anew`: the rooms remember blocks that are gone, and have to begin anew. A stop that was asked for loses seconds, and no room needs to notice. `failed`:
 * something of it is left, so the next start tries again.
 */
export const closeGap = (file, gap, { anew, failed }) => writeGap(file, { ...gap, open: failed, ...(anew && { anew: gap.until }) });
