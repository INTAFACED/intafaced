import { Refusal } from '@intafaced/feature-kit';
import type { Back, BackWaits, Signed, ToSend, ToSign } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { fitting } from './buys.js';
import { cameFromOutside } from './by-hand.js';
import { transact, type Db } from './db.js';
import { hashOf, nonceOf, ownId } from './ids.js';
import { sumOf, toAmount, toUnits } from './money.js';
import { DAY, READY, WAITS } from './months.js';
import { madeBefore, notFound, positive } from './offers.js';
import { AT_LEAST, isSigned, lastLook, paysFee } from './own-send.js';
import { paidWallet, refundsFrom } from './paid-into.js';
import { isOverdue, notFrozen, type Who } from './people.js';
import { early, saidNo, unseen } from './promises.js';
import { keepUp, oneAtATime, seenNow, withMoney } from './purse.js';
import { atMost, paysOf } from './real-money.js';
import { CANCELLED, cameUnits, isGone, isIn, isOurs, isToSend, termsOf, type PaymentRow } from './rows.js';
import { stir } from './shop-door.js';
import { backOf, iso, sellerSends } from './views.js';

const CENT = toUnits('0.01');
const over = (why: string) => new Refusal('get_paid.over', why);

async function mine(db: Db, who: Who, id: string): Promise<{ back: PaymentRow; pay: PaymentRow }> {
  const [back] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given::text = ${id} AND owner = ${who.id} AND kind = 'back'`;
  const [pay] = back?.back_of ? await db<PaymentRow[]>`SELECT * FROM payments WHERE id = ${back.back_of}` : [];
  if (!back || !pay) throw notFound();
  return { back, pay };
}

/** What can still go back. Whatever is signed counts until it is certain that it never goes. */
export async function leftOf(db: Db, pay: PaymentRow, except?: string): Promise<bigint> {
  const backs = await db<PaymentRow[]>`SELECT * FROM payments WHERE back_of = ${pay.id} AND kind = 'back'`;
  const counts = backs.filter((b) => b.id !== except && !isGone(b) && (b.signature !== null || b.seen !== null || b.how === 'card'));
  return cameUnits(pay) - sumOf(counts.map((b) => BigInt(b.units)));
}
export const more = (left: bigint) =>
  new Refusal(
    'get_paid.more_than_came',
    left > 0n ? `Only $${toAmount(left)} of this can still go back.` : 'All of this has gone back already.',
  );

/** Said before anything is counted: another try takes nothing of the founders' day and changes nothing. */
const cannotLeave = () =>
  new Refusal(
    'get_paid.refund_by_hand',
    'This money is in the wallet that the app made for you, and a refund can’t leave that one with real money yet. Nothing was sent, and trying again won’t help. To give it back, send it yourself from any wallet of yours, to the address on the receipt.',
  );
const changed = (left: bigint) => over(`Some of this has gone back already. $${toAmount(left)} can still go back.`);

/** To the wallet whose dollars paid, and never more than came from it. */
export async function createBack(
  app: App,
  who: Who,
  asked: { payment: string; id: string; amount: string; left: string },
): Promise<{ back: Back; toSign: ToSign[] }> {
  const me = await paidWallet(app, who);
  const [paid] = await app.sql<
    Pick<PaymentRow, 'to_wallet' | 'chain_id'>[]
  >`SELECT to_wallet, chain_id FROM payments WHERE id::text = ${asked.payment} AND owner = ${who.id} AND kind = 'pay'`;
  const from = paid?.to_wallet ? await refundsFrom(app, me, paid.to_wallet) : me.into;
  if (paid && app.gate.isReal && from === me.wallet) throw cannotLeave();
  const units = positive(asked.amount);
  const hash = hashOf(['back', asked.payment, units.toString()]);
  const known = async (db: Db) => {
    const [row] = await db<PaymentRow[]>`SELECT * FROM payments WHERE given = ${asked.id} AND owner = ${who.id}`;
    return madeBefore(row, hash);
  };
  const ownSend = sellerSends(app);
  if (!(await known(app.sql))) {
    // Said before they sign: a refund that their wallet can't send would only keep the money for nothing.
    if (ownSend) await paysFee(app, from);
    // Before the transaction: the founders' count has a connection of its own, and many at once would wait for each other for good.
    await app.gate.check({ id: ownId(who.id, asked.id), seller: from, units, chainId: paid?.chain_id ?? null });
    const ends = await app.gate.ends();
    await withMoney(app, from, async (tx, enough) => {
      const [pay] = await tx<PaymentRow[]>`SELECT * FROM payments WHERE id::text = ${asked.payment} AND owner = ${who.id} AND kind = 'pay'`;
      if (!pay) throw notFound();
      await oneAtATime(tx, `backs:${pay.member_id}`);
      if (await known(tx)) return;
      if (!isIn(pay)) throw over('This hasn’t arrived, so there is nothing to give back.');
      if (pay.how === 'card') throw over('This was paid by card. Give it back at your till.');
      if ([me.wallet, me.paid_into, from].some((own) => own !== null && (pay.from_wallet === own || pay.back_to === own)))
        throw over('This came from your own wallet.');
      await cameFromOutside(tx, pay);
      const left = await leftOf(tx, pay);
      if (units > left) throw more(left);
      if (toUnits(asked.left) !== left) throw changed(left);
      // A till counts its day in cents, so a sale in whole cents goes back in whole cents.
      const [sale] = await tx<{ units: string }[]>`SELECT units FROM offers WHERE id = ${pay.offer_id} AND kind = 'sale'`;
      if (sale && BigInt(sale.units) % CENT === 0n && units % CENT !== 0n && units !== left)
        throw new Refusal('get_paid.back_cents', 'A sale goes back in whole cents. Nothing was sent.');
      await enough(units);
      const id = ownId(who.id, asked.id);
      // Before the payment is there for good they sign it all the same. It stays here until then, and nobody is handed it (`sendBack`).
      const lasts = !ownSend ? DAY : pay.outcome === 'paid' ? READY : WAITS;
      const [last] = await tx<{ n: number }[]>`
        SELECT coalesce(max(n), 0)::int AS n FROM payments WHERE member_id = ${pay.member_id} AND kind = 'back'`;
      await tx`
        INSERT INTO payments (id, given, kind, member_id, offer_id, owner, back_of, n, from_wallet, to_wallet, units, valid_after, valid_before, own_send, nonce, request_hash, left_units)
        VALUES (${id}, ${asked.id}, 'back', ${pay.member_id}, ${pay.offer_id}, ${who.id}, ${pay.id}, ${(last?.n ?? 0) + 1}, ${from},
          ${pay.back_to ?? pay.from_wallet}, ${units.toString()}, 0, ${atMost(seenNow(app).time + lasts, ends)}, ${ownSend}, ${nonceOf(id)}, ${hash}, ${left.toString()})`;
      await stir(tx, pay.offer_id);
    });
  }
  const { back, pay } = await mine(app.sql, who, asked.id);
  const open = back.signature === null && back.dead_at === null && back.outcome === null && back.seen === null;
  // That a transfer was a sale only its seller says, so what goes back of it counts like any other payment out of this wallet.
  if (open) await app.gate.take([paysOf(back)]);
  if (open && back.from_wallet === me.wallet && pay.hand_tx === null) await app.promises?.goesBack(back, pay);
  return { back: await backOf(app, back, pay), toSign: open ? [{ id: back.id, typedData: app.network.payData(termsOf(back)) }] : [] };
}

export async function signBack(app: App, who: Who, { id, signatures }: { id: string; signatures: readonly Signed[] }): Promise<Back> {
  const { back } = await mine(app.sql, who, id);
  if (back.signature === null) {
    if (back.outcome !== null || back.dead_at !== null || back.valid_before <= seenNow(app).time)
      throw over('This took too long. Start again.');
    // Only the wallet that the app gave them is paid from elsewhere here too. What leaves one of their own, its owner alone has promised.
    const [me] = await app.sql<{ wallet: string | null }[]>`SELECT wallet FROM people WHERE user_id = ${who.id}`;
    const isOurs = back.from_wallet === me?.wallet;
    if (isOurs && app.gate.isReal) throw cannotLeave();
    await app.gate.take([paysOf(back)]);
    await notFrozen(app, [who.id]);
    const promises = isOurs ? app.promises : null;
    if (promises && !(await promises.hears())) throw unseen();
    let no: bigint | null = null;
    const good = await fitting([back], signatures, (p) => app.network.payData(termsOf(p)));
    await withMoney(app, termsOf(back).from, async (tx, enough) => {
      await oneAtATime(tx, `backs:${back.member_id}`);
      const now = await mine(tx, who, id);
      if (now.back.signature !== null) return;
      if (!isIn(now.pay)) throw over('This payment isn’t there any more, so there is nothing to give back.');
      await cameFromOutside(tx, now.pay);
      // Two of them can be open side by side. Only as much as came is ever signed.
      const left = await leftOf(tx, now.pay, back.id);
      if (BigInt(back.units) > left) throw more(left);
      // On another device they may have given some of it back meanwhile. What they decided on here was more than is left now.
      if (back.left_units !== null && left < BigInt(back.left_units)) throw changed(left);
      await enough(BigInt(back.units));
      // It is asked right away, for whoever waits here. The rounds ask only what got no answer, so that a no is said to them.
      no = promises === null ? null : await promises.next(tx);
      const done = await tx`
        UPDATE payments SET signature = ${good.get(back.id) ?? null}, signed_at = now(),
          by_user = ${isOurs ? who.id : null}, asks = ${no !== null}, take_no = ${no}, asked_units = ${no === null ? null : back.units}, no_code = NULL,
          sent_at = ${no === null ? null : tx`now()`}
        WHERE id = ${back.id} AND outcome IS NULL AND seen IS NULL RETURNING id`;
      if (done.length === 0) throw over('It changed at this very moment. Look at it again.');
    });
    if (no !== null) {
      await promises?.ask(no, true);
      const { back: after } = await mine(app.sql, who, id);
      const refusal = after.signature === null ? saidNo(after.no_code) : null;
      if (refusal !== null) throw refusal;
    }
  }
  const { back: now, pay } = await mine(app.sql, who, id);
  return backOf(app, now, pay);
}

/** The same for a refund, right before the seller's wallet sends it. However often this is asked, the token takes its number once. */
export async function sendBack(app: App, who: Who, id: string): Promise<{ back: Back; send: ToSend | null }> {
  const first = await mine(app.sql, who, id);
  const isEarly = first.back.asks && first.pay.outcome === 'paid' && (await app.promises?.isEarly(first.back.id)) === true;
  const { back, pay } = first.back.asks ? await mine(app.sql, who, id) : first;
  const said = async (send: ToSend | null) => {
    const now = await mine(app.sql, who, id);
    return { back: await backOf(app, now.back, now.pay), send };
  };
  // Our sender takes it there by itself, also where a page of before still asks for it.
  if (isIn(back) || isOurs(back)) return said(null);
  // A no that came while they waited has thrown the signature away.
  if (!isSigned(back)) throw (first.back.asks ? saidNo(back.no_code) : null) ?? over('There is nothing to send here.');
  if (!isToSend(back) || isGone(pay)) throw over('This refund is over. Nothing was sent. Start it again.');
  // Once it is handed out nobody can hold it back. If the network then took the payment away, the shop would have given its own money.
  if (pay.outcome !== 'paid') throw early();
  // Signed, and there is no yes yet that this money is free. Where the last answer was a no that can still change, they read which one.
  if (back.asks) throw (back.problem === null ? null : saidNo(back.no_code)) ?? (isEarly ? early() : unseen());
  await notFrozen(app, [who.id]);
  // Whoever got into an account may have signed it. What was signed before a freeze ended never goes afterwards.
  const pause = await app.freeze.paused(who.id).catch(() => {
    throw unseen();
  });
  if (isOverdue(pause, back.signed_at ?? back.created_at)) {
    await app.sql`UPDATE payments SET dead_at = now(), was_sent = true, no_code = 'money.frozen' WHERE id = ${back.id} AND outcome IS NULL AND seen IS NULL`;
    throw over('Your account was frozen after you approved this refund, so it isn’t sent. Start it again in a few minutes.');
  }
  await keepUp(app);
  if (back.valid_before < seenNow(app).time + AT_LEAST)
    throw over('The time to send this refund is over. Nothing was sent. You can start it again in a few minutes.');
  await paysFee(app, termsOf(back).from);
  return said(
    await lastLook(app, back, {
      short: 'Your wallet has less than this refund. Nothing was sent.',
      cannot: 'These dollars don’t take a refund from this kind of wallet. Nothing was sent.',
    }),
  );
}

/** More than these are never named at once. The next ones come as soon as the first have left. */
const MOST_WAITING = 50;
/** What they signed and their wallet hasn't sent. What we send ourselves needs nobody, so it isn't here. Once handed to their wallet it is being sent for a minute. */
export async function waitingBacks(app: App, who: Who): Promise<BackWaits[]> {
  const rows = await app.sql<(PaymentRow & { code: string; is_final: boolean })[]>`
    SELECT b.*, o.code, pay.outcome IS NOT NULL AS is_final FROM payments b JOIN payments pay ON pay.id = b.back_of JOIN offers o ON o.id = b.offer_id
    WHERE b.owner = ${who.id} AND b.kind = 'back' AND b.own_send AND b.signature IS NOT NULL AND b.outcome IS NULL AND b.seen IS NULL
      AND b.dead_at IS NULL AND b.valid_before > ${seenNow(app).time} AND NOT (b.was_sent AND b.sent_at > now() - interval '1 minute')
    ORDER BY b.valid_before, b.id LIMIT ${MOST_WAITING}`;
  return rows.filter(isToSend).map((b) => ({
    back: b.given ?? b.id,
    payment: b.back_of ?? b.id,
    code: b.code,
    amount: toAmount(BigInt(b.units)),
    until: iso(b.valid_before),
    final: b.is_final,
    from: termsOf(b).from,
  }));
}

/**
 * Until the payment is there for good nobody was handed what they signed, so it is thrown away here and the money is theirs again at once. The payment is
 * locked first: from the moment it is final `svc-money` is asked and the refund can leave, and then it is too late.
 */
export async function cancelBack(app: App, who: Who, id: string): Promise<Back> {
  const { back, pay } = await mine(app.sql, who, id);
  await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `backs:${back.member_id}`);
    const [now] = await tx<Pick<PaymentRow, 'outcome'>[]>`SELECT outcome FROM payments WHERE id = ${pay.id} FOR UPDATE`;
    // Pressed twice, or on two devices.
    if ((await mine(tx, who, id)).back.no_code === CANCELLED) return;
    const [gone] =
      now?.outcome === 'paid'
        ? []
        : await tx`
            UPDATE payments SET dead_at = now(), no_code = ${CANCELLED}, signature = NULL, asks = false, take_no = NULL, asked_units = NULL, problem = NULL
            WHERE id = ${back.id} AND NOT was_sent AND promise_no IS NULL AND dead_at IS NULL AND outcome IS NULL AND seen IS NULL RETURNING id`;
    if (!gone) throw over('This refund can’t be cancelled any more. Look at the sale again.');
    await stir(tx, back.offer_id);
  });
  const now = await mine(app.sql, who, id);
  return backOf(app, now.back, now.pay);
}
