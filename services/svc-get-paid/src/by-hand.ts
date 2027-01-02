/**
 * Somebody copied the address and sent the dollars by themselves. They lie in the seller's wallet, and nothing in them says what they were for. So every
 * transfer to a wallet that is being paid here is kept with its sender, its amount and its time, and the seller alone says which sale it was. Neither the
 * buyer's word nor a fitting amount makes anything paid.
 */
import { lowerHex, messageOf, Refusal } from '@intafaced/feature-kit';
import type { Hands, Loose } from '@intafaced/get-paid-contract';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import { transact, type Db } from './db.js';
import { idFrom, newCode, nonceOf } from './ids.js';
import { toAmount } from './money.js';
import type { Head, Network } from './network.js';
import { notFound } from './offers.js';
import { isOwnMoney, neverBuyers } from './own-money.js';
import type { Who } from './people.js';
import { oneAtATime } from './purse.js';
import { isOnlyOnce, type OfferRow, type PaymentRow } from './rows.js';
import { stir } from './shop-door.js';
import { takenBy } from './taken.js';
import { iso, transactionOf } from './views.js';

const EVERY_MS = 4_000,
  /** So many blocks in one question. Whoever was away for long catches up page by page. */
  PAGE = 2_000n,
  MOST_WALLETS = 500,
  MOST_SHOWN = 100,
  /** So many transfers in one look are asked about where they came from, the newest first. */
  MOST_ASKED = 50,
  /** So many sales with transfers beside them at once. The others follow as these are answered. */
  MOST_HANDS = 5;
/** The purchase of a transfer that its seller took: nobody here has made it. */
export const BY_HAND = 'by hand';
const NEVER = (1n << 62n).toString();

interface LooseRow {
  readonly tx: Hex;
  readonly log: number;
  readonly block: bigint;
  readonly block_hash: Hex;
  readonly at: bigint;
  readonly from_wallet: Address;
  readonly to_wallet: Address;
  readonly units: string;
  readonly chain_id: number | null;
}

export class ByHand {
  private lookedAt = 0;
  constructor(
    private readonly app: App,
    private readonly network: Network,
  ) {}

  /** Reads on from the last block that is final, so what the network takes back is read again. Two services that do this at once write the same. */
  async look(head: Head): Promise<void> {
    if (Date.now() - this.lookedAt < EVERY_MS) return;
    this.lookedAt = Date.now();
    await this.read(head);
    await this.sort();
  }
  /** Says of each transfer whether it came from outside. What nobody can say now is asked again in the next look, and stands nowhere until then. */
  private async sort(): Promise<void> {
    const app = { ...this.app, network: this.network };
    // Also what was sorted before we knew the address.
    await app.sql`UPDATE loose SET own = true WHERE own = false AND from_wallet IN ${app.sql([...neverBuyers(app.network)])}`;
    const open = await app.sql<LooseRow[]>`SELECT * FROM loose WHERE own IS NULL ORDER BY at DESC, tx, log LIMIT ${MOST_ASKED}`;
    await Promise.all(
      open.map(async (l) => {
        try {
          const own = await isOwnMoney(app, { tx: l.tx, from: l.from_wallet, to: l.to_wallet });
          if (own !== null)
            await app.sql`
              UPDATE loose SET own = ${own} WHERE tx = ${l.tx} AND to_wallet = ${l.to_wallet} AND log = ${l.log} AND from_wallet = ${l.from_wallet}`;
        } catch (err) {
          app.log.warn({ err: messageOf(err) }, 'where a transfer came from could not be asked');
        }
      }),
    );
  }
  private async read(head: Head): Promise<void> {
    const { network } = this;
    const { sql } = this.app;
    const [until] = await sql<{ block: bigint }[]>`SELECT block FROM loose_until`;
    const from = until === undefined ? head.final.number : until.block + 1n;
    if (from > head.block) return;
    const to = from + PAGE > head.block ? head.block : from + PAGE - 1n;
    // Each wallet that was ever to be paid here, whatever for and however long ago. From one to the next by the index: one seller can have a great many offers.
    const paid = await sql<{ wallet: Address }[]>`
      WITH RECURSIVE each AS (
        (SELECT to_wallet FROM offers ORDER BY to_wallet LIMIT 1)
        UNION ALL
        SELECT (SELECT o.to_wallet FROM offers o WHERE o.to_wallet > each.to_wallet ORDER BY o.to_wallet LIMIT 1) FROM each WHERE each.to_wallet IS NOT NULL)
      SELECT to_wallet AS wallet FROM each WHERE to_wallet IS NOT NULL`;
    const wallets = paid.map((w) => w.wallet);
    const found: Awaited<ReturnType<App['network']['arrived']>> = [];
    for (let i = 0; i < wallets.length; i += MOST_WALLETS)
      found.push(...(await network.arrived(wallets.slice(i, i + MOST_WALLETS), { fromBlock: from, toBlock: to })));
    const times = new Map<Hex, bigint>();
    await Promise.all([...new Set(found.map((f) => f.blockHash))].map(async (hash) => void times.set(hash, await network.timeOf(hash))));
    await transact(sql, async (tx) => {
      await oneAtATime(tx, 'by hand');
      await tx`DELETE FROM loose WHERE block BETWEEN ${from} AND ${to} AND NOT (block_hash = ANY(${[...times.keys()]}))`;
      for (const one of found)
        await tx`
          INSERT INTO loose (tx, log, block, block_hash, at, from_wallet, to_wallet, units)
          VALUES (${one.tx}, ${one.log}, ${one.block}, ${one.blockHash}, ${times.get(one.blockHash) ?? 0n}, ${one.from}, ${one.to}, ${one.units.toString()})
          ON CONFLICT (tx, to_wallet, log) DO UPDATE SET block = excluded.block, block_hash = excluded.block_hash, at = excluded.at,
            own = CASE WHEN loose.from_wallet = excluded.from_wallet THEN loose.own END, from_wallet = excluded.from_wallet, units = excluded.units`;
      const last = to < head.final.number ? to : head.final.number;
      await tx`INSERT INTO loose_until (block) VALUES (${last}) ON CONFLICT (one) DO UPDATE SET block = greatest(loose_until.block, excluded.block)`;
    });
  }
}

