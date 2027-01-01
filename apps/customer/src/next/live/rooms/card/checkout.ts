import { WALLET_CARD_BUY, walletCardSaleWords, type Page } from '@intafaced/get-paid-contract';
import { SPEND_READ, SPEND_SIGN, SPEND_WORDS, amountSchema } from '@intafaced/personal-pay-contract';
import {
  CARD_CONFIRM_COUNT,
  CARD_CONFIRM_TOTAL,
  cardConfirmationTypedData,
  cardPaymentTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  payOnceAddress,
  purposeOf,
  spendId,
  spendTypedData,
  walletCardProof,
} from '@intafaced/personal-pay-vault';
import { getAddress, parseUnits, type Address, type Hex } from 'viem';
import type { WalletCardView } from '../../../plug/rooms/card.ts';
import type { OwnerSays, TillChoice } from '../../../plug/rooms/till.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { checkCards, readCards } from './more.ts';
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

type Outcome = 'taken' | 'declined' | 'unanswered' | 'asked';
/** The sale whose payment waits for the owner of a shared card, by who pays and its code. */
const asking = new Map<string, string>();
const askOf = (deps: CheckoutDeps, code: string) => `${deps.userId.read()}:${code}`;

interface Card {
  readonly owner: Address;
  readonly chainId: number;
  readonly guard: Address;
  readonly token: string;
  readonly time: string;
  readonly version: string;
  /** What the till is told besides: one of the cards beside the everyday one. */
  readonly card?: string;
  /** More than it pays by itself today: its owner is asked. */
  readonly asks?: boolean;
  proof(pays: { paymentId: Hex; to: Address; amount: bigint; deadline: bigint }): Promise<Hex>;
}
async function everyday(deps: CardDeps, check: () => Address, choice: TillChoice, amount: bigint, confirmed: boolean): Promise<Card> {
  const view = await readWalletCard(deps);
  const { owner, chainId, guard } = checkCard(view, check());
  const card = view.current;
  if (!card || view.pending || view.cardId !== choice.id) throw changed();
  if (card.frozen) throw new Error('Your wallet card is frozen. Unfreeze it in Card before paying.');
  if (card.version !== choice.version) throw changed();
  const limit = overLimit(card, amount);
  if (limit) throw new Error(limit);
  if (needsOwner(card, amount) && !confirmed) throw new Error('Confirm this purchase again before paying.');
  const at = { chainId, guard };
  return {
    ...{ owner, chainId, guard, token: view.token, time: view.time, version: card.version },
    async proof(pays) {
      const instruction = { cardId: view.cardId as Hex, version: BigInt(card.version), ...pays };
      const signed = await cardSignature(deps, check, cardPaymentTypedData(at, instruction));
      const second = confirmed ? await cardSignature(deps, check, cardConfirmationTypedData(at, instruction)) : undefined;
      return walletCardProof(instruction, signed, second);
    },
  };
}
/** Somebody else's. They sign for themselves, and never learn whose wallet it is. */
async function fromShared(deps: CardDeps, check: () => Address, choice: TillChoice, amount: bigint): Promise<Card> {
  const view = await readCards(deps);
  const { owner, chainId, guard } = checkCards(view, check());
  const card = view.lent.find((one) => one.id === choice.id);
  if (card?.state !== 'ready') throw new Error('This card is over. Choose another way to pay.');
  const asks = amount > units(card.left ?? '0');
  // What they read was that it pays by itself, or that its owner is asked. That may not turn into the other one under their thumb.
  if (!asks && amount > units(choice.shared?.left ?? '0')) throw changed();
  if (asks && amount <= units(choice.shared?.left ?? '0')) throw changed();
  return {
    ...{ owner, chainId, guard, token: view.token, time: view.time, version: '1', card: card.id, asks },
    async proof(pays) {
      const instruction = { cardId: card.id as Hex, ...pays };
      return heldCardProof(instruction, await cardSignature(deps, check, heldCardPaymentTypedData({ chainId, guard }, instruction)));
    },
  };
}
async function forOnePurchase(deps: CardDeps, check: () => Address, choice: TillChoice, amount: bigint): Promise<Card> {
  const view = await readCards(deps);
  const { owner, chainId, guard } = checkCards(view, check());
  const card = view.cards.find((one) => one.id === choice.id);
  // One that has just paid this sale is asked about at the till, which knows its own reservation. It never pays another one.
  if (!card || card.state === 'making' || amount > units(card.limit)) throw changed();
  if (card.state === 'ending' || card.state === 'ended' || card.state === 'missed')
    throw new Error('This card is over. Choose another way to pay.');
  return {
    ...{ owner, chainId, guard, token: view.token, time: view.time, version: '1', card: card.id },
    async proof(pays) {
      const instruction = { cardId: card.id as Hex, ...pays };
      return heldCardProof(instruction, await cardSignature(deps, check, heldCardPaymentTypedData({ chainId, guard }, instruction)));
    },
  };
}

