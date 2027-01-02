import { randomBytes, randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import { HELD_CARD_END, HELD_CARD_MAKE, HELD_CARDS_LIST, SPEND_SIGN, SPEND_WORDS, type HeldCards } from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import {
  endCardTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  heldCardTypedData,
  moreCardsAddress,
  payOnceAddress,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress, type Hex } from 'viem';
import type { Money } from './support/money.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** A card for one purchase, with the real contract, the real USDC and the real svc-money. */
let w: World;
let money: Money;
let shop: SpendDoor;
const partner = privateKeyToAccount(generatePrivateKey());
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  await w.start();
  await until('the contracts to be there', () => w.app.moreCards && w.app.spends, { good: (is) => is });
  shop = spendDoor({ s2s: undefined, url: w.url, service: 'svc-get-paid', secret: money.secret });
});
afterAll(async () => w?.stop());

const newSlot = (): Hex => `0x${randomBytes(32).toString('hex')}`;
const list = (who: Human) => w.ok(who, HELD_CARDS_LIST);
const at = () => ({ chainId: w.app.network.at.chainId, guard: w.app.network.moreCards });
async function asked(who: Human, limit: string, { slot = newSlot(), name = 'Concert tickets', by = who } = {}) {
  const owner = who.wallet.address;
  const deadline = BigInt((await list(who)).time) + 240n;
  const terms = { owner, slot, holder: owner, limit: usd(Number(limit)), version: 0n, deadline };
  return { slot, name, limit, deadline: String(deadline), signature: await signWith(by.wallet, heldCardTypedData(at(), terms)) };
}
const ends = (who: Human, id: string) => signWith(who.wallet, endCardTypedData(at(), hexOf(id)));
const its = (all: HeldCards, id: string) => all.cards.find((c) => c.id === id);
const becomes = (who: Human, id: string, state: HeldCards['cards'][number]['state']) =>
  until(`the card to be ${state}`, () => list(who), { good: (all) => its(all, id)?.state === state });
async function card(who: Human, limit: string) {
  const body = await asked(who, limit);
  await w.ok(who, HELD_CARD_MAKE, { body });
  const id = walletCardId(who.wallet.address, body.slot);
  await becomes(who, id, 'ready');
  return id;
}
const offer = (who: Human, id: string, amount: string) => ({
  id: randomUUID(),
  userId: who.id,
  way: 'card' as const,
  payee: 'Warung Ibu Sari',
  title: 'Coffee',
  partner: partner.address,
  payer: who.wallet.address,
  guard: w.app.network.moreCards,
  card: id,
  amount,
  agreed: '{}',
  ours: '0',
  openFor: 0,
});
/** What the app signs for one payment: the dollars' own signature, and the card's. */
async function press(who: Human, spend: string, cardId: string, amount: string) {
  const { toSign } = await w.ok(who, SPEND_WORDS, { at: { id: spend } });
  const signature = (await w.sign(who, toSign)).signatures[0]?.signature ?? '';
  const { payment } = await shop.seen({ id: spend });
  const deadline = BigInt((await list(who)).time) + 300n;
  const pays = { cardId: hexOf(cardId), paymentId: hexOf(payment ?? ''), to: partner.address, amount: usd(Number(amount)), deadline };
  return {
    at: { id: spend },
    body: { signature, proof: heldCardProof(pays, await signWith(who.wallet, heldCardPaymentTypedData(at(), pays))) },
  };
}
const paid = (id: string) => until('it to be paid', () => shop.seen({ id }), { good: (s) => s.spend.state === 'paid' });

