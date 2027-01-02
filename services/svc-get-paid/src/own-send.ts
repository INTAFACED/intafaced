/**
 * Whoever pays sends it themselves. They sign the same exact payment as ever, and then their own wallet hands it to the token and pays the network's fee. So
 * no key of ours is needed for it, and the token takes its number once: however often they press, it is paid once. Their signature keeps the sale for them
 * until its time is over, so a second wallet reads that somebody is paying.
 *
 * What goes back goes the same way, out of the seller's own wallet: signed for exactly that amount to exactly the wallet that paid, and sent by them.
 */
import { Refusal } from '@intafaced/feature-kit';
import type { Purchase, ToSend } from '@intafaced/get-paid-contract';
import type { Address } from 'viem';
import type { App } from './app.js';
import { notShut, SHUT, whole } from './buys.js';
import { notStopped, type Buyer } from './people.js';
import { unseen } from './promises.js';
import { keepUp, seenNow } from './purse.js';
import { FEE_GAS } from './network.js';
import { isOnlyOnce, isSold, isToSend, termsOf, wholes, type PaymentRow, notOnlyOpened } from './rows.js';
import { purchaseOf } from './views.js';

/** A wallet, its owner and the network need so many seconds. What is nearly over isn't begun: it would only cost them the fee. */
export const AT_LEAST = 45n;
const over = (why: string) => new Refusal('get_paid.over', why);
type Signed = PaymentRow & { readonly signature: NonNullable<PaymentRow['signature']> };
export const isSigned = (p: PaymentRow): p is Signed => p.own_send && p.signature !== null;

/** Whoever only ever took dollars has no coins for the fee. On a practice network they get some. */
export async function paysFee({ network, practice }: App, wallet: Address): Promise<void> {
  const unread = (): never => {
    throw unseen();
  };
  if (practice !== null) return practice.coins(wallet).catch(unread);
  const [coins, each] = await Promise.all([network.client.getBalance({ address: wallet }), network.client.getGasPrice()]).catch(unread);
  if (coins < each * FEE_GAS)
    throw new Refusal(
      'get_paid.no_fee',
      `Your wallet sends the refund and pays the network fee, usually less than a cent. It has no ETH for that. Add a little ETH on ${network.at.name} and try again. Nothing was sent.`,
    );
}
/** The newest block and the token itself say whether it can go. Null: it is there already, and our next round sees it. */
export async function lastLook(
  { network, gate, sql }: App,
  pay: Signed,
  says: { readonly short: string; readonly cannot: string },
): Promise<ToSend | null> {
  const terms = termsOf(pay);
  const data = network.payCall(terms, pay.signature);
  const look = await network
    .newest()
    .then(async ({ hash }) => ({ unused: await network.isUnused(terms, hash), has: await network.balance(terms.from, hash) }))
    .catch(() => {
      throw unseen();
    });
  if (!look.unused) return null;
  if (look.has < terms.units) throw new Refusal('get_paid.not_enough', says.short);
  const passes = await network.passes(terms.from, data).catch(() => {
    throw unseen();
  });
  if (!passes) throw new Refusal('get_paid.wallet_cannot', says.cannot);
  // The founders name the sellers, also for what goes back.
  await gate.take({ id: pay.id, seller: pay.kind === 'back' ? terms.from : terms.to, units: terms.units });
  // From here on it can arrive. One that was given up in this very moment, or whose seller has just changed wallets or paused, is never handed out.
  const [out] = await sql`
    UPDATE payments SET sent_at = now(), was_sent = true WHERE id = ${pay.id} AND outcome IS NULL AND dead_at IS NULL AND signature IS NOT NULL
      AND (kind <> 'pay' OR EXISTS (SELECT 1 FROM offers o JOIN people s ON s.user_id = o.owner WHERE o.id = offer_id AND o.moved_at IS NULL AND s.paused_at IS NULL))
    RETURNING id`;
  if (!out) throw over('It changed at this very moment. Look at it again. Nothing was sent.');
  return { payment: pay.id, chainId: network.at.chainId, to: network.at.token, data };
}

/** The last look, right before their wallet opens. Null: there is nothing to send, because it is there already. */
export async function toSend(app: App, buyer: Buyer, id: string): Promise<{ purchase: Purchase; send: ToSend | null }> {
  const now = await whole(app, buyer, id);
  const pay = now.payments.find(isSigned);
  const said = async (send: ToSend | null) => ({ purchase: await purchaseOf(app, send ? await whole(app, buyer, id) : now), send });
  if (pay === undefined) throw over('There is nothing to send here.');
  if (pay.outcome === 'paid' || pay.seen === 'paid') return said(null);
  if (now.offer.state === 'ended' || now.member.stop_asked_at !== null || !isToSend(pay)) throw over('This one is over. Nothing was sent.');
  await notShut(app.sql, now);
  // Whoever pays here may have no account, so nobody else asks it for them.
  await notStopped(app);
  await keepUp(app);
  if (pay.valid_before < seenNow(app).time + AT_LEAST) throw over('The time to send this is over. Open the link again. Nothing was sent.');
  // Ours is the only one that can have been signed here. Whatever came first all the same, this one would be the second.
  if (isOnlyOnce(now.offer)) {
    const others = await wholes(
      app.sql,
      app.sql`m.offer_id = ${now.offer.id} AND m.id <> ${now.member.id} AND ${notOnlyOpened(app.sql)}`,
      500,
    );
    if (others.some((w) => w.payments.some(isSold))) throw over(SHUT.paid);
  }
  return said(
    await lastLook(app, pay, {
      short: 'Your wallet has less than this costs. Nothing was sent.',
      cannot: 'These dollars don’t take payments from this kind of wallet. Pay from another one. Nothing was sent.',
    }),
  );
}