/** It came from outside, no payment of ours sent it, nobody has said yet what it was for, and it didn't come from another wallet of theirs. */
const isLoose = (db: Db, owner: string) => db`
  l.own = false
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.seen_tx = l.tx AND p.hand_tx IS NULL)
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.hand_tx = l.tx AND p.to_wallet = l.to_wallet AND p.hand_log = l.log)
  AND NOT EXISTS (SELECT 1 FROM people u WHERE u.user_id = ${owner} AND u.wallet = l.from_wallet)
  AND NOT EXISTS (SELECT 1 FROM own_wallets w WHERE w.user_id = ${owner} AND w.wallet = l.from_wallet)`;

/**
 * A transfer `l` stands beside every link that it may have been for. A sale at a till or in a web shop is in no list for long, so where its seller had no
 * link yet when it came, it stands beside the newest sale before it. Otherwise nobody would ever see it.
 */
const homeOf = (db: Db, owner: string) => db`(
  SELECT CASE WHEN EXISTS (SELECT 1 FROM offers o WHERE o.owner = ${owner} AND o.to_wallet = l.to_wallet AND o.kind <> 'sale' AND o.created_at < to_timestamp(l.at + 1))
    THEN NULL ELSE (SELECT o.id FROM offers o WHERE o.owner = ${owner} AND o.to_wallet = l.to_wallet AND o.created_at < to_timestamp(l.at + 1)
      ORDER BY o.created_at DESC, o.id DESC LIMIT 1) END)`;
/** What may have been meant for this one: it came after it was made, and the same amount stands first. */
export async function looseFor(app: App, offer: OfferRow): Promise<Loose[]> {
  const rows = await app.sql<LooseRow[]>`
    SELECT l.* FROM loose l WHERE l.to_wallet = ${offer.to_wallet} AND l.at >= ${Math.floor(offer.created_at.getTime() / 1000)}
      AND (${offer.kind !== 'sale' || offer.due_at === null} OR l.at <= ${Math.floor((offer.due_at ?? offer.created_at).getTime() / 1000) + 86_400}
        OR ${homeOf(app.sql, offer.owner)} = ${offer.id})
      AND ${isLoose(app.sql, offer.owner)}
    ORDER BY (l.units = ${offer.units}) DESC, l.at DESC, l.log LIMIT ${MOST_SHOWN}`;
  return rows.map((l) => ({
    tx: l.tx,
    log: l.log,
    from: l.from_wallet,
    amount: toAmount(BigInt(l.units)),
    at: iso(l.at),
    same: BigInt(l.units) === BigInt(offer.units),
    transaction: transactionOf(app, l.tx),
  }));
}
/** The transfers that stand beside no link of theirs, by the sale they stand beside instead. The newest first. */
export async function handsOf({ sql }: App, owner: string): Promise<Hands[]> {
  return sql<Hands[]>`
    WITH RECURSIVE mine AS (
      (SELECT to_wallet FROM offers WHERE owner = ${owner} ORDER BY to_wallet LIMIT 1)
      UNION ALL
      SELECT (SELECT o.to_wallet FROM offers o WHERE o.owner = ${owner} AND o.to_wallet > mine.to_wallet ORDER BY o.to_wallet LIMIT 1)
      FROM mine WHERE mine.to_wallet IS NOT NULL)
    SELECT o.code, o.title, came.count FROM (
      SELECT ${homeOf(sql, owner)} AS home, count(*)::int AS count, max(l.at) AS at
      FROM mine JOIN loose l ON l.to_wallet = mine.to_wallet WHERE ${isLoose(sql, owner)} GROUP BY 1) came
    JOIN offers o ON o.id = came.home ORDER BY came.at DESC, o.id LIMIT ${MOST_HANDS}`;
}
/** Of everything they ask for by a link and that waits: where exactly its amount has come by itself. */
export async function likelyFor({ sql }: App, owner: string): Promise<{ offer: string; title: string; units: string; from: Address }[]> {
  return sql`
    SELECT DISTINCT ON (o.id) o.given AS offer, o.title, l.units::text AS units, l.from_wallet AS "from"
    FROM offers o JOIN loose l ON l.to_wallet = o.to_wallet AND l.units = o.units AND l.at >= extract(epoch FROM o.created_at)
    WHERE o.owner = ${owner} AND o.kind = 'invoice' AND o.state <> 'ended' AND ${isLoose(sql, owner)}
      AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.offer_id = o.id AND p.kind = 'pay' AND (p.outcome = 'paid' OR p.seen = 'paid') AND (p.signature IS NOT NULL OR p.agreed))
    ORDER BY o.id, l.at DESC LIMIT 20`;
}

