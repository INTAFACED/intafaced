import { Refusal } from '@intafaced/feature-kit';
import { walletCardSaleWords, type WALLET_CARD_BUY } from '@intafaced/get-paid-contract';
import { WAYS } from '@intafaced/money-contract/ways';
import {
  WALLET_CARD_ABI,
  WALLET_CARD_SLOT,
  payOnceAddress,
  purposeOf,
  spendId,
  walletCardAddress,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { isAddressEqual, getAddress, type Address } from 'viem';
import type { z } from 'zod';
import type { App } from './app.js';
import { shutNow, SHUT } from './buys.js';
import { transact } from './db.js';
import { hashOf, idFrom, newCode } from './ids.js';
import { toAmount, toUnits } from './money.js';
import { positive } from './offers.js';
import { buyerOf, notFrozen, walletOf, type Who } from './people.js';
import { oneAtATime, seenNow } from './purse.js';
import type { OfferRow, PaymentRow } from './rows.js';

const shut = (why: string) => new Refusal('get_paid.shut', why);
const unavailable = () => new Refusal('get_paid.network_unseen', 'Check the sale again. The wallet payment hasn’t been confirmed.');
const elsewhere = () => shut('The sale has changed. Open it again.');
type Asked = z.output<(typeof WALLET_CARD_BUY)['input']>;

function payment(app: App, offer: OfferRow, id: string, payer: Address, end: bigint) {
  const { chainId, token } = app.network.at;
  const pay = payOnceAddress(token);
  const guard = walletCardAddress(pay);
  const amount = toAmount(BigInt(offer.units));
  const partner = offer.to_wallet;
  const agreed = walletCardSaleWords({ ...offer, amount }, partner);
  const nonce = spendId(
    { chainId, pay },
    { payer, partner, guard, amount: BigInt(offer.units), ours: 0n, purpose: purposeOf(id, agreed), until: 0n },
  );
  return {
    nonce,
    pay,
    chainId,
    request: {
      id,
      way: 'card' as const,
      payee: offer.shop || offer.title,
      title: offer.title,
      partner,
      payer,
      guard,
      amount,
      agreed,
      ours: '0',
      openFor: 0,
      signWithin: 600,
      signBefore: new Date(Number(end) * 1000).toISOString(),
    },
  };
}

/** Take the very same turn as a direct wallet sale and an issuer card. Write the
 * exact token nonce and a hard deadline BEFORE opening the offer. A crash on either
 * side of that call can therefore be settled by the ordinary token watcher. */
export async function walletCardSale(app: App, who: Who, code: string, asked: Asked) {
  const { spends, network } = app;
  if (!spends || !app.practice) throw shut('Wallet card payments aren’t open here.');
  const units = positive(asked.amount);
  if (units > toUnits(WAYS.card.most)) throw shut('This costs more than a wallet card can pay.');
  const { wallet } = await walletOf(app, who, true);
  const [sale] = await app.sql<OfferRow[]>`SELECT * FROM offers WHERE code=${code} AND kind='sale'`;
  if (!sale) throw new Refusal('get_paid.not_found', 'There is no such sale.');
  if (sale.owner === who.id || isAddressEqual(sale.to_wallet, wallet)) throw new Refusal('get_paid.yourself', 'This is your own sale.');
  if (sale.to_wallet !== asked.partner.toLowerCase() || BigInt(sale.units) !== units) throw elsewhere();
  await notFrozen(app, [who.id]);
  const { hash } = seenNow(app);
  const policy = await network.client
    .readContract({
      address: walletCardAddress(payOnceAddress(network.at.token)),
      abi: WALLET_CARD_ABI,
      functionName: 'read',
      args: [walletCardId(wallet, WALLET_CARD_SLOT)],
      blockHash: hash,
    })
    .catch(() => {
      throw unavailable();
    });
  const buyer = buyerOf(who);
  const kept = await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `offer:${sale.id}`);
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id=${sale.id}`;
    if (!offer || offer.request_hash !== sale.request_hash || offer.to_wallet !== sale.to_wallet || BigInt(offer.units) !== units)
      throw elsewhere();
    const prior = await tx<PaymentRow[]>`
      SELECT p.* FROM payments p JOIN members m ON m.id=p.member_id
      WHERE p.wallet_card AND p.offer_id=${offer.id} AND m.user_id=${who.id} ORDER BY p.created_at DESC`;
    const old = prior[0];
    const { time } = seenNow(app);
    if (old && (old.outcome === null || old.outcome === 'paid')) {
      if (old.from_wallet !== wallet) throw elsewhere();
      if (old.outcome === 'paid') return { state: 'paid' as const, id: old.id };
      if (old.seen || old.valid_before <= time) return { state: 'checking' as const, id: old.id };
      return { state: 'ready' as const, ...payment(app, offer, old.id, wallet, old.valid_before) };
    }
    const why = await shutNow(app, tx, offer);
    if (why !== null) throw shut(SHUT[why]);
    if (policy.frozen) throw shut('This card is frozen. Unfreeze it in Card before paying.');
    if (policy.version !== BigInt(asked.version)) throw shut('Your card changed. Open it again.');
    if (units > policy.perPayment || units + policy.spent > policy.perDay) throw shut('This exceeds your card limit.');
    const limit = time + 180n;
    const due = offer.due_at ? BigInt(Math.floor(offer.due_at.getTime() / 1000)) : limit;
    const end = due < limit ? due : limit;
    if (end <= time) throw shut('This code has expired.');
    const member = idFrom(offer.id, `wallet-card:${who.id}:${prior.length}`);
    const id = idFrom(member, 1);
    const details = payment(app, offer, id, wallet, end);
    const request = hashOf([details.nonce, end.toString()]);
    await tx`
      INSERT INTO members(id,given,offer_id,buyer,user_id,wallet,name,door,request_hash)
      VALUES(${member},${member},${offer.id},${buyer.of},${who.id},${wallet},'Wallet card',${newCode()},${request})`;
    await tx`
      INSERT INTO payments(id,kind,member_id,offer_id,owner,n,units,from_wallet,to_wallet,valid_after,valid_before,nonce,
        request_hash,wallet_card,agreed,signed_at)
      VALUES(${id},'pay',${member},${offer.id},${offer.owner},1,${offer.units},${wallet},${offer.to_wallet},0,${end},
        ${details.nonce},${request},true,true,now())`;
    return { state: 'ready' as const, ...details };
  });
  if (kept.state !== 'ready') return kept;
  const { request, pay, chainId, nonce } = kept;
  await app.gate.check({ id: request.id, seller: request.partner, units });
  const there = await spends.offer({ ...request, userId: who.id }).catch(() => {
    throw unavailable();
  });
  if (
    there.chainId !== chainId ||
    !isAddressEqual(pay, getAddress(there.contract)) ||
    there.payment !== nonce ||
    there.payer?.toLowerCase() !== wallet ||
    there.partner.toLowerCase() !== sale.to_wallet ||
    toUnits(there.spend.amount) !== units ||
    there.spend.agreed !== request.agreed ||
    there.spend.signBefore !== request.signBefore
  )
    throw unavailable();
  return { state: 'ready' as const, id: request.id };
}
