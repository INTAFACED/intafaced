import { lowerHex, Refusal } from '@intafaced/feature-kit';
import { toSeconds, toUnits, type CameBack, type GivesBack, type Room } from '@intafaced/money-contract';
import { goesBack, type GoesBack } from '@intafaced/money-contract/rules';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import type { Db, PromiseRow } from './db.js';
import { nameOf } from './network.js';
import { proven } from './network-state.js';
import { onePerson } from './said.js';
import { oneAtATime, owned } from './promises.js';

/** Money that somebody paid in a shop and that goes back to them. No limit on what the seller pays stands in its way, so nothing else may pass for it. */

export interface RefundRow {
  readonly wallet: Address;
  readonly nonce: Hex;
  readonly user_id: string;
  readonly pay_to: Address;
  readonly units: string;
  readonly dies_at: bigint;
  readonly came_from: Address;
  readonly came_nonce: Hex;
  readonly came_units: string;
  readonly sure: boolean;
  readonly went: string | null;
  readonly went_at: bigint | null;
  /** Its number is gone, its time is over, or a newer one stands in its place. Until the same words bring it back it gives nothing back. */
  readonly over_at: Date | null;
}
export const goesBackOf = (row: Pick<RefundRow, 'pay_to' | 'units' | 'dies_at'>): GoesBack => ({
  to: row.pay_to,
  units: BigInt(row.units),
  diesAt: Number(row.dies_at) * 1000,
});
/** What was said to go back under these numbers of a wallet, and still can. */
export async function announcedFor(db: Db, wallet: string, nonces: readonly string[]) {
  const rows = await db<RefundRow[]>`SELECT * FROM refunds WHERE wallet = ${wallet} AND nonce IN ${db([...nonces])} AND over_at IS NULL`;
  return new Map<string, GoesBack & { readonly sure: boolean }>(rows.map((row) => [row.nonce, { ...goesBackOf(row), sure: row.sure }]));
}

/** What the payment brought that this gives back, as the network shows it now. */
async function cameWith(app: App, came: { from: Address; nonce: Hex; near?: bigint | undefined }) {
  const drafts = await app.sql<Pick<RefundRow, 'wallet' | 'nonce'>[]>`
    SELECT wallet, nonce FROM refunds
    WHERE came_from = ${came.from} AND came_nonce = ${came.nonce} AND over_at IS NULL AND went IS NULL`;
  try {
    const known = await proven(app.sql);
    if (known === null) throw new Error('nobody has seen the network yet');
    return await app.network.asOfNewest(async (block) => {
      if (!(await app.network.under(known.final, block)))
        throw new Error('a node shows a block that isn’t on the branch of the last final one');
      const brought = await app.network.brought(came, block);
      // A node that is behind may not have seen it yet.
      if (brought === null && block.time < known.newestTime) throw new Error('the node that answered is behind');
      if (brought === null) return null;
      const numbers = drafts.map((one) => ({ room: 'get-paid', ...one }) as const);
      const gone = await app.network.taken(numbers, block);
      // Those of them that nothing has moved under so far.
      const still = new Set(numbers.map(nameOf).filter((name) => !gone.has(name)));
      return { ...brought, still, sure: brought.block.number <= known.final.number };
    });
  } catch (err) {
    app.log.warn({ err }, 'what a payment brought could not be read');
    throw new Refusal('money.unseen', 'Nobody can say right now, and nothing was written down: the network can’t be seen.');
  }
}
const WHY = {
  'money.refund_unknown': 'What this gives back isn’t known here, or it would go to somebody who didn’t pay it.',
  'money.refund_too_much': 'That is more than was paid.',
} as const;