const over = (why: string) => new Refusal('get_paid.over', why);
/** Right before anything goes back of a transfer that its seller took: only what came from outside has somebody to go back to. */
export async function cameFromOutside(db: Db, pay: Pick<PaymentRow, 'hand_tx' | 'hand_log' | 'to_wallet'>): Promise<void> {
  if (pay.hand_tx === null) return;
  const [it] = await db<{ own: boolean | null }[]>`
    SELECT own FROM loose WHERE tx = ${pay.hand_tx} AND log = ${pay.hand_log} AND to_wallet = ${pay.to_wallet}`;
  if (it?.own === true) throw over('This is your own money, so it can’t be refunded.');
  if (it?.own !== false) throw over('We can’t see yet where this came from. Nothing was sent. Try again in a moment.');
}
/**
 * A membership that was paid like this is money that came for it, and no more: it signs nobody up for a month and opens no group, because nobody has signed
 * and nobody knows who it is. Its seller lets them in by a place of their own (`bring`), until the day that they say.
 *
 * `paid`: it was for this one. `stray`: it was for nothing here, and can go back like anything else that came without a purchase.
 */
export async function takeByHand(
  app: App,
  who: Who,
  { code, tx: hash, log, as }: { code: string; tx: string; log: number; as: 'paid' | 'stray' },
): Promise<{ payment: string }> {
  const sent = lowerHex(hash);
  return transact(app.sql, async (tx) => {
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE code = ${code} AND owner = ${who.id}`;
    if (!offer) throw notFound();
    await oneAtATime(tx, `offer:${offer.id}`);
    await oneAtATime(tx, `hand:${sent}:${log}`);
    const [known] = await tx<{ id: string; offer_id: string; agreed: boolean }[]>`
      SELECT id, offer_id, agreed FROM payments WHERE hand_tx = ${sent} AND to_wallet = ${offer.to_wallet} AND hand_log = ${log} AND owner = ${who.id}`;
    if (known?.offer_id === offer.id && known.agreed === (as === 'paid')) return { payment: known.id };
    if (known) throw over('You have said already what this money was for.');
    const [one] = await tx<LooseRow[]>`
      SELECT l.* FROM loose l WHERE l.tx = ${sent} AND l.log = ${log} AND l.to_wallet = ${offer.to_wallet}
        AND l.at >= ${Math.floor(offer.created_at.getTime() / 1000)} AND ${isLoose(tx, who.id)}`;
    if (!one) throw notFound();
    if (as === 'paid' && BigInt(one.units) < BigInt(offer.units))
      throw over('That is less than this costs. Refund it, or ask for the rest by a new link.');
    if (as === 'paid' && isOnlyOnce(offer)) {
      const taken = await takenBy(tx, offer);
      if (taken === 'paid') throw over('This has been paid already. Refund what came besides.');
      // Their payment is signed and can still arrive. Both would be too many.
      if (taken !== null) throw over('Somebody is paying this right now. Try again in ten minutes.');
    }
    const member = idFrom(offer.id, `hand:${sent}:${log}`),
      pay = idFrom(member, 1);
    await tx`
      INSERT INTO members (id, given, offer_id, buyer, wallet, name, door, request_hash)
      VALUES (${member}, ${member}, ${offer.id}, ${`hand:${sent}:${log}`}, ${one.from_wallet}, ${`${one.from_wallet.slice(0, 6)}…${one.from_wallet.slice(-4)}`},
        ${newCode()}, ${BY_HAND})`;
    await tx`
      INSERT INTO payments (id, kind, member_id, offer_id, owner, n, from_wallet, to_wallet, units, valid_after, valid_before, nonce, request_hash, agreed,
        hand_tx, hand_log, seen, seen_units, seen_at, seen_tx, seen_block, seen_block_hash, chain_id)
      VALUES (${pay}, 'pay', ${member}, ${offer.id}, ${who.id}, 1, ${one.from_wallet}, ${one.to_wallet}, ${one.units}, 0, ${NEVER}, ${nonceOf(pay)}, 'by hand',
        ${as === 'paid'}, ${sent}, ${log}, 'paid', ${one.units}, ${one.at}, ${sent}, ${one.block}, ${one.block_hash}, ${one.chain_id})`;
    await stir(tx, offer.id);
    return { payment: pay };
  });
}