/** Build what the token signs here, from the reviewed sale. Even the merchant is checked
 * against the page that was open when the person pressed. Never sign server-supplied bytes. */
export async function payWithCard(deps: CardDeps, page: Page, choice: TillChoice, confirmed: boolean): Promise<Outcome> {
  const check = byOwner(deps);
  const result = await deps.alone(check().toLowerCase(), async (): Promise<Outcome> => {
    const amount = units(page.amount);
    const card = await (choice.shared
      ? fromShared(deps, check, choice, amount)
      : choice.once
        ? forOnePurchase(deps, check, choice, amount)
        : everyday(deps, check, choice, amount, confirmed));
    const { owner, chainId, guard } = card;
    if (page.kind !== 'sale' || page.network.chainId !== chainId || getAddress(page.network.token) !== getAddress(card.token))
      throw changed();
    const partner = getAddress(page.leader.wallet);
    const sale = await deps
      .api()
      .scopedRest('get-paid', WALLET_CARD_BUY.path.replace(':code', encodeURIComponent(page.code)), WALLET_CARD_BUY.output, {
        method: 'POST',
        body: {
          amount: page.amount,
          partner,
          version: card.version,
          ...(card.card ? { card: card.card } : {}),
          ...(card.asks ? { ask: true } : {}),
        },
      });
    check();
    if (!sale.ok) {
      if (['get_paid.shut', 'get_paid.frozen', 'get_paid.stopped', 'get_paid.yourself'].includes(sale.code ?? ''))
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
      deadline <= BigInt(card.time) ||
      deadline > BigInt(card.time) + (card.asks ? 330n : 240n) ||
      (page.dueAt && Date.parse(spend.signBefore) > Date.parse(page.dueAt))
    )
      throw changed();
    const token = getAddress(card.token);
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
    const proof = await card.proof({ paymentId, to: partner, amount, deadline });
    const signature = await cardSignature(
      deps,
      check,
      spendTypedData({ ...data.domain, verifyingContract: token }, pay, { terms, validBefore: deadline }),
    );
    check();
    const paid = await deps
      .api()
      .scopedRest('people-pay', SPEND_SIGN.path.replace(':id', id), SPEND_SIGN.output, {
        method: 'POST',
        body: { signature, proof, ...(card.asks ? { ask: true } : {}) },
      })
      .catch(() => null);
    check();
    if (!paid?.ok) {
      if (
        paid &&
        [
          'personal_pay.frozen',
          'personal_pay.stopped',
          'personal_pay.over_day',
          'personal_pay.not_enough',
          'personal_pay.wallet_off',
          'personal_pay.card_over',
          'personal_pay.card_asks',
          'personal_pay.card_cant',
        ].includes(paid.code ?? '')
      )
        throw new Error(paid.message);
      return 'unanswered';
    }
    if (paid.data.no || paid.data.state === 'missed' || paid.data.state === 'returned') return 'declined';
    if (card.asks && paid.data.state === 'to_sign') {
      asking.set(askOf(deps, page.code), id);
      return 'asked';
    }
    return 'taken';
  });
  if (!result) throw new Error('Finish the other request in your wallet first.');
  check();
  deps.again(`next-get-paid:${deps.userId.read()}:morning`, `next-get-paid::page:${page.code}`, 'card');
  deps.moved();
  return result.done;
}

/** Asked while they wait. Only a yes of its owner moves anything, and whatever can't be read throws: it is no answer. */
export async function heardOwner(deps: CheckoutDeps, code: string, payment?: string): Promise<OwnerSays> {
  const check = byOwner(deps);
  const id = payment ?? asking.get(askOf(deps, code));
  if (id === undefined) return { is: 'none' };
  const answer = await deps.api().scopedRest('people-pay', SPEND_READ.path.replace(':id', id), SPEND_READ.output, { method: 'GET' });
  check();
  if (!answer.ok) throw new Error('What its owner said can’t be read right now.');
  const { state, no, sharedBy: by, asked } = answer.data;
  if (by === undefined || !asked) return { is: 'none' };
  if (state === 'to_sign' && !no) return { is: 'waits', by };
  asking.delete(askOf(deps, code));
  deps.again(`next-get-paid:${deps.userId.read()}:morning`, `next-get-paid::page:${code}`, 'card');
  return no || state === 'missed' || state === 'returned' ? { is: 'declined', by } : { is: 'none' };
}
