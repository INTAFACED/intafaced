import { randomBytes, randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { MONEY_RECEIPTS } from '@intafaced/money-contract';
import {
  DEPLOYER,
  LEAVE_ABI,
  SHARED_LEAVE,
  approveCardTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  heldCardTypedData,
  leaveCall,
  leaveTypedData,
  moreCardsAddress,
  payOnceAddress,
  payOnceDeployment,
  purposeOf,
  setCardCall,
  sharedPayCall,
  spendId,
  putNewest,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { SpendNo, type SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress, parseUnits, type Hex } from 'viem';
import { USD } from './support/chain.js';
import type { Money } from './support/money.js';
import { until, World, type Human } from './support/world.js';
import { signWith } from './practice-town/people.js';

/** A sale that somebody pays with a card of somebody else, and that goes back: the real token, contracts, till and svc-money. */
let w: World;
let money: Money;
const pay = payOnceAddress(USD);
const guard = moreCardsAddress(pay);
type Offered = Parameters<SpendDoor['offer']>[0];
const asked = new Map<string, Offered>();
/** What the payments service says of each. */
const states = new Map<string, 'to_sign' | 'missed'>();
/** Cards that the payments service has ended, and the network doesn't show it yet. */
const endedThere = new Set<string>();
/** Of cards that somebody else holds: their contract pays. */
const lentOut = new Set<string>();
const termsOf = (r: Offered) => ({
  payer: lentOut.has(r.card ?? '') ? guard : getAddress(r.payer ?? ''),
  partner: getAddress(r.partner),
  guard: getAddress(r.guard ?? ''),
  amount: parseUnits(r.amount, 6),
  ours: 0n,
  purpose: purposeOf(r.id, r.agreed),
  until: 0n,
});
const at = () => ({ chainId: w.app.network.at.chainId, guard });
beforeAll(async () => {
  w = await World.create({ town: false });
  money = await w.withMoney();
  await w.start();
  await w.chain.stranger(DEPLOYER, payOnceDeployment(USD));
  await putNewest(w.app.network.client, pay, 'card');
  await putNewest(w.app.network.client, pay, 'moreCards');
  await w.finish();
  // Stands in only for the handoff to the payments service.
  Object.assign(w.app, {
    spends: {
      offer: async (r: Offered) => {
        if (endedThere.has(r.card ?? '')) throw new SpendNo('personal_pay.card_over');
        asked.set(r.id, r);
        return {
          payer: r.payer,
          partner: r.partner.toLowerCase(),
          payment: spendId({ chainId: at().chainId, pay }, termsOf(r)),
          chainId: at().chainId,
          contract: pay,
          spend: { amount: r.amount, signBefore: r.signBefore, agreed: r.agreed },
        };
      },
      seen: async ({ id }: { id: string }) => {
        const state = states.get(id);
        if (!state) throw new Error('nobody answers');
        return { spend: { state } };
      },
    },
  });
});
afterAll(async () => w?.stop());

/** `limit` a day, out of the owner's wallet. */
async function shared(owner: Human, holder: Human, limit: bigint): Promise<Hex> {
  const slot: Hex = `0x${randomBytes(32).toString('hex')}`;
  const deadline = (await w.chain.read.getBlock()).timestamp + 300n;
  const from = owner.wallet.address;
  const nonce = await w.chain.read.readContract({ address: USD, abi: LEAVE_ABI, functionName: 'nonces', args: [from] });
  const leave = { owner: from, guard, value: SHARED_LEAVE, nonce, deadline };
  await w.chain.stranger(USD, leaveCall(leave, await signWith(owner.wallet, leaveTypedData(w.app.network.domain, leave))));
  const terms = { owner: from, slot, holder: holder.wallet.address, limit, version: 0n, deadline };
  await w.chain.stranger(guard, setCardCall(terms, await signWith(owner.wallet, heldCardTypedData(at(), terms))));
  await w.rounds();
  if (owner !== holder) lentOut.add(walletCardId(from, slot));
  return walletCardId(from, slot);
}

it('a sale paid with a shared card goes back to the card’s owner, and never to who held it', async () => {
  const [seller, owner, holder, eve] = [
    await w.person('shop', 5),
    await w.person('owner', 600),
    await w.person('holder', 10),
    await w.person('eve', 10),
  ];
  const partner = seller.wallet.address;
  const card = await shared(owner, holder, 20_000_000n);
  const till = async (amount: string) => {
    const { code } = await w.offer(seller, { kind: 'sale', title: 'Camera', amount });
    return (who: Human, more: { ask?: true } = {}) =>
      [who, call.WALLET_CARD_BUY, { params: { code }, body: { amount, partner, version: '1', card, ...more } }] as const;
  };
  const buy = await till('500');
  // Its owner doesn't pay with it, and the holder asks first.
  expect(await w.no(...buy(owner))).toBe('409 get_paid.shut');
  expect(await w.no(...buy(holder))).toBe('409 get_paid.shut');
  const held = await w.ok(...buy(holder, { ask: true }));
  expect(await w.ok(...buy(holder, { ask: true }))).toEqual(held);
  // For one purchase only one till holds a card. A shared one pays at several.
  expect((await w.ok(...(await till('3'))(holder))).state).toBe('ready');

  // The holder signs, the owner says yes, and svc-money promises the owner's dollars.
  const r = asked.get(held.id);
  if (!r) throw new Error('never offered');
  const terms = termsOf(r);
  const before = BigInt(Date.parse(r.signBefore ?? '') / 1000);
  const payment = {
    cardId: card,
    paymentId: spendId({ chainId: at().chainId, pay }, terms),
    to: terms.partner,
    amount: terms.amount,
    deadline: before,
  };
  const [card1, yes] = [
    await signWith(holder.wallet, heldCardPaymentTypedData(at(), payment)),
    await signWith(owner.wallet, approveCardTypedData(at(), payment)),
  ];
  const whose = { userId: owner.id, wallet: owner.wallet.address.toLowerCase() };
  const taken = await money.people.take({
    ...whose,
    takes: [
      {
        key: `spend:${held.id}:1`,
        amount: '500',
        to: pay.toLowerCase(),
        toUser: null,
        nonce: payment.paymentId,
        validFrom: null,
        diesAt: new Date(Number(before) * 1000).toISOString(),
        what: { kind: 'purchase', title: 'Camera', payee: 'shop' },
        refunds: null,
        by: guard.toLowerCase(),
      },
    ],
  });
  expect(taken.ok).toBe(true);
  expect(await money.people.purse(whose)).toMatchObject({ has: '600', promised: '500', free: '100' });
  await w.chain.stranger(guard, sharedPayCall(terms, heldCardProof(payment, card1, { approval: yes })));
  await w.finish();
  expect([await w.balance(owner), await w.balance(holder), await w.balance(seller)]).toEqual([100_000_000n, 10_000_000n, 505_000_000n]);
  const { code } = buy(holder)[2].params;
  const sale = await until('the till to see it', () => w.ok(seller, call.SALE_READ, { params: { code } }), {
    good: (s) => s.came.some((c) => c.final),
  });
  await until('the owner’s purse to see it', () => money.people.purse(whose), { good: (p) => p.has === '100' && p.promised === '0' });

  // What each of them reads of it, in the list of what moved.
  const moved = async (who: Human) => (await w.ok(who, call.MOVED_READ)).moved.map((one) => [one.did, one.who, one.for]);
  const bought = ['bought', '@shop', 'Camera'];
  const sold = ['sold', 'Wallet card', 'Camera'];
  const all = async () => [await moved(seller), await moved(owner), await moved(holder), await moved(eve)];
  expect(await all()).toEqual([[sold], [], [bought], []]);
  // And what whoever paid can open of it: the purchase, the same in their list, and its receipt.
  const opens = async () => {
    const buys = (await w.ok(holder, call.MORNING_READ)).buys;
    const params = { id: buys.find((one) => one.code === buy(holder)[2].params.code)?.id ?? '' };
    return JSON.stringify([buys, await w.ok(holder, call.BUY_READ, { params }), await w.ok(holder, call.BUY_RECEIPT, { params })]);
  };
  const opened = await opens();

  // All of it back: to whoever paid, and no limit of the seller's counts it.
  const [came] = sale.came;
  expect(came?.wallet).toBe(owner.wallet.address.toLowerCase());
  const back = randomUUID();
  const made = await w.ok(seller, call.BACKS_CREATE, { params: { id: came?.id ?? '' }, body: { id: back, amount: '500', left: '500' } });
  await w.ok(seller, call.BACK_SIGN, { params: { id: back }, body: await w.signed(seller.wallet, made.toSign) });
  await until('the refund to arrive', () => w.balance(owner), { good: (now) => now === 600_000_000n });
  await w.finish();
  expect([await w.balance(holder), await w.balance(seller)]).toEqual([10_000_000n, 5_000_000n]);
  const sellers = { userId: seller.id, wallet: partner.toLowerCase() };
  expect((await money.people.purse(sellers)).day.frees).toEqual([]);
  // Also an owner who never opened Get paid, so that this service doesn't know their wallet yet.
  await w.app.sql`DELETE FROM people WHERE user_id = ${owner.id}`;
  // Whose dollars it was reads what came back and from which shop. Whoever paid reads what they read before, to the letter, and a stranger nothing.
  const gave = ['gave_back', 'Wallet card', 'Camera'];
  expect(await all()).toEqual([[gave, sold], [['got_back', '@shop', 'Camera']], [bought], []]);
  expect(await opens()).toBe(opened);
  // Nobody is told the number of a payment that they didn't make with their own dollars.
  for (const who of [seller, owner, holder])
    expect((await w.ok(who, call.MOVED_READ)).moved.filter((one) => one.back ?? one.paid)).toEqual([]);
  // A second one is refused: nothing is left of it.
  expect(
    await w.no(seller, call.BACKS_CREATE, { params: { id: came?.id ?? '' }, body: { id: randomUUID(), amount: '1', left: '500' } }),
  ).toBe('409 get_paid.more_than_came');
  const url = `${money.url}${MONEY_RECEIPTS.path}`;
  const receipts = await until(
    'the receipt to say it',
    () =>
      fetch(url, { headers: w.door.says(owner.key) }).then(
        (a) => a.json() as Promise<{ receipts: { amount: string; refunded: string }[] }>,
      ),
    { good: (all) => all.receipts?.[0]?.refunded === '500' },
  );
  expect(receipts.receipts).toMatchObject([{ amount: '500', refunded: '500' }]);
});

it('reserved with one card and paid with another: what goes back follows the card that really paid', async () => {
  const [seller, owner, other, holder] = [
    await w.person('till', 5),
    await w.person('lender', 100),
    await w.person('second', 100),
    await w.person('both', 50),
  ];
  const [one, two] = [await shared(owner, holder, 20_000_000n), await shared(other, holder, 20_000_000n)];
  for (const [reserved, used, payer] of [
    [one, two, other],
    [two, one, owner],
  ] as const) {
    const { code } = await w.offer(seller, { kind: 'sale', title: 'Lamp', amount: '10' });
    const body = { amount: '10', partner: seller.wallet.address, version: '1', card: reserved };
    const held = await w.ok(holder, call.WALLET_CARD_BUY, { params: { code }, body });
    const r = asked.get(held.id);
    if (!r) throw new Error('never offered');
    const terms = termsOf(r);
    const before = BigInt(Date.parse(r.signBefore ?? '') / 1000);
    const paymentId = spendId({ chainId: at().chainId, pay }, terms);
    const payment = { cardId: used, paymentId, to: terms.partner, amount: terms.amount, deadline: before };
    const proof = heldCardProof(payment, await signWith(holder.wallet, heldCardPaymentTypedData(at(), payment)));
    await w.chain.stranger(guard, sharedPayCall(terms, proof));
    await w.finish();
    const sale = await until('the till to see it', () => w.ok(seller, call.SALE_READ, { params: { code } }), {
      good: (s) => s.came.some((c) => c.final),
    });
    const [came] = sale.came;
    expect(came?.wallet).toBe(payer.wallet.address.toLowerCase());
    const back = randomUUID();
    const made = await w.ok(seller, call.BACKS_CREATE, { params: { id: came?.id ?? '' }, body: { id: back, amount: '10', left: '10' } });
    await w.ok(seller, call.BACK_SIGN, { params: { id: back }, body: await w.signed(seller.wallet, made.toSign) });
    await until('the refund to arrive', () => w.balance(seller), { good: (now) => now === 5_000_000n });
    await w.finish();
    expect([await w.balance(owner), await w.balance(other), await w.balance(holder)]).toEqual([100_000_000n, 100_000_000n, 50_000_000n]);
  }
});

it('the till says that somebody is paying until the owner says no, and nobody else can pay it before its time is over', async () => {
  const [seller, owner, holder, other] = [
    await w.person('coats', 5),
    await w.person('asked', 600),
    await w.person('asks', 10),
    await w.person('next', 50),
  ];
  const card = await shared(owner, holder, 5_000_000n);
  const mine = { owner: seller.id, id: randomUUID() };
  const says = async (record: typeof call.COUNTER_SELL | typeof call.COUNTER_END, body: object) =>
    record.output.parse((await w.says('svc-bank', record, body)).json);
  const sale = async () =>
    call.COUNTER_READ.output.parse((await w.says('svc-bank', call.COUNTER_READ, { owner: seller.id, ids: [mine.id] })).json).sales[0];
  const read = async () => (await sale())?.state;
  // What the till with cashiers and the simple one say of the time that a refused payment keeps the code.
  const keptUntil = async () => [(await sale())?.refusedUntil, (await w.ok(seller, call.SALE_READ, { params: { code } })).refusedUntil];
  const { code } = await says(call.COUNTER_SELL, { ...mine, title: 'Coat', amount: '33', shop: 'Coats' });
  expect(await read()).toBe('open');
  const buy = (who: Human, more: object) =>
    [
      who,
      call.WALLET_CARD_BUY,
      { params: { code }, body: { amount: '33', partner: seller.wallet.address, version: '1', ...more } },
    ] as const;
  const held = await w.ok(...buy(holder, { card, ask: true }));
  // Nobody can say what became of it, and then the owner is still asked.
  await w.rounds();
  expect(await read()).toBe('busy');
  states.set(held.id, 'to_sign');
  await w.rounds();
  expect(await read()).toBe('busy');
  expect(await keptUntil()).toEqual([null, null]);
  expect((await w.ok(other, call.PAGE_READ, { params: { code } })).freeAt).toBeNull();
  const holders = async () =>
    (await w.ok(holder, call.MORNING_READ)).buys.find((one) => one.code === code)?.payments.map((one) => one.refused);
  expect(await holders()).toEqual([undefined]);
  states.set(held.id, 'missed');
  await until('the till to hear the no', read, { good: (state) => state === 'open' });
  const over = new Date(asked.get(held.id)?.signBefore ?? '').toISOString();
  expect(await keptUntil()).toEqual([over, over]);
  // Whoever held the card out reads it too, and isn't left with "don't pay again".
  expect(await holders()).toEqual([true]);
  // Its number can still be used, so the code is kept for it. The shop can call it off.
  const theirs = await shared(other, other, 40_000_000n);
  expect(await w.no(...buy(other, { card: theirs }))).toBe('409 get_paid.shut');
  const page = await w.ok(other, call.PAGE_READ, { params: { code } });
  expect([page.shut, page.freeAt]).toEqual(['busy', asked.get(held.id)?.signBefore]);
  // A code that has run out by then is never promised to anybody.
  await w.app.sql`UPDATE offers SET due_at = ${asked.get(held.id)?.signBefore ?? ''} WHERE code = ${code}`;
  const late = await w.ok(other, call.PAGE_READ, { params: { code } });
  expect([late.shut, late.freeAt]).toEqual(['overdue', null]);
  expect(await says(call.COUNTER_END, mine)).toMatchObject({ state: 'over', refusedUntil: null });
});

// Catches: a holder who is left waiting because the card ended between two looks, so that nobody was ever offered the payment that keeps the sale.
it('a shared card that ended a moment ago is a no at once, and no answer is none', async () => {
  const [seller, owner, holder] = [await w.person('hats', 5), await w.person('froze', 100), await w.person('holds', 10)];
  const card = await shared(owner, holder, 20_000_000n);
  const { code } = await w.offer(seller, { kind: 'sale', title: 'Hat', amount: '9' });
  const buy = [
    holder,
    call.WALLET_CARD_BUY,
    { params: { code }, body: { amount: '9', partner: seller.wallet.address, version: '1', card } },
  ] as const;
  const refused = async () =>
    (await w.ok(holder, call.MORNING_READ)).buys.find((one) => one.code === code)?.payments.map((one) => one.refused);
  const { spends } = w.app;
  if (!spends) throw new Error('no payments service');
  const { offer } = spends;
  Object.assign(spends, { offer: () => Promise.reject(new Error('nobody answers')) });
  expect(await w.no(...buy)).toBe('503 get_paid.network_unseen');
  Object.assign(spends, { offer });
  expect(await refused()).toEqual([undefined]);
  endedThere.add(card);
  expect(await w.no(...buy)).toBe('409 get_paid.shut');
  expect(await refused()).toEqual([true]);
});
