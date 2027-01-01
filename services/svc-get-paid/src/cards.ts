import { Refusal } from '@intafaced/feature-kit';
import type { CardSale } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { leftOf, more } from './backs.js';
import { shutNow, SHUT } from './buys.js';
import { transact, type Db } from './db.js';
import { hashOf, idFrom, newCode, nonceOf } from './ids.js';
import { sumOf, toAmount, toUnits } from './money.js';
import { madeBefore, positive } from './offers.js';
import { oneAtATime } from './purse.js';
import { stir } from './shop-door.js';
import { cameUnits, type OfferRow, type PaymentRow } from './rows.js';

/**
 * A sale that is paid by card is the same sale. Its payment stands in the same row as one from a wallet, so it is paid once whichever way, and its seller
 * reads one list. No wallet signs it and the network never sees it: `svc-bank` keeps the card and says how it ended.
 */
const notFound = () => new Refusal('get_paid.not_found', 'There is no such sale.');
const over = (why: string) => new Refusal('get_paid.over', why);
/** A card has no day after which it can't be taken: only its keeper ends it. */
const NEVER = 253_402_300_799n;
const now = (): bigint => BigInt(Math.floor(Date.now() / 1000));

interface Kept {
  readonly pay: PaymentRow;
  readonly offer: OfferRow;
}
async function byRef(db: Db, ref: string): Promise<Kept | null> {
  const [pay] = await db<PaymentRow[]>`SELECT * FROM payments WHERE ref = ${ref} AND kind = 'pay'`;
  if (!pay) return null;
  const [offer] = await db<OfferRow[]>`SELECT * FROM offers WHERE id = ${pay.offer_id}`;
  if (!offer) throw new Error('a payment without its sale');
  return { pay, offer };
}
async function saleOf(db: Db, ref: string): Promise<CardSale> {
  const kept = await byRef(db, ref);
  if (kept === null) throw notFound();
  const { pay, offer } = kept;
  const backs = await db<PaymentRow[]>`SELECT * FROM payments WHERE back_of = ${pay.id} AND kind = 'back'`;
  // Without a name for the shop it is the seller's own, as on the page they paid on.
  const [seller] = await db<{ handle: string | null }[]>`SELECT handle FROM people WHERE user_id = ${offer.owner}`;
  return {
    ref,
    payment: pay.id,
    state: pay.outcome === null ? 'held' : pay.outcome === 'paid' ? 'paid' : 'declined',
    code: offer.code,
    amount: toAmount(cameUnits(pay)),
    back: toAmount(sumOf(backs.map(cameUnits))),
    title: offer.title,
    shop: offer.shop ?? (seller?.handle ? `@${seller.handle}` : null),
    until: (offer.due_at ?? offer.created_at).toISOString(),
    seller: offer.owner,
  };
}

/** Everything about one `ref` is one after the other, also when the same call comes twice at once. */
const inTurn = (app: App, ref: string, work: (tx: Db) => Promise<void>): Promise<CardSale> =>
  transact(app.sql, async (tx) => {
    await oneAtATime(tx, `card:${ref}`);
    await work(tx);
    return saleOf(tx, ref);
  });

