/**
 * Whoever pays sends it themselves. They sign the same exact payment as ever, and then their own wallet hands it to the token and pays the network's fee. So
 * no key of ours is needed for it, and the token takes its number once: however often they press, it is paid once. Their signature keeps the sale for them
 * until its time is over, so a second wallet reads that somebody is paying.
 */
import { Refusal } from '@intafaced/feature-kit';
import type { Purchase, ToSend } from '@intafaced/get-paid-contract';
import type { App } from './app.js';
import { SHUT, whole } from './buys.js';
import type { Buyer } from './people.js';
import { unseen } from './promises.js';
import { keepUp, seenNow } from './purse.js';
import { isOnlyOnce, isSold, isToSend, termsOf, wholes, type PaymentRow } from './rows.js';
import { purchaseOf } from './views.js';

/** A wallet, its owner and the network need so many seconds. What is nearly over isn't begun: it would only cost them the fee. */
const AT_LEAST = 45n;
const over = (why: string) => new Refusal('get_paid.over', why);

/** The last look, right before their wallet opens. Null: there is nothing to send, because it is there already. */
export async function toSend(app: App, buyer: Buyer, id: string): Promise<{ purchase: Purchase; send: ToSend | null }> {
  const now = await whole(app, buyer, id);
  const pay = now.payments.find(
    (p): p is PaymentRow & { signature: NonNullable<PaymentRow['signature']> } => p.own_send && p.signature !== null,
  );
  const nothing = async () => ({ purchase: await purchaseOf(app, now), send: null });
  if (pay === undefined) throw over('There is nothing to send here.');
  if (pay.outcome === 'paid' || pay.seen === 'paid') return nothing();
  if (now.offer.state === 'ended' || now.member.stop_asked_at !== null || !isToSend(pay)) throw over('This one is over. Nothing was sent.');
  await keepUp(app);
  const { time } = seenNow(app);
  if (pay.valid_before < time + AT_LEAST) throw over('The time to send this is over. Open the link again. Nothing was sent.');
  // Ours is the only one that can have been signed here. Whatever came first all the same, this one would be the second.
  if (isOnlyOnce(now.offer)) {
    const others = await wholes(app.sql, app.sql`m.offer_id = ${now.offer.id} AND m.id <> ${now.member.id}`, 500);
    if (others.some((w) => w.payments.some(isSold))) throw over(SHUT.paid);
  }
  const terms = termsOf(pay);
  const { network } = app;
  const data = network.payCall(terms, pay.signature);
  const look = await network
    .newest()
    .then(async ({ hash }) => ({ unused: await network.isUnused(terms, hash), has: await network.balance(terms.from, hash) }))
    .catch(() => {
      throw unseen();
    });
  // It is in the newest block, and our next round sees it.
  if (!look.unused) return nothing();
  if (look.has < terms.units) throw new Refusal('get_paid.not_enough', 'Your wallet has less than this costs. Nothing was sent.');
  const passes = await network.passes(terms.from, data).catch(() => {
    throw unseen();
  });
  if (!passes)
    throw new Refusal(
      'get_paid.wallet_cannot',
      'These dollars don’t take payments from this kind of wallet. Pay from another one. Nothing was sent.',
    );
  await app.gate.take({ id: pay.id, seller: now.offer.to_wallet, units: terms.units });
  await app.sql`UPDATE payments SET sent_at = now() WHERE id = ${pay.id} AND outcome IS NULL`;
  return {
    purchase: await purchaseOf(app, await whole(app, buyer, id)),
    send: { payment: pay.id, chainId: network.at.chainId, to: network.at.token, data },
  };
}
