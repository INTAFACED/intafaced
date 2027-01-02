import { randomBytes, randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import {
  CARD_ASK_ANSWER,
  HELD_CARD_END,
  HELD_CARD_SHARE,
  HELD_CARDS_LIST,
  SHARED_CARDS_END,
  SHARED_CARDS_LEAVE_END,
  SPEND_READ,
  SPEND_SIGN,
  SPEND_WORDS,
  SPENDS_LIST,
  type HeldCards,
} from '@intafaced/personal-pay-contract';
import { spendDoor, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import {
  LEAVE_ABI,
  SHARED_LEAVE,
  approveCardTypedData,
  endCardTypedData,
  heldCardConfirmationTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  heldCardTypedData,
  leaveCall,
  leaveTypedData,
  purposeOf,
  refundCall,
  refundTypedData,
  sharedPayCall,
  spendId,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { leavesDoor, toInstant } from '@intafaced/money-contract';
import { maxUint256, parseUnits, type Hex } from 'viem';
import type { Money } from './support/money.js';
import { cardAt, endIfFrozen } from '../src/held-cards.js';
import { lies } from '../src/held.js';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** A card that somebody else pays with, out of its owner's wallet: the real contracts, the real USDC and the real svc-money. */
let w: World;
let money: Money;
let shop: SpendDoor;
const partner = privateKeyToAccount(generatePrivateKey());
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney({ MONEY_DAY_MOST: '1000' });
  await w.start();
  await until('the contracts to be there', () => w.app.moreCards && w.app.spends, { good: (is) => is });
  shop = spendDoor({ s2s: undefined, url: w.url, service: 'svc-get-paid', secret: money.secret });
});
afterAll(async () => w?.stop());

const list = (who: Human) => w.ok(who, HELD_CARDS_LIST);
const at = () => ({ chainId: w.app.network.at.chainId, guard: w.app.network.moreCards });
const allowance = (of: Human) =>
  w.app.network.client.readContract({
    address: w.app.network.at.token,
    abi: LEAVE_ABI,
    functionName: 'allowance',
    args: [of.wallet.address, w.app.network.moreCards],
  });
/** Which number the next word of this wallet in the dollars has. */
const nextWord = (of: Human) =>
  w.app.network.client.readContract({ address: w.app.network.at.token, abi: LEAVE_ABI, functionName: 'nonces', args: [of.wallet.address] });
async function shared(owner: Human, holder: Human, limit: string, { by = owner } = {}) {
  const now = await list(owner);
  const slot: Hex = `0x${randomBytes(32).toString('hex')}`;
  const deadline = BigInt(now.time) + 240n;
  const terms = { owner: owner.wallet.address, slot, holder: holder.wallet.address, limit: usd(Number(limit)), version: 0n, deadline };
  const sign = (data: Parameters<typeof signWith>[1]) => signWith(by.wallet, data);
  const word = (value: bigint, nonce: bigint, until: bigint) =>
    sign(leaveTypedData(w.app.network.domain, { owner: owner.wallet.address, guard: at().guard, value, nonce, deadline: until }));
  const number = BigInt(now.leave?.number ?? 0);
  return {
    slot,
    name: 'Groceries',
    limit,
    deadline: String(deadline),
    signature: await sign(heldCardTypedData(at(), terms)),
    // The world calls them by their name and a number.
    with: holder.key.replace(/-\d+$/, ''),
    wallet: holder.wallet.address,
    end: await sign(endCardTypedData(at(), walletCardId(owner.wallet.address, slot))),
    ...(now.leave && {
      leave: {
        signature: await word(SHARED_LEAVE, number, deadline),
        off: await word(0n, number + 1n, maxUint256),
        deadline: String(deadline),
      },
    }),
  };
}
const ready = async (who: Human, id: string) => {
  const isReady = () =>
    until('the card to pay', () => list(who), { good: (all) => all.cards.some((c) => c.id === id && c.state === 'ready') });
  await isReady();
  // For an instant Anvil answers for the last block with what the next one brings. Two rounds on, the service has that block itself.
  await w.rounds();
  return isReady();
};
async function card(owner: Human, holder: Human, limit: string): Promise<string> {
  // Right after the last one is over the network takes a moment to take the leave back, and the answer says so.
  const { slot } = await until(
    'the card to be made',
    async () => {
      const body = await shared(owner, holder, limit);
      const { status } = await w.ask(owner, HELD_CARD_SHARE, { body });
      return { slot: body.slot, status };
    },
    { good: ({ status }) => status === 200 },
  );
  const id = walletCardId(owner.wallet.address, slot);
  await ready(owner, id);
  return id;
}
const offer = (who: Human, card: string, amount: string) => ({
  id: randomUUID(),
  userId: who.id,
  way: 'card' as const,
  payee: 'Warung Ibu Sari',
  title: 'Coffee',
  partner: partner.address,
  payer: who.wallet.address,
  guard: w.app.network.moreCards,
  card,
  amount,
  agreed: '{}',
  ours: '0',
  openFor: 0,
  signWithin: 300,
});
type Offer = ReturnType<typeof offer>;
const paysWith = async (one: Offer) => ({
  cardId: hexOf(one.card),
  paymentId: hexOf((await shop.seen({ id: one.id })).payment ?? ''),
  to: partner.address,
  amount: parseUnits(one.amount, 6),
});
/** `second`: who confirms it once more. Left out: nobody. */
async function press(who: Human, one: Offer, ask?: true, second?: Human) {
  const { toSign, spend } = await w.ok(who, SPEND_WORDS, { at: { id: one.id } });
  const pays = { ...(await paysWith(one)), deadline: BigInt(Date.parse(spend.signBefore ?? '') / 1000) };
  // For the card alone, and never for dollars.
  expect(toSign).toEqual([{ id: one.id, typedData: heldCardPaymentTypedData(at(), pays) }]);
  const signature = hexOf((await w.sign(who, toSign)).signatures[0]?.signature ?? '');
  const confirmation = second && (await signWith(second.wallet, heldCardConfirmationTypedData(at(), pays)));
  return { at: { id: one.id }, body: { signature, proof: heldCardProof(pays, signature, { confirmation }), ...(ask && { ask }) } };
}
const yes = async (owner: Human, one: Offer, by = owner) => {
  const ask = (await list(owner)).asks.find((a) => a.id === one.id);
  const pays = { ...(await paysWith(one)), deadline: BigInt(ask?.deadline ?? '0') };
  return { at: { id: one.id }, body: { yes: true as const, signature: await signWith(by.wallet, approveCardTypedData(at(), pays)) } };
};
const paid = (one: Offer) => until('it to be paid', () => shop.seen({ id: one.id }), { good: (s) => s.spend.state === 'paid' });
async function pay(who: Human, id: string, amount: string, second = true): Promise<Offer> {
  const one = offer(who, id, amount);
  await shop.offer(one);
  const pressed = await press(who, one, undefined, second ? who : undefined);
  // Right after a new block Anvil can still answer for it with the state of the one before. Then the service says "not seen yet", and the same press goes again.
  await until('the card to be seen', () => w.ask(who, SPEND_SIGN, pressed), {
    good: ({ status, json }) => {
      if (status !== 200 && !JSON.stringify(json).includes('"personal_pay.network_unseen"'))
        throw new Error(`it answered ${status}: ${JSON.stringify(json)}`);
      return status === 200;
    },
  });
  await paid(one);
  return one;
}
const lent = (all: HeldCards, id: string) => all.lent.find((c) => c.id === id);

it('the second person pays out of the owner’s wallet up to the limit, and above it only after one yes', async () => {
  const [ada, rio, eve] = [await w.person('ada', { dollars: 600 }), await w.person('rio'), await w.person('eve', { dollars: 50 })];
  const body = await shared(ada, rio, '20');
  // Signed by somebody else, without the leave, or for another wallet than the name has.
  expect(await w.no(ada, HELD_CARD_SHARE, { body: await shared(ada, rio, '20', { by: eve }) })).toBe('400 personal_pay.signature_wrong');
  expect(await w.no(ada, HELD_CARD_SHARE, { body: { ...body, leave: undefined } })).toBe('409 personal_pay.leave_needed');
  expect(await w.no(ada, HELD_CARD_SHARE, { body: { ...body, wallet: eve.wallet.address } })).toBe('409 personal_pay.name_changed');
  expect(await w.no(ada, HELD_CARD_SHARE, { body: { ...body, with: 'ada' } })).toBe('400 personal_pay.yourself');
  const lost = await w.losingAnswers();
  await lost(ada, HELD_CARD_SHARE, { body }).catch(() => null);
  await Promise.all([1, 2].map(() => w.ok(ada, HELD_CARD_SHARE, { body })));
  const id = walletCardId(ada.wallet.address, body.slot);
  expect((await ready(ada, id)).cards).toMatchObject([{ id, sharedWith: 'rio', limit: '20', left: '20', purchases: [] }]);

  // What the second person sees: the card, and nothing of its owner's but the name. Nobody else sees it at all.
  const theirs = await list(rio);
  expect(theirs).toMatchObject({
    cards: [],
    lent: [{ id, of: 'ada', name: 'Groceries', state: 'ready', limit: '20', left: '20' }],
    asks: [],
  });
  expect(JSON.stringify(theirs).toLowerCase()).not.toContain(ada.wallet.address.toLowerCase().slice(2));
  expect(await list(eve)).toMatchObject({ cards: [], lent: [], asks: [] });
  await expect(shop.offer(offer(eve, id, '1'))).rejects.toThrow('not_found');
  await expect(shop.offer(offer(ada, id, '1'))).rejects.toThrow('not_found');

  // The holder has no dollar of their own, and the payment goes.
  const first = await pay(rio, id, '12.5');
  expect([await w.balance(ada), await w.balance(rio)]).toEqual([usd(587.5), 0n]);
  expect(lent(await list(rio), id)).toMatchObject({ left: '7.5', purchases: [{ id: first.id, amount: '12.5', state: 'paid' }] });
  expect((await w.ok(rio, SPENDS_LIST)).spends).toMatchObject([{ id: first.id, sharedBy: 'ada' }]);
  // The dollars left the owner's wallet: its owner is told what that was, and nobody else.
  const went = (await shop.seen({ id: first.id })).spend.transaction?.hash;
  expect(await w.ok(ada, SPENDS_LIST)).toEqual({ spends: [], lent: [{ hash: went, payee: first.payee, title: first.title, by: 'rio' }] });
  for (const other of [rio, eve]) expect(await w.ok(other, SPENDS_LIST)).not.toHaveProperty('lent');
  // Its dollars are off the balance already, so nothing of them is kept back beside that while the block isn't final yet.
  const { head } = w.app;
  if (!head) throw new Error('no block yet');
  const whose = { id: ada.id, wallet: hexOf(ada.wallet.address.toLowerCase()) };
  expect(await lies(w.app, whose, head)).toMatchObject({ has: usd(587.5), gone: [first.id] });
  // It counts in the owner's day, and in nobody else's.
  await until('the owner’s purse to know', () => money.people.purse({ userId: ada.id, wallet: ada.wallet.address.toLowerCase() }), {
    good: (p) => p.free === '587.5',
  });

  // Two that fit alone and not together: one goes.
  const two = [offer(rio, id, '5'), offer(rio, id, '4')];
  for (const one of two) await shop.offer(one);
  const presses = [];
  for (const one of two) presses.push(await press(rio, one));
  const answers = await Promise.all(presses.map((p) => w.ask(rio, SPEND_SIGN, p)));
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  const won = two[answers.findIndex(({ status }) => status === 200)];
  if (!won) throw new Error('none went');
  await paid(won);
  const left = usd(587.5) - usd(Number(won.amount));
  expect(await w.balance(ada)).toBe(left);

  // $500 on a card of $20 a day: refused, then asked.
  const dear = offer(rio, id, '500');
  await shop.offer(dear);
  const pressed = await press(rio, dear, true);
  expect(await w.no(rio, SPEND_SIGN, { ...pressed, body: { signature: pressed.body.signature, proof: pressed.body.proof } })).toBe(
    '409 personal_pay.card_asks',
  );
  await Promise.all([1, 2].map(() => w.ok(rio, SPEND_SIGN, pressed)));
  await w.rounds(3);
  expect(await w.balance(ada)).toBe(left);
  const { asks } = await list(ada);
  expect(asks).toMatchObject([{ id: dear.id, card: id, who: 'rio', payee: 'Warung Ibu Sari', amount: '500' }]);
  // svc-money took the question for their phone. What was never asked isn't told.
  const told = await w.app.sql<{ id: string }[]>`SELECT id FROM spends WHERE ask_told_at IS NOT NULL`;
  expect(told.map((one) => one.id)).toEqual([dear.id]);
  // Nobody but the owner answers, and nobody signs in their place.
  const answer = await yes(ada, dear);
  expect(await w.no(rio, CARD_ASK_ANSWER, answer)).toBe('404 personal_pay.not_found');
  expect(await w.no(eve, CARD_ASK_ANSWER, { at: { id: dear.id }, body: { yes: false } })).toBe('404 personal_pay.not_found');
  expect(await w.no(ada, CARD_ASK_ANSWER, await yes(ada, dear, rio))).toBe('400 personal_pay.signature_wrong');
  // Pressed twice, and once more after it is paid: paid once.
  await Promise.all([1, 2].map(() => w.ok(ada, CARD_ASK_ANSWER, answer)));
  await paid(dear);
  await w.ok(ada, CARD_ASK_ANSWER, answer);
  await w.ok(ada, CARD_ASK_ANSWER, { at: { id: dear.id }, body: { yes: false } });
  await w.chain.finish();
  await w.rounds(3);
  expect([await w.balance(ada), await w.balance(rio)]).toEqual([left - usd(500), 0n]);
  // What the owner said yes to doesn't use up the day.
  const now = lent(await list(rio), id);
  expect(now?.left).toBe(String(20 - 12.5 - Number(won.amount)));
  expect(now?.purchases.filter(({ approved }) => approved).map(({ amount }) => amount)).toEqual(['500']);
});

it('a no, no answer and a late yes pay nothing, and a frozen owner stops the card', async () => {
  const [bo, rae] = [await w.person('bo', { dollars: 100 }), await w.person('rae', { dollars: 3 })];
  const id = await card(bo, rae, '10');
  const asks = async (amount: string) => {
    const one = offer(rae, id, amount);
    await shop.offer(one);
    await w.ok(rae, SPEND_SIGN, await press(rae, one, true));
    return one;
  };
  const no = await asks('50');
  const late = await yes(bo, no);
  await w.ok(bo, CARD_ASK_ANSWER, { at: { id: no.id }, body: { yes: false } });
  expect(await w.no(bo, CARD_ASK_ANSWER, late)).toBe('409 personal_pay.over');
  // The till says by this whom they waited for.
  expect(await w.ok(rae, SPEND_READ, { at: { id: no.id } })).toMatchObject({ state: 'missed', sharedBy: 'bo', asked: true });

  const silent = await asks('40');
  const tooLate = await yes(bo, silent);
  await w.chain.wait(301n);
  await w.rounds(3);
  expect((await list(bo)).asks).toEqual([]);
  expect(await w.no(bo, CARD_ASK_ANSWER, tooLate)).toBe('409 personal_pay.over');

  // More than the owner has. The one who holds the card hears nothing of why.
  const much = await asks('400');
  expect(await w.no(bo, CARD_ASK_ANSWER, await yes(bo, much))).toBe('409 personal_pay.not_enough');

  // Asked, then frozen by its holder and opened again: whoever got in may have asked, so that question is over.
  const before = await asks('60');
  w.frozen.add(rae.id);
  w.frozen.delete(rae.id);
  w.thawed.set(rae.id, new Date());
  expect(await w.no(bo, CARD_ASK_ANSWER, await yes(bo, before))).toBe('409 personal_pay.over');
  w.thawed.delete(rae.id);

  const small = offer(rae, id, '5');
  await shop.offer(small);
  const pressed = await press(rae, small);
  w.frozen.add(bo.id);
  expect(await w.no(rae, SPEND_SIGN, pressed)).toBe('409 personal_pay.card_cant');
  w.frozen.delete(bo.id);
  await w.chain.finish();
  await w.rounds(3);
  expect([await w.balance(bo), await w.balance(rae)]).toEqual([usd(100), usd(3)]);
});

it('one press ends every shared card, also in a frozen account, and the leave in the dollars goes with the last one', async () => {
  const [cy, rex, sam] = [await w.person('cy', { dollars: 100 }), await w.person('rex'), await w.person('sam')];
  const [one, two] = [await card(cy, rex, '10'), await card(cy, sam, '10')];
  expect(await allowance(cy)).toBe(SHARED_LEAVE);
  const open = offer(rex, one, '5');
  await shop.offer(open);
  const pressed = await press(rex, open);
  const asked = offer(sam, two, '50');
  await shop.offer(asked);
  await w.ok(sam, SPEND_SIGN, await press(sam, asked, true));
  const answer = await yes(cy, asked);

  expect(await w.no(rex, HELD_CARD_END, { at: { id: one }, body: {} })).toBe('404 personal_pay.not_found');
  // Taken off with one press, and the other one goes on.
  await w.ok(cy, HELD_CARD_END, { at: { id: one }, body: {} });
  expect(await w.no(rex, SPEND_SIGN, pressed)).toBe('409 personal_pay.card_over');
  await pay(sam, two, '1');
  expect(await allowance(cy)).toBe(SHARED_LEAVE);

  // One that the network hasn't heard of yet is over too.
  const fresh = await shared(cy, rex, '10');
  await w.ok(cy, HELD_CARD_SHARE, { body: fresh });
  w.frozen.add(cy.id);
  expect(await w.ok(cy, SHARED_CARDS_END)).toEqual({ ended: 2 });
  expect(await w.ok(cy, SHARED_CARDS_END)).toEqual({ ended: 0 });
  expect(await w.ok(rex, SHARED_CARDS_END)).toEqual({ ended: 0 });
  await until('all of them to be over', () => list(cy), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
  w.frozen.delete(cy.id);
  expect(await w.no(cy, CARD_ASK_ANSWER, answer)).toBe('409 personal_pay.over');
  await w.chain.finish();
  await until('the leave to be gone', () => allowance(cy), { good: (now) => now === 0n });
  expect(await w.balance(cy)).toBe(usd(99));
  // And another one can be shared afterwards.
  const again = await card(cy, rex, '3');
  await pay(rex, again, '3');
  expect(await w.balance(cy)).toBe(usd(96));
});

// Catches: dollars that the shared cards may still take for good, and nobody is told, because the wallet signed another permission meanwhile.
it('the leave in the dollars that the kept word can’t take back any more is said, until one signature has ended it', async () => {
  const [ivy, kit] = [await w.person('ivy', { dollars: 100 }), await w.person('kit')];
  const one = await card(ivy, kit, '10');
  const word = async (spender: Hex, value = 0n) => {
    const nonce = await nextWord(ivy);
    const terms = { owner: ivy.wallet.address, guard: spender, value, deadline: maxUint256 };
    const signature = await signWith(ivy.wallet, leaveTypedData(w.app.network.domain, { ...terms, nonce }));
    return { signature, call: leaveCall(terms, signature) };
  };
  // Something else of theirs uses the number of the word that was kept.
  await w.chain.stranger(w.app.network.at.token, (await word(partner.address, 5n)).call);
  expect((await list(ivy)).stays).toBeUndefined();
  // While the card is open there is nothing to take back.
  await w.ok(ivy, SHARED_CARDS_LEAVE_END, { body: { signature: (await word(at().guard)).signature } });
  await pay(kit, one, '1');

  w.frozen.add(ivy.id);
  await w.ok(ivy, SHARED_CARDS_END);
  await until('the card to be over', () => list(ivy), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
  await w.chain.finish();
  await w.rounds(3);
  expect(await allowance(ivy)).toBe(SHARED_LEAVE);
  expect((await list(ivy)).stays).toMatchObject({ number: String(await nextWord(ivy)) });

  // Only their own signature, for nothing, for these cards and with the next number.
  const bad = [(await word(at().guard, 1n)).signature, (await word(partner.address)).signature];
  for (const signature of bad)
    expect(await w.no(ivy, SHARED_CARDS_LEAVE_END, { body: { signature } })).toBe('400 personal_pay.signature_wrong');
  const { signature } = await word(at().guard);
  expect((await w.ok(ivy, SHARED_CARDS_LEAVE_END, { body: { signature } })).stays).toBeUndefined();
  await w.ok(ivy, SHARED_CARDS_LEAVE_END, { body: { signature } });
  await until('the leave to be gone', () => allowance(ivy), { good: (now) => now === 0n });
  expect((await list(ivy)).stays).toBeUndefined();
  w.frozen.delete(ivy.id);
  // And it stands in the way of no other card.
  await w.chain.finish();
  await pay(kit, await card(ivy, kit, '3'), '3');
  expect(await w.balance(ivy)).toBe(usd(96));
});

// Catches: "none is open, so nothing can be taken" while the network still lets the last one pay.
it('says that the leave stands only once the network shows that the last card is over', async () => {
  const [ann, ben] = [await w.person('ann', { dollars: 20 }), await w.person('ben')];
  const one = await card(ann, ben, '10');
  const terms = { owner: ann.wallet.address, guard: partner.address, value: 5n, deadline: maxUint256 };
  const signature = await signWith(ann.wallet, leaveTypedData(w.app.network.domain, { ...terms, nonce: await nextWord(ann) }));
  await w.chain.stranger(w.app.network.at.token, leaveCall(terms, signature));
  await w.chain.finish();
  await w.rounds(3);
  await w.chain.automine(false);
  try {
    await w.ok(ann, HELD_CARD_END, { at: { id: one }, body: {} });
    const now = await list(ann);
    expect([now.cards[0]?.state, now.stays]).toEqual(['ending', undefined]);
    // Also where so many newer cards stand in the list that this one is on no page any more.
    await w.app.sql`
      INSERT INTO held_cards SELECT (jsonb_populate_record(c, jsonb_build_object('id', '0x' || lpad(to_hex(n), 64, 'a'), 'slot', '0x' || lpad(to_hex(n), 64, 'b'),
        'holder', c.owner, 'holder_wallet', c.owner_wallet, 'owner_handle', null, 'holder_handle', null, 'end_ready', null, 'end_asked_at', null, 'end_call', null,
        'settled', true, 'missed', true, 'created_at', c.created_at + interval '1 minute'))).*
      FROM held_cards c, generate_series(1, 100) n WHERE c.id = ${one}`;
    const later = await list(ann);
    expect([later.cards.some(({ id }) => id === one), later.stays]).toEqual([false, undefined]);
  } finally {
    await w.chain.automine(true);
  }
  await until('the leave to be said', () => list(ann), { good: ({ stays }) => stays !== undefined });
});

// Catches: a leave that nobody takes back and nobody hears of, because the next card was signed for before the last one's word had gone, and never came.
it('the leave is said and can be ended where the next card never came', async () => {
  const [eve, fin] = [await w.person('eve', { dollars: 20 }), await w.person('fin')];
  const one = await card(eve, fin, '10');
  await w.ok(eve, HELD_CARD_END, { at: { id: one }, body: {} });
  await w.ok(eve, HELD_CARD_SHARE, { body: await shared(eve, fin, '7') });
  w.frozen.add(eve.id);
  await endIfFrozen(w.app, eve.id);
  await until('both to be over', () => list(eve), { good: ({ cards }) => cards.every((c) => c.state === 'ended' || c.state === 'missed') });
  await w.chain.finish();
  await w.rounds(3);
  const { stays } = await list(eve);
  // Where the network was quicker than this test, the kept word takes it back by itself.
  if (stays) {
    const terms = { owner: eve.wallet.address, guard: at().guard, value: 0n, deadline: maxUint256 };
    const signature = await signWith(eve.wallet, leaveTypedData(w.app.network.domain, { ...terms, nonce: BigInt(stays.number) }));
    await w.ok(eve, SHARED_CARDS_LEAVE_END, { body: { signature } });
  }
  await until('the leave to be gone', () => allowance(eve), { good: (now) => now === 0n, seconds: 60 });
  expect((await list(eve)).stays).toBeUndefined();
});

// Catches: the leave of somebody who ended their cards, which is never taken back while a hundred others share one.
it('takes back the leave of whoever ended their cards, however many others share one', async () => {
  const [lou, mik] = [await w.person('lou', { dollars: 10 }), await w.person('mik')];
  const one = await card(lou, mik, '5');
  const guard = at().guard.toLowerCase();
  const { sql } = w.app;
  await sql`
    INSERT INTO held_cards (id, guard, owner, owner_wallet, holder, holder_wallet, slot, name, units, deadline, request_hash, make_call, owner_handle, holder_handle, end_ready, settled)
    SELECT '0x' || lpad(to_hex(n), 64, '0'), ${guard}, gen_random_uuid(), '0x' || lpad(to_hex(n), 40, 'c'), gen_random_uuid(), '0x' || lpad(to_hex(n), 40, 'd'),
      '0x' || lpad(to_hex(n), 64, '0'), 'Groceries', 1000000, 1, 'x', '0x', 'a', 'b', '0x', true FROM generate_series(1, 120) n`;
  await sql`
    INSERT INTO card_leaves (wallet, guard, on_call, off_call, off_number, sent_at)
    SELECT '0x' || lpad(to_hex(n), 40, 'c'), ${guard}, '0x', '0x', 5, now() - interval '1 day' FROM generate_series(1, 120) n`;
  try {
    await w.ok(lou, HELD_CARD_END, { at: { id: one }, body: {} });
    await until('the card to be over', () => list(lou), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
    await w.chain.finish();
    await until('the leave to be gone', () => allowance(lou), { good: (now) => now === 0n });
  } finally {
    await sql`DELETE FROM card_leaves WHERE on_call = '0x'`;
    await sql`DELETE FROM held_cards WHERE make_call = '0x'`;
  }
});

// Catches: a shared card that goes on paying out of a frozen account at the network, because the freeze didn't come from this app.
it('whoever freezes the account and however, the cards it had shared end on the network, and nobody else’s do', async () => {
  const [lea, tia, sol] = [await w.person('lea', { dollars: 100 }), await w.person('tia', { dollars: 100 }), await w.person('sol')];
  const [hers, other] = [await card(lea, sol, '10'), await card(tia, sol, '10')];
  const isOver = async (id: string) => (await cardAt(w.app, hexOf(id), (await w.chain.read.getBlock()).hash)).over;
  // Nobody can say it: nothing is over for good because of that.
  w.freezeSilent = true;
  await endIfFrozen(w.app, lea.id);
  w.freezeSilent = false;
  await pay(sol, hers, '1');
  // Open at a till as the account is frozen: its holder's press is refused, and once the card is over the till hears that it never goes.
  const open = offer(sol, hers, '2');
  await shop.offer(open);
  const pressed = await press(sol, open, undefined, sol);
  expect((await shop.seen({ id: open.id })).spend.state).toBe('to_sign');
  w.frozen.add(lea.id);
  await until('the till to hear it', () => shop.seen({ id: open.id }), { good: (s) => s.spend.state === 'missed' });
  await until('its end to be on the network', () => isOver(hers), { good: Boolean });
  w.frozen.delete(lea.id);
  expect(await w.no(sol, SPEND_SIGN, pressed)).toBe('409 personal_pay.card_over');
  await pay(sol, other, '1');
  // One that was opened again before anybody here looked.
  w.thawed.set(tia.id, new Date());
  await until('the other one to be over too', () => isOver(other), { good: Boolean });
  w.thawed.delete(tia.id);
  expect([await w.balance(lea), await w.balance(tia)]).toEqual([usd(99), usd(99)]);
});

// Catches: somebody else's card that still pays out of a wallet while nobody can be paid, and one that can't be ended then.
it('while payments are paused for everybody the card pays nothing, and ending it goes at once', async () => {
  const [dot, ray] = [await w.person('dot', { dollars: 100 }), await w.person('ray')];
  const id = await card(dot, ray, '10');
  const [small, big] = [offer(ray, id, '5'), offer(ray, id, '50')];
  await shop.offer(small);
  await shop.offer(big);
  const pressed = await press(ray, small);
  await w.ok(ray, SPEND_SIGN, await press(ray, big, true));
  const answer = await yes(dot, big);
  try {
    for (const halted of [true, null]) {
      w.halted = halted;
      expect(await w.no(ray, SPEND_SIGN, pressed)).toBe('503 personal_pay.stopped');
      expect(await w.no(dot, CARD_ASK_ANSWER, answer)).toBe('503 personal_pay.stopped');
      await w.rounds(3);
      expect(await w.balance(dot)).toBe(usd(100));
    }
    w.halted = false;
    await w.ok(ray, SPEND_SIGN, pressed);
    await paid(small);
    w.halted = true;
    await w.ok(dot, HELD_CARD_END, { at: { id }, body: {} });
    await until('it to be over', () => list(dot), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
    expect(await w.balance(dot)).toBe(usd(95));
  } finally {
    w.halted = false;
  }
});

it('the owner’s own limit of the day counts all that a shared card can take, for as long as it lives', async () => {
  const [di, ray] = [await w.person('di', { dollars: 3000 }), await w.person('ray')];
  const gate = leavesDoor({ s2s: undefined, url: money.url, secret: money.secret });
  const { at: coin, pay: payOnce, moreCards } = w.app.network;
  // As whoever keeps the wallets asks before one signs.
  const maySign = async (nonce: string, to: string, amount: string, more: { yes?: true } = {}) => {
    const asked = {
      ...{ from: 'signature' as const, coin: { chainId: coin.chainId, token: coin.token.toLowerCase() }, nonce, amount, validFrom: null },
      ...{ wallet: di.wallet.address.toLowerCase(), to: to.toLowerCase(), diesAt: toInstant(BigInt((await list(di)).time) + 240n) },
      ...more,
    };
    return (await gate.ask({ userId: di.id, send: asked })).no;
  };
  const left = (is: string) =>
    until('so much to be left of the day', () => money.people.purse({ userId: di.id, wallet: di.wallet.address.toLowerCase() }), {
      good: (p) => p.day.left === is,
    });
  const finish = async () => {
    await w.chain.finish();
    await w.rounds(3);
  };
  const body = await shared(di, ray, '600');
  expect(await maySign(body.slot, moreCards, '600')).toBe(null);
  await w.ok(di, HELD_CARD_SHARE, { body });
  const id = walletCardId(di.wallet.address, body.slot);
  await ready(di, id);
  await left('400');
  // What was signed is long over, and the card lives on. A second one of that size doesn't fit beside it, tomorrow either.
  await w.wait(86_400n);
  await finish();
  await left('400');
  expect(await maySign(`0x${randomBytes(32).toString('hex')}`, moreCards, '600')).toBe('over_day');

  // What it pays by itself is a part of its limit, and what its owner said yes to comes on top.
  await pay(ray, id, '100');
  await left('400');
  const dear = offer(ray, id, '300');
  await shop.offer(dear);
  await w.ok(ray, SPEND_SIGN, await press(ray, dear, true));
  expect(await maySign(hexOf((await shop.seen({ id: dear.id })).payment ?? ''), payOnce, '300', { yes: true })).toBe(null);
  await w.ok(di, CARD_ASK_ANSWER, await yes(di, dear));
  await paid(dear);
  await finish();
  await left('100');

  // Handed straight to the network, past all of us.
  const before = BigInt((await list(ray)).time) + 250n;
  const terms = {
    ...{ payer: moreCards, partner: partner.address, guard: moreCards, amount: usd(50), ours: 0n },
    ...{ purpose: purposeOf(randomUUID(), '{}'), until: 0n },
  };
  const pays = {
    ...{ cardId: id, paymentId: spendId({ chainId: coin.chainId, pay: payOnce }, terms), to: partner.address },
    ...{ amount: usd(50), deadline: before },
  };
  const call = sharedPayCall(terms, heldCardProof(pays, await signWith(ray.wallet, heldCardPaymentTypedData(at(), pays))));
  await w.chain.stranger(moreCards, call);
  await finish();
  await left('100');
  // Once it is over only what really went counts: 100 and 50 by itself, and 300 with a yes.
  await w.ok(di, HELD_CARD_END, { at: { id }, body: {} });
  await until('the card to be over', () => list(di), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
  await finish();
  await left('550');
  expect(await w.balance(di)).toBe(usd(2550));
});

// Catches: a shared card that never asks its holder to confirm, where the everyday card does.
it('after five small payments, or fifty dollars, the holder confirms once more, and nobody else can', async () => {
  const [flo, rob] = [await w.person('flo', { dollars: 900 }), await w.person('rob')];
  const id = await card(flo, rob, '200');
  const sends = async (amount: string, second?: Human) => {
    const one = offer(rob, id, amount);
    await shop.offer(one);
    const pressed = await press(rob, one, undefined, second);
    // While the network can't be read nobody says yes or no.
    const { status, json } = await until('an answer', () => w.ask(rob, SPEND_SIGN, pressed), { good: (said) => said.status !== 503 });
    if (status !== 200) return `${status} ${JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1]}`;
    await paid(one);
    return 'paid';
  };
  expect(lent(await list(rob), id)).toMatchObject({ left: '200', quick: '50' });
  expect(await sends('50.000001')).toBe('409 personal_pay.card_confirm');
  expect(await sends('30')).toBe('paid');
  expect(lent(await list(rob), id)).toMatchObject({ left: '170', quick: '20' });
  expect(await sends('20.000001')).toBe('409 personal_pay.card_confirm');
  expect(await sends('21', flo)).toBe('400 personal_pay.signature_wrong');
  expect(await sends('21', rob)).toBe('paid');
  // "Paid" is written in the middle of a round, and the list goes by the block before until that round is over.
  await until('the list to go by the block it is in', async () => lent(await list(rob), id)?.quick, { good: (quick) => quick === '50' });
  for (let i = 0; i < 5; i++) expect(await sends('1')).toBe('paid');
  expect(lent(await list(rob), id)).toMatchObject({ left: '144', quick: '0' });
  expect(await sends('0.01')).toBe('409 personal_pay.card_confirm');
  // A day later all of the limit is there again, and the question stands. The day is any 24 hours.
  const frees = Date.parse(lent(await list(rob), id)?.frees ?? '');
  await w.wait(BigInt(Math.ceil(frees / 1000)) - BigInt((await list(rob)).time) - 600n);
  expect(lent(await list(rob), id)?.left).toBe('144');
  await w.wait(601n);
  expect(Number(lent(await list(rob), id)?.left)).toBeGreaterThanOrEqual(174);
  expect(await sends('0.01')).toBe('409 personal_pay.card_confirm');
  expect(await sends('0.01', rob)).toBe('paid');
  expect(await w.balance(flo)).toBe(usd(900 - 56) - 10_000n);
});

// Catches: "This card is over" for a card that the network doesn't show yet.
it('a card that no block shows yet isn’t called over, and the same press pays once it is there', async () => {
  const [ivy, max] = [await w.person('ivy', { dollars: 100 }), await w.person('max')];
  const body = await shared(ivy, max, '40');
  const id = walletCardId(ivy.wallet.address, body.slot);
  await w.chain.automine(false);
  const one = offer(max, id, '5');
  let pressed;
  try {
    await w.ok(ivy, HELD_CARD_SHARE, { body });
    await shop.offer(one);
    pressed = await press(max, one);
    expect(await w.no(max, SPEND_SIGN, pressed)).toBe('503 personal_pay.network_unseen');
  } finally {
    await w.chain.automine(true);
  }
  await w.chain.mine(1);
  await ready(ivy, id);
  await until('the same press to go', () => w.ask(max, SPEND_SIGN, pressed), { good: ({ status }) => status === 200 });
  await paid(one);
  expect(await w.balance(ivy)).toBe(usd(95));
  // One that its owner ended is over, and that stays the answer.
  const late = offer(max, id, '5');
  await shop.offer(late);
  const again = await press(max, late);
  await w.ok(ivy, HELD_CARD_END, { at: { id }, body: {} });
  expect(await w.no(max, SPEND_SIGN, again)).toBe('409 personal_pay.card_over');
  expect(await w.balance(ivy)).toBe(usd(95));
});

// Catches: the shop's signed refund, handed to the contract by a stranger, that makes the owner's dollars the holder's.
it('what a shop gives back gets to the owner of the card, also a part of it, past us, and after the card is over', async () => {
  const [gia, rex] = [await w.person('gia', { dollars: 100 }), await w.person('rex', { dollars: 2 })];
  const id = await card(gia, rex, '40');
  const one = await pay(rex, id, '40');
  const payment = hexOf((await shop.seen({ id: one.id })).payment ?? '');
  const { network } = w.app;
  const gives = async (before: number, back: number) => {
    const until = BigInt((await list(gia)).time) + 600n;
    const refund = { id: payment, partner: partner.address, amount: usd(40), ours: 0n, before: usd(before), back: usd(back) };
    const signature = await signWith(partner, refundTypedData(network.domain, network.pay, refund, until));
    await w.chain.stranger(network.pay, refundCall(payment, usd(back), until, signature));
    await w.chain.finish();
    await until_(usd(60 + before + back));
  };
  const until_ = (has: bigint) => until('the owner to have it', () => w.balance(gia), { good: (now) => now === has });
  await gives(0, 15);
  await w.ok(gia, HELD_CARD_END, { at: { id }, body: {} });
  await until('the card to be over', () => list(gia), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
  await gives(15, 25);
  expect(await w.balance(rex)).toBe(usd(2));
  await w.chain.finish();
  await until('nothing of it to be due', () => w.app.sql`SELECT 1 FROM spend_refunds WHERE due_back`, { good: (all) => all.length === 0 });
  expect([await w.balance(gia), await network.balance(network.moreCards)]).toEqual([usd(100), 0n]);
});

// Catches: our part of such a payment that stays with us for good, because our own service wouldn't give any of it back.
it('a refund through our service brings the owner of the card all of it, our part too', async () => {
  const [ivy, tom] = [await w.person('ivy', { dollars: 100 }), await w.person('tom', { dollars: 2 })];
  const id = await card(ivy, tom, '40');
  const one = { ...offer(tom, id, '40'), ours: '0.400001' };
  await shop.offer(one);
  await w.ok(tom, SPEND_SIGN, await press(tom, one, undefined, tom));
  await paid(one);
  const { network } = w.app;
  const [kept, had] = [await network.balance(network.pay), await network.balance(partner.address)];
  const back = async (amount: string, now: bigint) => {
    const { refund, toSign } = await shop.refund({ id: one.id, refund: randomUUID(), amount });
    if (toSign === null) throw new Error('nothing to sign');
    await shop.refundSigned({ refund: refund.id, signature: await signWith(partner, toSign.typedData) });
    await until('the owner to have it', () => w.balance(ivy), { good: (has) => has === now });
    await w.chain.finish();
    await until('it to be for good', () => shop.seen({ id: one.id }), { good: (s) => s.spend.refunds.at(-1)?.final === true });
  };
  await back('13.000001', usd(73) + 1n);
  await w.ok(ivy, HELD_CARD_END, { at: { id }, body: {} });
  await until('the card to be over', () => list(ivy), { good: ({ cards }) => cards.every((c) => c.state === 'ended') });
  await back('26.999999', usd(100));
  expect(await w.balance(tom)).toBe(usd(2));
  // Ours went out of the payment contract and the shop's out of its wallet, and nothing stayed on the way.
  expect(kept - (await network.balance(network.pay))).toBe(400_001n);
  expect(had - (await network.balance(partner.address))).toBe(usd(40) - 400_001n);
  await until('nothing of it to be due', () => w.app.sql`SELECT 1 FROM spend_refunds WHERE due_back`, { good: (all) => all.length === 0 });
  expect(await network.balance(network.moreCards)).toBe(0n);

  // One that was made while its holder still was the payer would come back to them, so the contract is never asked to.
  const old = await w.app.sql`UPDATE spends SET spend_id = ${`0x${randomBytes(32).toString('hex')}`} WHERE id = ${one.id} RETURNING id`;
  expect(old).toHaveLength(1);
  await expect(shop.refund({ id: one.id, refund: randomUUID(), amount: '1' })).rejects.toThrow('not_refundable');
});
