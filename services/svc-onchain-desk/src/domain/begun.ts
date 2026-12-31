import type { beginSchema, BegunView } from '@intafaced/onchain-desk-contract';
import { getAddress, type Address, type Hex } from 'viem';
import type { z } from 'zod';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { TOKENS } from '../chain/network.js';
import { Refusal } from '../errors.js';
import { toUnits, wire } from '../money.js';
import { transact, type Db } from '../store/db.js';
import { pairOf } from './market.js';

/** For each wallet. The rest of them would be somebody's play. */
const MOST = 50;
const SHOWN = 20;
/** Nothing runs longer, a repeated one included. */
const LONGEST = 10 * 366 * 86_400;
/** After its time what is left of its permission is still known to be ours by it. */
const KNOWN_FOR = 90 * 86_400;

/** One after the other for each wallet: an order can't be taken while it is being put away. */
export const oneAtATime = (tx: Db, wallet: Address) => tx`SELECT pg_advisory_xact_lock(hashtextextended(${`onchain_desk:${wallet}`}, 0))`;
export const putAway = () => new Refusal('onchain_desk.put_away', 'You put this order away, so it is not taken any more.');
export async function isAway(db: Db, wallet: Address, id: string): Promise<boolean> {
  return (await db`SELECT 1 FROM begun WHERE wallet = ${wallet} AND id = ${id} AND away`).length > 0;
}

/** One that is there can't be put away: it is stopped. */
async function notThere(tx: Db, wallet: Address, id: string): Promise<void> {
  const there = await tx`
    SELECT 1 FROM signed_orders WHERE uid = ${id} AND wallet = ${wallet}
    UNION ALL SELECT 1 FROM plans p JOIN begun b ON b.id = p.plan WHERE b.id = ${id} AND b.wallet = ${wallet}`;
  if (there.length > 0) throw new Refusal('onchain_desk.order_is_there', 'This order was placed already. Stop it instead.');
}

/**
 * Kept before the first transaction goes out. It says what they asked for, and holds nothing that could be placed. `instead`: two devices can go on with the
 * same one at the same moment, and only the first of them gets its place. Its own row says so when it asks a second time.
 */
export async function begin(app: App, walletText: Address, of: z.output<typeof beginSchema>): Promise<{ kept: true }> {
  const wallet = lower(walletText),
    id = lower(of.id),
    pair = pairOf(of.sellToken, of.buyToken),
    units = toUnits(pair.sell, of.sellAmount),
    { time } = await app.chain.current();
  if (BigInt(of.endsAt) <= time || BigInt(of.endsAt) > time + BigInt(LONGEST))
    throw new Refusal('onchain_desk.validity_refused', 'The order has run out, or lasts too long. Start again.');
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, wallet);
    if (await isAway(tx, wallet, id)) throw putAway();
    const isKept = (await tx`SELECT 1 FROM begun WHERE wallet = ${wallet} AND id = ${id}`).length > 0;
    if (of.instead !== undefined && !isKept) {
      const old = lower(of.instead);
      await notThere(tx, wallet, old);
      const put = await tx`UPDATE begun SET away = true WHERE wallet = ${wallet} AND id = ${old} AND NOT away RETURNING id`;
      if (put.length === 0) throw putAway();
    }
    await tx`
      DELETE FROM begun b WHERE b.wallet = ${wallet} AND (b.ends_at < ${time - BigInt(KNOWN_FOR)}
        OR EXISTS (SELECT 1 FROM plans p WHERE p.plan = b.id) OR EXISTS (SELECT 1 FROM signed_orders o WHERE o.uid = b.id))`;
    const [{ n } = { n: 0 }] = await tx<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM begun WHERE wallet = ${wallet} AND id <> ${id} AND ends_at >= ${time}`;
    if (n >= MOST)
      throw new Refusal('onchain_desk.too_many_orders', 'Too many orders were begun and not finished. Put some of them away first.');
    await tx`
      INSERT INTO begun (wallet, id, kind, sell_token, buy_token, sell_units, parts, every_seconds, price, valid_for, ends_at, began_at)
      VALUES (${wallet}, ${id}, ${of.kind}, ${lower(pair.sell.address)}, ${lower(pair.buy.address)}, ${units.toString()}, ${of.parts},
              ${of.everySeconds}, ${of.price}, ${of.validForSeconds}, ${of.endsAt}, ${time})
      ON CONFLICT DO NOTHING`;
  });
  return { kept: true };
}

/** Where nothing is known of it there is nothing to put away either. */
export async function away(app: App, walletText: Address, idText: string): Promise<{ away: true }> {
  const [wallet, id] = [lower(walletText), lower(idText)];
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, wallet);
    await notThere(tx, wallet, id);
    await tx`UPDATE begun SET away = true WHERE wallet = ${wallet} AND id = ${id}`;
  });
  return { away: true };
}

interface Row {
  id: Hex;
  kind: BegunView['kind'];
  sell_token: string;
  buy_token: string;
  sell_units: string;
  parts: number;
  every_seconds: number | null;
  price: string | null;
  valid_for: number;
  ends_at: string;
  began_at: string;
}
/** `agreed`: which of these the order account agrees to already. Null: nobody can be asked. Those are in a block that isn't counted yet. */
export async function begunOf(
  app: App,
  wallet: Address,
  { now, agreed }: { now: bigint; agreed: (id: Hex) => Promise<boolean | null> },
): Promise<BegunView[]> {
  const rows = await app.sql<Row[]>`
    SELECT id, kind, sell_token, buy_token, sell_units::text, parts, every_seconds, price, valid_for, ends_at::text, began_at::text FROM begun b
    WHERE wallet = ${wallet} AND NOT away AND ends_at > ${now}
      AND NOT EXISTS (SELECT 1 FROM plans p WHERE p.plan = b.id) AND NOT EXISTS (SELECT 1 FROM signed_orders o WHERE o.uid = b.id)
    ORDER BY began_at DESC, id LIMIT ${SHOWN}`;
  const placed = await Promise.all(rows.map((row) => (row.kind === 'repeat' || row.kind === 'stop' ? agreed(row.id) : false)));
  return rows.flatMap((row, i) => {
    const sell = TOKENS.find((t) => lower(t.address) === row.sell_token);
    return sell
      ? [
          {
            id: row.id,
            kind: row.kind,
            sellToken: sell.address,
            buyToken: getAddress(row.buy_token),
            sellAmount: wire(sell, BigInt(row.sell_units)),
            parts: row.parts,
            everySeconds: row.every_seconds,
            price: row.price,
            validForSeconds: row.valid_for,
            endsAt: Number(row.ends_at),
            beganAt: Number(row.began_at),
            placed: placed[i] ?? null,
          },
        ]
      : [];
  });
}
