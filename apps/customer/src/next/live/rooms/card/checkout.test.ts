import {
  heldCardConfirmationTypedData,
  heldCardPaymentTypedData,
  moreCardsAddress,
  payOnceAddress,
  purposeOf,
  readCardProof,
  spendId,
} from '@intafaced/personal-pay-vault';
import { walletCardSaleWords, type Page } from '@intafaced/get-paid-contract';
import { getAddress, hashTypedData, recoverTypedDataAddress, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { expect, it } from 'vitest';
import type { TillChoice } from '../../../plug/rooms/till.ts';
import { payWithCard } from './checkout.ts';
import { moreChoices } from './more.ts';
import type { CardDeps } from './wallet.ts';

const holder = privateKeyToAccount(`0x${'42'.repeat(32)}`);
const token = getAddress(`0x${'a1'.repeat(20)}`);
const partner = getAddress(`0x${'b2'.repeat(20)}`);
const pay = payOnceAddress(token);
const guard = moreCardsAddress(pay);
const card = `0x${'c3'.repeat(32)}`;
const [chainId, now] = [84_532, 1_800_000_000];
const spend = '11111111-1111-4111-8111-111111111111';

/** A card of Ada's, held by this person, with 60 of 80 left. `quick`: what it still pays before they confirm. */
function till(amount: string, quick: string) {
  const page = { kind: 'sale', code: 'abc', amount, title: 'Coffee', network: { chainId, token }, leader: { wallet: partner } } as Page;
  const agreed = walletCardSaleWords(page, partner);
  const units = BigInt(amount) * 1_000_000n;
  const terms = { payer: guard, partner, guard, amount: units, ours: 0n, purpose: purposeOf(spend, agreed), until: 0n };
  const deadline = BigInt(now + 200);
  const pays = { cardId: card as Hex, paymentId: spendId({ chainId, pay }, terms), to: partner, amount: units, deadline };
  const words = heldCardPaymentTypedData({ chainId, guard }, pays);
  const signed: string[] = [];
  const sent: { body: { signature: Hex; proof: Hex; ask?: boolean } }[] = [];
  const lent = { id: card, name: 'Groceries', state: 'ready', limit: '80', left: '60', quick, purchases: [], of: 'ada', createdAt: '' };
  const view = { owner: holder.address, chainId, token, guard, time: String(now), cards: [], lent: [lent], asks: [], leave: null };
  const its = {
    id: spend,
    state: 'to_sign',
    way: 'card',
    amount,
    agreed,
    signBefore: new Date((now + 200) * 1000).toISOString(),
    until: null,
  };
  const scopedRest = async (_: string, path: string, __: unknown, input: { body: (typeof sent)[number]['body'] }) => {
    if (path.endsWith('/v1/cards')) return { ok: true, data: view };
    if (path.includes('abc')) return { ok: true, data: { state: 'ready', id: spend } };
    if (input.body === undefined) return { ok: true, data: { spend: its, toSign: [{ id: spend, typedData: words }] } };
    sent.push(input);
    return { ok: true, data: { ...its, state: 'sending', no: null } };
  };
  const deps: CardDeps = {
    api: () => ({ scopedRest }) as never,
    address: { read: () => holder.address },
    userId: { read: () => 'me', watch: () => () => undefined },
    alone: async (_, work) => ({ done: await work() }),
    sign: async (asked) => {
      if (asked.kind !== 'typedData') throw new Error('only words are signed here');
      const typedData = asked.typedData as Parameters<typeof holder.signTypedData>[0];
      signed.push(typedData.primaryType);
      return { status: 'signed', signature: await holder.signTypedData(typedData) };
    },
    again: () => undefined,
    moved: () => undefined,
  };
  return { deps, page, pays, words, signed, sent };
}
const offered = async (t: ReturnType<typeof till>): Promise<TillChoice> => (await moreChoices(t.deps, t.page.amount))[0]!;

// Catches: whoever holds somebody else's card signing for dollars, and a payment that the contract refuses because nobody asked them to confirm it.
it('pays with somebody else’s card by a signature for the card alone, and by a second one where it has to be confirmed', async () => {
  const small = till('40', '50');
  const one = await offered(small);
  expect(one.confirm).toBe(false);
  expect(await payWithCard(small.deps, small.page, one, false)).toBe('taken');
  expect(small.signed).toEqual(['CardPayment']);
  expect(readCardProof(small.sent[0]!.body.proof)).toMatchObject({
    cardId: card,
    signature: small.sent[0]!.body.signature,
    confirmation: '0x',
  });

  const dear = till('55', '50');
  const two = await offered(dear);
  expect(two.confirm).toBe(true);
  await expect(payWithCard(dear.deps, dear.page, two, false)).rejects.toThrow('Confirm this purchase again');
  expect(dear.signed).toEqual([]);
  expect(await payWithCard(dear.deps, dear.page, two, true)).toBe('taken');
  expect(dear.signed).toEqual(['CardPayment', 'ConfirmCardPayment']);
  const { signature, confirmation } = readCardProof(dear.sent[0]!.body.proof)!;
  const by = (words: object, given: Hex) =>
    recoverTypedDataAddress({ ...(words as Parameters<typeof hashTypedData>[0]), signature: given } as Parameters<
      typeof recoverTypedDataAddress
    >[0]);
  expect(await by(dear.words, signature)).toBe(holder.address);
  expect(await by(heldCardConfirmationTypedData({ chainId, guard }, dear.pays), confirmation)).toBe(holder.address);
});

it('asks its owner above what is left, and asks nothing twice of whoever holds it', async () => {
  const above = till('70', '0');
  const one = await offered(above);
  expect(one.confirm).toBe(false);
  await payWithCard(above.deps, above.page, one, false);
  expect(above.signed).toEqual(['CardPayment']);
  expect(above.sent[0]!.body.ask).toBe(true);
});
