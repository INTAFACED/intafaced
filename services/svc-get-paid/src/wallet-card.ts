import { hexOf, lowerHex, Refusal } from '@intafaced/feature-kit';
import { walletCardSaleWords, type WALLET_CARD_BUY } from '@intafaced/get-paid-contract';
import { WAYS } from '@intafaced/money-contract/ways';
import { SpendNo } from '@intafaced/personal-pay-contract/spend-door';
import {
  MORE_CARDS_ABI,
  WALLET_CARD_ABI,
  WALLET_CARD_SLOT,
  moreCardsAddress,
  payOnceAddress,
  purposeOf,
  spendId,
  walletCardAddress,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { isAddressEqual, getAddress, type Address, type Hex } from 'viem';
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

/** `card` is one of those beside the everyday one. A try again is always the payment that was reserved, with the card it was reserved for. */
function payment(
  app: App,
  offer: OfferRow,
  seller: string | null,
  { id, payer, end, card, owner }: { id: string; payer: Address; end: bigint; card: Hex | null; owner: Address | null },
) {
  const { chainId, token } = app.network.at;
  const pay = payOnceAddress(token);
  const guard = (card === null ? walletCardAddress : moreCardsAddress)(pay);
  const amount = toAmount(BigInt(offer.units));
  const partner = offer.to_wallet;
  const agreed = walletCardSaleWords({ ...offer, amount }, partner);
  // With a card of somebody else the contract of these cards pays, and never whoever holds it.
  const from = owner === null ? payer : lowerHex(guard);
  const nonce = spendId(
    { chainId, pay },
    { payer: from, partner, guard, amount: BigInt(offer.units), ours: 0n, purpose: purposeOf(id, agreed), until: 0n },
  );
  return {
    nonce,
    from,
    pay,
    chainId,
    request: {
      id,
      way: 'card' as const,
      payee: offer.shop || (seller === null ? offer.title : `@${seller}`),
      title: offer.title,
      partner,
      payer,
      guard,
      ...(card === null ? {} : { card }),
      amount,
      agreed,
      ours: '0',
      openFor: 0,
      signWithin: 600,
      signBefore: new Date(Number(end) * 1000).toISOString(),
    },
  };
}

/** `why`: this card can't pay this, as it stands on the network. Null: it can. `owner`: whose dollars it pays with, where that is somebody else. */
interface Judged {
  readonly why: string | null;
  readonly owner: Address | null;
}
async function judge(
  { network }: App,
  asked: { card: Hex | null; wallet: Address; partner: Address; units: bigint; version: bigint; ask: boolean; blockHash: Hex },
): Promise<Judged> {
  const pay = payOnceAddress(network.at.token);
  const { card, wallet, units, version, blockHash } = asked;
  const own = (why: string | null): Judged => ({ why, owner: null });
  const unread = () => {
    throw unavailable();
  };
  if (card !== null) {
    const one = await network.client
      .readContract({ address: moreCardsAddress(pay), abi: MORE_CARDS_ABI, functionName: 'read', args: [card], blockHash })
      .catch(unread);
    // Whose it is isn't said.
    if (!isAddressEqual(one.holder, wallet)) return own('There is no such card of yours.');
    const owner = isAddressEqual(one.owner, wallet) ? null : lowerHex(one.owner);
    const said = (why: string | null): Judged => ({ why, owner });
    if (one.over) return said('This card is over. Choose another one.');
    if (one.version !== version) return said('Your card changed. Open it again.');
    if (owner === null) return said(units > one.limit ? 'This exceeds your card limit.' : null);
    if (isAddressEqual(one.owner, asked.partner)) return said('This sale belongs to the card’s owner. Choose another way to pay.');
    return said(!asked.ask && units + one.spent > one.limit ? 'This is more than the card pays now. Ask its owner.' : null);
  }
  const policy = await network.client
    .readContract({
      address: walletCardAddress(pay),
      abi: WALLET_CARD_ABI,
      functionName: 'read',
      args: [walletCardId(wallet, WALLET_CARD_SLOT)],
      blockHash,
    })
    .catch(unread);
  if (policy.frozen) return own('This card is frozen. Unfreeze it in Card before paying.');
  if (policy.version !== version) return own('Your card changed. Open it again.');
  return own(units > policy.perPayment || units + policy.spent > policy.perDay ? 'This exceeds your card limit.' : null);
}

/** Take the very same turn as a direct wallet sale and an issuer card. Write the
 * exact token nonce and a hard deadline BEFORE opening the offer. A crash on either
 * side of that call can therefore be settled by the ordinary token watcher. */
export async function walletCardSale(app: App, who: Who, code: string, asked: Asked) {
  const { spends } = app;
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
  const card = asked.card === undefined ? null : hexOf(asked.card);
  const { why, owner } = await judge(app, {
    ...{ card, wallet, partner: sale.to_wallet, units, blockHash: hash },
    version: BigInt(asked.version),
    ask: asked.ask === true,
  });
  // Whoever is asked for this payment reads to whom it goes, and not only what it is for.
  const [theirs] = await app.sql<{ handle: string | null }[]>`SELECT handle FROM people WHERE user_id = ${sale.owner}`;
  const seller = theirs?.handle ?? null;
  const buyer = buyerOf(who);
  const kept = await transact(app.sql, async (tx) => {
    await oneAtATime(tx, `offer:${sale.id}`);
    const [offer] = await tx<OfferRow[]>`SELECT * FROM offers WHERE id=${sale.id}`;
    if (!offer || offer.request_hash !== sale.request_hash || offer.to_wallet !== sale.to_wallet || BigInt(offer.units) !== units)
      throw elsewhere();
    const prior = await tx<(PaymentRow & { readonly signer: Address })[]>`
      SELECT p.*, m.wallet AS signer FROM payments p JOIN members m ON m.id=p.member_id
      WHERE p.wallet_card AND p.offer_id=${offer.id} AND m.user_id=${who.id} ORDER BY p.created_at DESC`;
    const old = prior[0];
    const { time } = seenNow(app);
    if (old && (old.outcome === null || old.outcome === 'paid')) {
      if (old.signer !== wallet) throw elsewhere();
      if (old.outcome === 'paid') return { state: 'paid' as const, id: old.id };
      if (old.seen || old.valid_before <= time) return { state: 'checking' as const, id: old.id };
      // Its number, its card and its end were written down. Another card never takes them over.
      if (old.card !== card) throw shut('You started paying this with another card. Finish with that one, or wait five minutes.');
      return { state: 'ready' as const, ...payment(app, offer, seller, { id: old.id, payer: wallet, end: old.valid_before, card, owner }) };
    }
    const closed = await shutNow(app, tx, offer);
    if (closed !== null) throw shut(SHUT[closed]);
    if (why !== null) throw shut(why);
    if (card !== null && owner === null) {
      // For one purchase, also when two tills ask at the same moment. The contract would undo the second one. Here nobody signs it.
      await oneAtATime(tx, `card:${card}`);
      const [other] = await tx`SELECT 1 FROM payments WHERE card=${card} AND (outcome IS NULL OR outcome='paid')`;
      if (other) throw shut('This card is paying something else already, or has paid. Choose another one.');
    }
    // Somebody who is asked has to find their phone first.
    const limit = time + (owner !== null && asked.ask === true ? 300n : 180n);
    const due = offer.due_at ? BigInt(Math.floor(offer.due_at.getTime() / 1000)) : limit;
    const end = due < limit ? due : limit;
    if (end <= time) throw shut('This code has expired.');
    const member = idFrom(offer.id, `wallet-card:${who.id}:${prior.length}`);
    const id = idFrom(member, 1);
    const details = payment(app, offer, seller, { id, payer: wallet, end, card, owner });
    const request = hashOf([details.nonce, end.toString()]);
    await tx`
      INSERT INTO members(id,given,offer_id,buyer,user_id,wallet,name,door,request_hash)
      VALUES(${member},${member},${offer.id},${buyer.of},${who.id},${wallet},'Wallet card',${newCode()},${request})`;
    await tx`
      INSERT INTO payments(id,kind,member_id,offer_id,owner,n,units,from_wallet,to_wallet,valid_after,valid_before,nonce,
        request_hash,wallet_card,card,back_to,agreed,signed_at)
      VALUES(${id},'pay',${member},${offer.id},${offer.owner},1,${offer.units},${details.from},${offer.to_wallet},0,${end},
        ${details.nonce},${request},true,${card},${owner},true,now())`;
    return { state: 'ready' as const, ...details };
  });
  if (kept.state !== 'ready') return kept;
  const { request, pay, chainId, nonce } = kept;
  await app.gate.take([
    { id: request.id, seller: request.partner, units, before: BigInt(Date.parse(request.signBefore)) / 1000n, chainId },
  ]);
  const there = await spends.offer({ ...request, userId: who.id }).catch(async (err: unknown) => {
    // A shared card that was ended since it was judged: it never pays again, and this was never offered to anybody. So it is a no, and not an open question.
    if (request.card !== undefined && owner !== null && err instanceof SpendNo && err.code === 'personal_pay.card_over') {
      await app.sql`UPDATE payments SET declined_at = now() WHERE id = ${request.id} AND declined_at IS NULL AND outcome IS NULL AND seen IS NULL`;
      throw shut('This card is over. Choose another one.');
    }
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