export function hold(app: App, asked: { code: string; ref: string; buyer: string; amount: string }): Promise<CardSale> {
  const units = toUnits(asked.amount);
  const hash = hashOf(['card', asked.code, asked.buyer, units.toString()]);
  return inTurn(app, asked.ref, async (tx) => {
    const known = await byRef(tx, asked.ref);
    if (madeBefore(known?.pay, hash)) return;
    const [{ id } = { id: null }] = await tx<{ id: string }[]>`SELECT id FROM offers WHERE code = ${asked.code} AND kind = 'sale'`;
    if (id === null) throw notFound();
    // The same turn that a wallet takes when it signs, so only one of the two gets it.
    await oneAtATime(tx, `offer:${id}`);
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id = ${id}`;
    if (!offer) throw notFound();
    if (offer.owner === asked.buyer) throw new Refusal('get_paid.yourself', 'This is your own sale.');
    const shut = await shutNow(app, tx, offer);
    // Whether anything can go out to the network makes no difference to a card.
    if (shut !== null && shut !== 'service') throw new Refusal('get_paid.shut', SHUT[shut]);
    if (BigInt(offer.units) !== units) throw new Refusal('get_paid.other_amount', `This costs $${toAmount(BigInt(offer.units))}.`);
    const member = idFrom(offer.id, `card:${asked.ref}`);
    await tx`
      INSERT INTO members (id, given, offer_id, buyer, user_id, name, door, request_hash)
      VALUES (${member}, ${member}, ${offer.id}, ${`user:${asked.buyer}`}, ${asked.buyer}, 'Paid by card', ${newCode()}, ${hash})`;
    const pay = idFrom(member, 1);
    await tx`
      INSERT INTO payments (id, kind, how, ref, member_id, offer_id, owner, n, units, valid_after, valid_before, nonce, request_hash)
      VALUES (${pay}, 'pay', 'card', ${asked.ref}, ${member}, ${offer.id}, ${offer.owner}, 1, ${offer.units}, 0, ${NEVER}, ${nonceOf(pay)}, ${hash})`;
  });
}

export function settle(app: App, { ref, outcome }: { ref: string; outcome: 'paid' | 'declined' }): Promise<CardSale> {
  return inTurn(app, ref, async (tx) => {
    const kept = await byRef(tx, ref);
    if (kept === null) throw notFound();
    const { pay } = kept;
    const paid = outcome === 'paid';
    if (pay.outcome !== null) {
      if ((pay.outcome === 'paid') !== paid) throw over(pay.outcome === 'paid' ? 'This was paid already.' : 'This was declined already.');
      return;
    }
    await tx`
      UPDATE payments SET outcome = ${paid ? 'paid' : 'missed'}, seen = ${paid ? 'paid' : null}, seen_units = ${paid ? pay.units : null},
        seen_at = ${paid ? now() : null} WHERE id = ${pay.id} AND outcome IS NULL`;
  });
}

export function back(app: App, asked: { ref: string; id: string; amount: string }): Promise<CardSale> {
  const units = positive(asked.amount);
  const hash = hashOf(['card back', asked.ref, units.toString()]);
  return inTurn(app, asked.ref, async (tx) => {
    const kept = await byRef(tx, asked.ref);
    if (kept === null) throw notFound();
    const { pay } = kept;
    await oneAtATime(tx, `card back:${asked.id}`);
    const [known] = await tx<PaymentRow[]>`SELECT * FROM payments WHERE ref = ${asked.id} AND kind = 'back'`;
    if (madeBefore(known, hash)) return;
    if (pay.outcome !== 'paid') throw over('This hasn’t been paid, so there is nothing to give back.');
    const left = await leftOf(tx, pay);
    if (units > left) throw more(left);
    const id = idFrom(pay.id, `back:${asked.id}`);
    const [last] = await tx<{ n: number }[]>`
      SELECT coalesce(max(n), 0)::int AS n FROM payments WHERE member_id = ${pay.member_id} AND kind = 'back'`;
    // It has left the seller already when this is told, so it is there at once and for good.
    await tx`
      INSERT INTO payments (id, kind, how, ref, member_id, offer_id, owner, back_of, n, units, valid_after, valid_before, nonce, request_hash,
        seen, seen_units, seen_at, outcome)
      VALUES (${id}, 'back', 'card', ${asked.id}, ${pay.member_id}, ${pay.offer_id}, ${pay.owner}, ${pay.id}, ${(last?.n ?? 0) + 1}, ${units.toString()},
        0, ${NEVER}, ${nonceOf(id)}, ${hash}, 'paid', ${units.toString()}, ${now()}, 'paid')`;
    await stir(tx, pay.offer_id);
  });
}
