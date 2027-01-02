import type { beginSchema, BegunView } from '@intafaced/onchain-desk-contract';
import { getAddress, type Address, type Hex } from 'viem';
import type { z } from 'zod';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { TOKENS } from '../chain/network.js';
import { Refusal } from '../errors.js';
import { toUnits, wire } from '../money.js';
import { transact, type Db } from '../store/db.js';
import { refuseWhileFrozen } from './freeze.js';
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
const openElsewhere = () =>
  new Refusal(
    'onchain_desk.open_elsewhere',
    'This order is still open in a wallet, maybe on your other device. Finish it there, or put it away.',
  );

export async function isAway(db: Db, wallet: Address, id: string): Promise<boolean> {
  return (await db`SELECT 1 FROM begun WHERE wallet = ${wallet} AND id = ${id} AND away`).length > 0;
}

/** One that is there can't be put away: it is stopped. */
async function notThere(tx: Db, { wallet, account }: { wallet: Address; account: Address }, ids: readonly string[]): Promise<void> {
  const there = await tx`
    SELECT 1 FROM signed_orders WHERE uid = ANY(${[...ids]}) AND wallet = ${wallet}
    UNION ALL SELECT 1 FROM plans WHERE plan = ANY(${[...ids]}) AND account = ${account}`;
  if (there.length > 0) throw new Refusal('onchain_desk.order_is_there', 'This order was placed already. Stop it instead.');
}

/**
 * Kept before the first transaction goes out. It says what they asked for, and holds nothing that could be placed. `instead`: two devices can go on with the
 * same one at the same moment, and only the first of them gets its place. Its own row says so when it asks a second time. It keeps all that came before it:
 * once one of those is there, this one is not begun, however often its owner went on in between.
 */
export async function begin(app: App, walletText: Address, of: z.output<typeof beginSchema>): Promise<{ kept: true }> {
  const wallet = lower(walletText),
    id = lower(of.id),
    pair = pairOf(of.sellToken, of.buyToken),
    units = toUnits(pair.sell, of.sellAmount),
    [{ time }, account] = await Promise.all([app.chain.current(), app.chain.accountOf(wallet)]);
  await refuseWhileFrozen(app, wallet);
  // A page from before this rule asks its wallet without a word, and then nobody knows that another one may not go on.
  if (of.opens === undefined && (of.kind === 'repeat' || of.kind === 'stop'))
    throw new Refusal('onchain_desk.app_old', 'This page is too old for that. Reload it, and nothing is lost.');
  if (BigInt(of.endsAt) <= time || BigInt(of.endsAt) > time + BigInt(LONGEST))
    throw new Refusal('onchain_desk.validity_refused', 'The order has run out, or lasts too long. Start again.');
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, wallet);
    if (await isAway(tx, wallet, id)) throw putAway();
    const lineOf = async (one: string) =>
      (await tx<{ came_from: string[] }[]>`SELECT came_from FROM begun WHERE wallet = ${wallet} AND id = ${one}`)[0]?.came_from;
    const own = await lineOf(id),
      old = own || of.instead === undefined ? null : lower(of.instead),
      line = own ?? (old === null ? [] : [...((await lineOf(old)) ?? []), old]);
    // One that was placed and stopped since is not placed again either, by a page that slept through both.
    await notThere(tx, { wallet, account }, of.opens === true ? [...line, id] : line);
    if (old !== null) {
      const [is] = await tx<{ away: boolean; open: boolean }[]>`SELECT away, open FROM begun WHERE wallet = ${wallet} AND id = ${old}`;
      if (is === undefined || is.away) throw putAway();
      if (is.open) throw openElsewhere();
      await tx`UPDATE begun SET away = true WHERE wallet = ${wallet} AND id = ${old}`;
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
      INSERT INTO begun (wallet, id, kind, sell_token, buy_token, sell_units, parts, every_seconds, price, valid_for, ends_at, began_at, came_from)
      VALUES (${wallet}, ${id}, ${of.kind}, ${lower(pair.sell.address)}, ${lower(pair.buy.address)}, ${units.toString()}, ${of.parts},
              ${of.everySeconds}, ${of.price}, ${of.validForSeconds}, ${of.endsAt}, ${time}, ${line})
      ON CONFLICT DO NOTHING`;
    // In the same turn as whoever wants its place: one of the two hears no.
    if (of.opens === true) await tx`UPDATE begun SET open = true, open_at = ${of.number ?? null} WHERE wallet = ${wallet} AND id = ${id}`;
  });
  return { kept: true };
}

/**
 * Where nothing is known of it there is nothing to put away either. `mayStillCome`: it was put in front of a wallet before that, and whoever confirmed it there
 * can't take that back here.
 */
export async function away(app: App, walletText: Address, idText: string): Promise<{ away: true; mayStillCome: boolean }> {
  const [wallet, id] = [lower(walletText), lower(idText)],
    account = await app.chain.accountOf(wallet);
  const mayStillCome = await transact(app.sql, async (tx) => {
    await oneAtATime(tx, wallet);
    await notThere(tx, { wallet, account }, [id]);
    const [is] = await tx<{ open: boolean }[]>`UPDATE begun SET away = true WHERE wallet = ${wallet} AND id = ${id} RETURNING open`;
    return is?.open ?? false;
  });
  return { away: true, mayStillCome };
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
  came_from: Hex[];
  open: boolean;
}
/** `agreed`: which of these the order account agrees to already. Null: nobody can be asked. Those are in a block that isn't counted yet. */
export async function begunOf(
  app: App,
  wallet: Address,
  { now, agreed }: { now: bigint; agreed: (id: Hex) => Promise<boolean | null> },
): Promise<BegunView[]> {
  const rows = await app.sql<Row[]>`
    SELECT id, kind, sell_token, buy_token, sell_units::text, parts, every_seconds, price, valid_for, ends_at::text, began_at::text, came_from, open FROM begun b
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
            before: row.came_from,
            open: row.open,
            placed: placed[i] ?? null,
          },
        ]
      : [];
  });
}
