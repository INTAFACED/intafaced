import { WALLET_CARD_BUY, walletCardSaleWords, type Page } from '@intafaced/get-paid-contract';
import { SPEND_SIGN, SPEND_WORDS, amountSchema } from '@intafaced/personal-pay-contract';
import {
  CARD_CONFIRM_COUNT,
  CARD_CONFIRM_TOTAL,
  cardConfirmationTypedData,
  cardPaymentTypedData,
  payOnceAddress,
  purposeOf,
  spendId,
  spendTypedData,
  walletCardProof,
} from '@intafaced/personal-pay-vault';
import { getAddress, parseUnits } from 'viem';
import type { WalletCardView } from '../../../plug/rooms/card.ts';
import type { TillCards, TillChoice } from '../../../plug/rooms/till.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { byOwner, cardSignature, checkCard, readWalletCard, type CardDeps } from './wallet.ts';

const units = (amount: string) => parseUnits(amountSchema.parse(amount), 6);
const changed = () => new Error('The card or the sale changed. Check both again before paying.');
const needsOwner = (c: NonNullable<WalletCardView['current']>, amount: bigint) =>
  c.withoutPin >= CARD_CONFIRM_COUNT || units(c.sinceConfirmation) + amount > CARD_CONFIRM_TOTAL;

function overLimit(card: NonNullable<WalletCardView['current']>, amount: bigint): TillChoice['limit'] {
  if (amount > units(card.perPayment)) return 'This costs more than your limit per purchase.';
  if (amount + units(card.spent) > units(card.perDay)) return 'This would take you over your daily card limit.';
  return null;
}

export async function walletChoice(deps: CheckoutDeps, amount: string) {
  const view = await readWalletCard(deps);
  const c = view.current;
  if (!c) return null;
  return {
    id: view.cardId,
    tail: view.cardId.slice(-4).toUpperCase(),
    wallet: true as const,
    version: c.version,
    frozen: c.frozen,
    limit: overLimit(c, units(amount)),
    confirm: needsOwner(c, units(amount)),
  };
}

type WalletChoice = NonNullable<Awaited<ReturnType<TillCards['offer']>>>;
type Outcome = 'taken' | 'declined' | 'unanswered';

/** Build what the token signs here, from the reviewed sale. Even the merchant is checked
 * against the page that was open when the person pressed. Never sign server-supplied bytes. */
export async function payWithCard(deps: CardDeps, page: Page, choice: WalletChoice, confirmed: boolean): Promise<Outcome> {
  const check = byOwner(deps);
  const result = await deps.alone(check().toLowerCase(), async (): Promise<Outcome> => {
    const view = await readWalletCard(deps);
    const { owner, chainId, guard } = checkCard(view, check());
    const card = view.current;
    if (
      !card ||
      view.pending ||
      view.cardId !== choice.id ||
      page.kind !== 'sale' ||
      page.network.chainId !== chainId ||
      getAddress(page.network.token) !== getAddress(view.token)
    )
      throw changed();
    if (card.frozen) throw new Error('Your wallet card is frozen. Unfreeze it in Card before paying.');
    if (card.version !== choice.version) throw changed();
    const amount = units(page.amount);
    const limit = overLimit(card, amount);
    if (limit) throw new Error(limit);
    if (needsOwner(card, amount) && !confirmed) throw new Error('Confirm this purchase again before paying.');
    const partner = getAddress(page.leader.wallet);
    const sale = await deps
      .api()
      .scopedRest('get-paid', WALLET_CARD_BUY.path.replace(':code', encodeURIComponent(page.code)), WALLET_CARD_BUY.output, {
        method: 'POST',
        body: { amount: page.amount, partner, version: card.version },
      });
    check();
    if (!sale.ok) {
      if (sale.code === 'get_paid.shut' || sale.code === 'get_paid.frozen' || sale.code === 'get_paid.yourself')
        throw new Error(sale.message);
      return 'unanswered';
    }
    if (sale.data.state !== 'ready') return 'taken';
    const id = sale.data.id;
    const answer = await deps.api().scopedRest('people-pay', SPEND_WORDS.path.replace(':id', id), SPEND_WORDS.output, { method: 'POST' });
    check();
    if (!answer.ok) return 'unanswered';
    const { spend, toSign } = answer.data;
    if (spend.state === 'missed' || spend.state === 'returned') return 'declined';
    if (spend.state !== 'to_sign') return 'taken';
    const data = toSign[0]?.typedData;
    const agreed = walletCardSaleWords(page, partner);
    if (
      !data ||
      toSign.length !== 1 ||
      toSign[0]?.id !== id ||
      spend.id !== id ||
      spend.way !== 'card' ||
      units(spend.amount) !== amount ||
      spend.agreed !== agreed ||
      !spend.signBefore ||
      spend.until !== null
    )
      throw changed();
    const deadline = BigInt(Math.floor(Date.parse(spend.signBefore) / 1000));
    if (
      deadline <= BigInt(view.time) ||
      deadline > BigInt(view.time) + 240n ||
      (page.dueAt && Date.parse(spend.signBefore) > Date.parse(page.dueAt))
    )
      throw changed();
    const token = getAddress(view.token);
    const pay = payOnceAddress(token);
    const terms = { payer: owner, partner, guard, amount, ours: 0n, purpose: purposeOf(id, agreed), until: 0n };
    const paymentId = spendId({ chainId, pay }, terms);
    if (
      data.domain.chainId !== chainId ||
      getAddress(data.domain.verifyingContract) !== token ||
      data.message.nonce !== paymentId ||
      data.message.validBefore !== String(deadline) ||
      data.message.value !== String(amount)
    )
      throw changed();
    const instruction = { cardId: view.cardId as `0x${string}`, version: BigInt(card.version), paymentId, to: partner, amount, deadline };
    const at = { chainId, guard };
    const signed = await cardSignature(deps, check, cardPaymentTypedData(at, instruction));
    const second = confirmed ? await cardSignature(deps, check, cardConfirmationTypedData(at, instruction)) : undefined;
    const proof = walletCardProof(instruction, signed, second);
    const signature = await cardSignature(
      deps,
      check,
      spendTypedData({ ...data.domain, verifyingContract: token }, pay, { terms, validBefore: deadline }),
    );
    check();
    const paid = await deps
      .api()
      .scopedRest('people-pay', SPEND_SIGN.path.replace(':id', id), SPEND_SIGN.output, { method: 'POST', body: { signature, proof } })
      .catch(() => null);
    check();
    if (!paid?.ok) {
      if (
        paid &&
        ['personal_pay.frozen', 'personal_pay.over_day', 'personal_pay.not_enough', 'personal_pay.wallet_off'].includes(paid.code ?? '')
      )
        throw new Error(paid.message);
      return 'unanswered';
    }
    if (paid.data.no || paid.data.state === 'missed' || paid.data.state === 'returned') return 'declined';
    return 'taken';
  });
  if (!result) throw new Error('Finish the other request in your wallet first.');
  check();
  deps.again(`next-get-paid:${deps.userId.read()}:morning`, `next-get-paid::page:${page.code}`, 'card');
  deps.moved();
  return result.done;
}