it('a card for one purchase pays once, whatever comes at the same moment, and is over', async () => {
  const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben', { dollars: 50 })];
  expect(w.app.network.moreCards).toBe(moreCardsAddress(payOnceAddress(getAddress((await list(ada)).token))));
  const body = await asked(ada, '12.5');
  // Signed by somebody else, or for another sum than was signed.
  expect(await w.no(ada, HELD_CARD_MAKE, { body: await asked(ada, '12.5', { by: ben }) })).toBe('400 personal_pay.signature_wrong');
  expect(await w.no(ada, HELD_CARD_MAKE, { body: { ...body, limit: '12.6' } })).toBe('400 personal_pay.signature_wrong');
  // Pressed twice, and again after the answer got lost: one card.
  const lost = await w.losingAnswers();
  await lost(ada, HELD_CARD_MAKE, { body }).catch(() => null);
  await Promise.all([1, 2].map(() => w.ok(ada, HELD_CARD_MAKE, { body })));
  expect(await w.no(ada, HELD_CARD_MAKE, { body: { ...body, name: 'Other' } })).toBe('409 personal_pay.id_used');
  const id = walletCardId(ada.wallet.address, body.slot);
  const made = await becomes(ada, id, 'ready');
  expect(made.cards).toMatchObject([{ id, name: 'Concert tickets', limit: '12.5', purchases: [] }]);

  // Nobody else sees it, ends it or pays with it.
  expect((await list(ben)).cards).toEqual([]);
  expect(await w.no(ben, HELD_CARD_END, { at: { id }, body: { signature: await ends(ben, id) } })).toBe('404 personal_pay.not_found');
  await expect(shop.offer(offer(ben, id, '1'))).rejects.toThrow('not_found');
  await expect(shop.offer(offer(ada, id, '12.500001'))).rejects.toThrow('card_over');

  // Two purchases at the same moment, each signed in full. One goes through.
  const two = [offer(ada, id, '12.5'), offer(ada, id, '3')];
  for (const one of two) await shop.offer(one);
  const presses = await Promise.all(two.map((one) => press(ada, one.id, id, one.amount)));
  const answers = await Promise.all(presses.map((p) => w.ask(ada, SPEND_SIGN, p)));
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  const won = two[answers.findIndex(({ status }) => status === 200)];
  const other = two.find((one) => one !== won);
  if (!won || !other) throw new Error('none went through');
  await paid(won.id);
  const after = await becomes(ada, id, 'used');
  expect(its(after, id)?.purchases).toMatchObject([{ id: won.id, payee: 'Warung Ibu Sari', amount: won.amount, state: 'paid' }]);
  const left = usd(50) - usd(Number(won.amount));
  expect(await w.balance(ada)).toBe(left);
  // And never again, neither the one that lost nor a new one.
  expect(await w.no(ada, SPEND_SIGN, await press(ada, other.id, id, other.amount))).toBe('409 personal_pay.card_over');
  await expect(shop.offer(offer(ada, id, '0.01'))).rejects.toThrow('card_over');
  await w.chain.finish();
  await w.rounds(3);
  expect(await w.balance(ada)).toBe(left);
  expect(its(await list(ada), id)?.state).toBe('used');
});

it('an ended card pays nothing any more, also in a frozen account, and a frozen account makes none', async () => {
  const cy = await w.person('cy', { dollars: 50 });
  const id = await card(cy, '5');
  const open = offer(cy, id, '5');
  await shop.offer(open);
  const pressed = await press(cy, open.id, id, '5');
  const late = await asked(cy, '5');
  w.frozen.add(cy.id);
  expect(await w.no(cy, HELD_CARD_MAKE, { body: late })).toBe('409 personal_pay.frozen');
  const end = { at: { id }, body: { signature: await ends(cy, id) } };
  await Promise.all([1, 2].map(() => w.ok(cy, HELD_CARD_END, end)));
  await becomes(cy, id, 'ended');
  w.frozen.delete(cy.id);
  expect(await w.no(cy, SPEND_SIGN, pressed)).toBe('409 personal_pay.card_over');
  // The same signature that made it can't bring it back.
  await w.chain.finish();
  await w.rounds(3);
  expect(its(await list(cy), id)?.state).toBe('ended');
  expect(await w.balance(cy)).toBe(usd(50));
});

it('one that is stopped before the network heard of it never pays', async () => {
  const dee = await w.person('dee', { dollars: 50 });
  const body = await asked(dee, '5');
  const id = walletCardId(dee.wallet.address, body.slot);
  await w.ok(dee, HELD_CARD_MAKE, { body });
  await w.ok(dee, HELD_CARD_END, { at: { id }, body: { signature: await ends(dee, id) } });
  await becomes(dee, id, 'ended');
  await w.chain.finish();
  await w.rounds(3);
  expect(its(await list(dee), id)?.state).toBe('ended');
  await expect(shop.offer(offer(dee, id, '1'))).rejects.toThrow('card_over');
});