/** Asked before the wallet signs it. The network says what came in, and never whoever asks. */
export async function givesBack(app: App, { userId, wallet, nonce, to, amount, diesAt, came: by }: GivesBack): Promise<{ ok: true }> {
  const [asked, came] = [
    { wallet, nonce, to, units: toUnits(amount), diesAt: toSeconds(diesAt), came: by },
    { from: lowerHex(by.from), nonce: lowerHex(by.nonce), near: by.block === undefined ? undefined : BigInt(by.block) },
  ];
  const brought = await cameWith(app, came);
  await app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    await oneAtATime(tx, wallet);
    const [{ owner }, [before], others, [elsewhere]] = await Promise.all([
      owned(tx, wallet),
      tx<RefundRow[]>`SELECT * FROM refunds WHERE wallet = ${wallet} AND nonce = ${nonce}`,
      tx<{ wallet: Address; nonce: Hex; units: string; asked: boolean }[]>`
        SELECT r.wallet, r.nonce, COALESCE(r.went, r.units) AS units, r.went IS NOT NULL
          OR EXISTS (SELECT 1 FROM promises p WHERE p.wallet = r.wallet AND p.nonce = r.nonce)
          OR EXISTS (SELECT 1 FROM signatures s WHERE s.wallet = r.wallet AND s.nonce = r.nonce) AS asked
        FROM refunds r WHERE r.came_from = ${came.from} AND r.came_nonce = ${came.nonce} AND r.over_at IS NULL`,
      // What a friend paid is no purchase, whoever says so.
      tx`SELECT 1 FROM promises WHERE COALESCE(by, wallet) = ${came.from} AND nonce = ${came.nonce} AND room <> 'get-paid'
        AND NOT (${brought?.viaCard !== undefined} AND room = 'people-pay' AND kind = 'purchase' AND key LIKE 'spend:%'
          AND pay_to = ${brought?.viaCard ?? ''} AND units = ${brought?.units.toString() ?? '0'})`,
    ]);
    const isTheirs = (owner === null || owner === userId) && elsewhere === undefined;
    const said = others.map((one) => ({
      ...one,
      units: BigInt(one.units),
      isAsked: one.asked || brought?.still.has(nameOf({ room: 'get-paid', ...one })) !== true,
    }));
    const is = goesBack(asked, {
      before:
        before === undefined
          ? null
          : {
              nonce,
              to: before.pay_to,
              units: BigInt(before.units),
              diesAt: before.dies_at,
              came: { from: before.came_from, nonce: before.came_nonce },
              isAway: before.over_at !== null,
            },
      came: isTheirs ? brought : null,
      others: said,
    });
    if (typeof is === 'object') throw new Refusal(is.no, WHY[is.no]);
    if (is === 'instead')
      for (const one of said)
        if (!one.isAsked) await tx`UPDATE refunds SET over_at = now() WHERE wallet = ${one.wallet} AND nonce = ${one.nonce}`;
    if (is !== 'same' && brought !== null)
      await tx`
        INSERT INTO refunds (wallet, nonce, user_id, pay_to, units, dies_at, came_from, came_nonce, came_units, sure)
        VALUES (${wallet}, ${nonce}, ${userId}, ${to}, ${asked.units.toString()}, ${asked.diesAt}, ${came.from}, ${came.nonce},
          ${brought.units.toString()}, ${brought.sure})
        ON CONFLICT (wallet, nonce) DO UPDATE SET over_at = NULL, sure = excluded.sure, came_units = excluded.came_units, at = now()`;
  });
  return { ok: true };
}

/**
 * Dollars that lay in a contract of ours and went back to the wallet they came from. Whoever keeps that contract says in which transactions, and how much it
 * was says only the network: what that very contract sent to that very wallet for this payment. Said again, it is the same; what the network took back is gone.
 */
export async function cameBack(
  app: App,
  room: Room,
  { userId, wallet, key, transactions, straight, parts = [] }: CameBack,
): Promise<{ sure: boolean }> {
  const [row] = await app.sql<PromiseRow[]>`
    SELECT * FROM promises WHERE room = ${room} AND key = ${key} AND user_id = ${userId} AND wallet = ${wallet}`;
  if (row === undefined) throw new Refusal('money.not_found', 'There is no such promise of yours.');
  const { came, final } = await shownBack(app, row, [...new Set(transactions)], straight === true ? parts : null);
  const all = came.map(({ units, block, tx, log }) => ({
    ...{ room, key, tx, log, units: units.toString(), at: block.time.toString(), sure: block.number <= final },
  }));
  await app.sql.begin(async (tx) => {
    await onePerson(tx, userId);
    await tx`DELETE FROM came_back WHERE room = ${room} AND key = ${key} AND NOT sure`;
    // One transfer gives back one payment, whoever asks for it twice.
    if (straight)
      for (const one of all) {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`came-back:${one.tx}`}, 0))`;
        const [other] = await tx`SELECT 1 FROM came_back WHERE tx = ${one.tx} AND log = ${one.log} AND (room, key) <> (${room}, ${key})`;
        if (other) throw new Refusal('money.not_found', 'That brought something else back.');
      }
    if (all.length > 0) await tx`INSERT INTO came_back ${tx(all)} ON CONFLICT DO NOTHING`;
  });
  return { sure: came.length > 0 && all.every((one) => one.sure) };
}
/** `parts`: null where a contract of ours says itself how much it was. */
async function shownBack(app: App, row: PromiseRow, transactions: readonly string[], parts: CameBack['parts'] | null) {
  try {
    const known = await proven(app.sql);
    if (known === null) throw new Error('nobody has seen the network yet');
    const came = await app.network.asOfNewest(async (block) => {
      if (!(await app.network.under(known.final, block)))
        throw new Error('a node shows a block that isn’t on the branch of the last final one');
      const all = transactions.map(lowerHex);
      if (parts === null) return app.network.sentBack({ from: row.pay_to, to: row.wallet, number: row.nonce }, all, block);
      const whole = BigInt(row.units);
      const each = all.map((tx) => {
        const part = parts?.find((one) => lowerHex(one.transaction) === tx);
        return app.network.paidBack({ to: row.wallet, units: part === undefined ? whole : toUnits(part.amount) }, [tx], block);
      });
      const came = (await Promise.all(each)).flat();
      if (came.reduce((sum, { units }) => sum + units, 0n) > whole) throw new Error('more came back than was paid');
      return came;
    });
    return { came, final: known.final.number };
  } catch (err) {
    app.log.warn({ err }, 'what came back of a payment could not be read');
    throw new Refusal('money.unseen', 'Nobody can say right now, and nothing was written down: the network can’t be seen.');
  }
}
