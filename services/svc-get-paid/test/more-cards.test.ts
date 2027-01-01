import { randomBytes, randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import {
  DEPLOYER,
  endCardCall,
  endCardTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  heldCardTypedData,
  moreCardsAddress,
  moreCardsDeployment,
  payOnceAddress,
  payOnceDeployment,
  purposeOf,
  setCardCall,
  spendCall,
  spendId,
  spendTypedData,
  walletCardDeployment,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import type { SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress, parseUnits, type Hex } from 'viem';
import { USD } from './support/chain.js';
import { until, World, type Human } from './support/world.js';
import { signWith } from './practice-town/people.js';

let w: World;
const pay = payOnceAddress(USD);
const guard = moreCardsAddress(pay);
type Offered = Parameters<SpendDoor['offer']>[0];
/** What the payments service was asked for, by its id. */
const asked = new Map<string, Offered>();
const termsOf = (r: Offered) => ({
  payer: getAddress(r.payer ?? ''),
  partner: getAddress(r.partner),
  guard: getAddress(r.guard ?? ''),
  amount: parseUnits(r.amount, 6),
  ours: 0n,
  purpose: purposeOf(r.id, r.agreed),
  until: 0n,
});
beforeAll(async () => {
  w = await World.create({ town: false });
  await w.start();
  await w.chain.stranger(DEPLOYER, payOnceDeployment(USD));
  await w.chain.stranger(DEPLOYER, walletCardDeployment(pay));
  await w.chain.stranger(DEPLOYER, moreCardsDeployment(pay));
  await w.finish();
  const { chainId } = w.app.network.at;
  // Stands in only for the handoff to the payments service. The token, both contracts, the till and its receipt are the real ones.
  Object.assign(w.app, {
    spends: {
      offer: async (r: Offered) => {
        asked.set(r.id, r);
        return {
          payer: r.payer,
          partner: r.partner.toLowerCase(),
          payment: spendId({ chainId, pay }, termsOf(r)),
          chainId,
          contract: pay,
          spend: { amount: r.amount, signBefore: r.signBefore, agreed: r.agreed },
        };
      },
    },
  });
});
afterAll(async () => w?.stop());

const at = () => ({ chainId: w.app.network.at.chainId, guard });
async function card(of: Human, limit: bigint, holder = of): Promise<Hex> {
  const slot: Hex = `0x${randomBytes(32).toString('hex')}`;
  const deadline = (await w.chain.read.getBlock()).timestamp + 300n;
  const terms = { owner: of.wallet.address, slot, holder: holder.wallet.address, limit, version: 0n, deadline };
  await w.chain.stranger(guard, setCardCall(terms, await signWith(of.wallet, heldCardTypedData(at(), terms))));
  await w.rounds();
  return walletCardId(of.wallet.address, slot);
}
async function pays(who: Human, id: string, cardId: Hex): Promise<void> {
  const r = asked.get(id);
  if (!r) throw new Error('never offered');
  const terms = termsOf(r);
  const before = BigInt(Date.parse(r.signBefore ?? '') / 1000);
  const payment = {
    cardId,
    paymentId: spendId({ chainId: at().chainId, pay }, terms),
    to: terms.partner,
    amount: terms.amount,
    deadline: before,
  };
  const proof = heldCardProof(payment, await signWith(who.wallet, heldCardPaymentTypedData(at(), payment)));
  const signature = await signWith(who.wallet, spendTypedData(w.app.network.domain, pay, { terms, validBefore: before }));
  await w.chain.stranger(pay, spendCall(terms, { signature, validBefore: before, proof }));
  await w.finish();
}

it('a card for one purchase holds one sale, pays it, and its refund goes home', async () => {
  const [seller, buyer, other] = [await w.person('shopper', 5), await w.person('buyer', 100), await w.person('other', 100)];
  const partner = seller.wallet.address;
  const sale = async (amount: string) => {
    const { code } = await w.offer(seller, { kind: 'sale', title: 'Coffee', amount });
    return (who: Human, cardId?: Hex) =>
      [
        who,
        call.WALLET_CARD_BUY,
        { params: { code }, body: { amount, partner, version: '1', ...(cardId === undefined ? {} : { card: cardId }) } },
      ] as const;
  };
  const once = await card(buyer, 2_000_000n);
  const [one, two, dear] = [await sale('1.23'), await sale('1.5'), await sale('2.01')];
  const shut = '409 get_paid.shut';
  expect(await w.no(...one(other, once))).toBe(shut);
  expect(await w.no(...dear(buyer, once))).toBe(shut);
  // One that somebody else may use isn't its owner's to pay with.
  expect(await w.no(...one(buyer, await card(buyer, 2_000_000n, other)))).toBe(shut);

  // At two tills at the same moment: one sale is held.
  const both = await Promise.all([one, two].map((till) => w.ask(...till(buyer, once))));
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
  const [won, lost, amount] = both[0]?.status === 200 ? ([one, two, 1_230_000n] as const) : ([two, one, 1_500_000n] as const);
  // The same press again is the same reservation. Another card doesn't take it over, and neither does the everyday one.
  const held = await w.ok(...won(buyer, once));
  expect(held.state).toBe('ready');
  expect(await w.ok(...won(buyer, once))).toEqual(held);
  const spare = await card(buyer, 2_000_000n);
  expect(await w.no(...won(buyer, spare))).toBe(shut);
  expect(await w.no(...won(buyer))).toBe(shut);
  expect(asked.get(held.id)).toMatchObject({ card: once, guard });
  await pays(buyer, held.id, once);
  const { code } = won(buyer, once)[2].params;
  const seen = await until('the till to see it', () => w.ok(seller, call.SALE_READ, { params: { code } }), {
    good: (s) => s.came.some((c) => c.final),
  });
  expect(seen.came).toMatchObject([{ final: true, stray: false }]);
  expect(await w.ok(...won(buyer, once))).toEqual({ state: 'paid', id: held.id });
  expect(await w.balance(buyer)).toBe(100_000_000n - amount);
  // It is over, whoever asks it, and the other card pays the sale it couldn't.
  expect(await w.no(...lost(buyer, once))).toBe(shut);
  expect((await w.ok(...lost(buyer, spare))).state).toBe('ready');

  // All of it goes back to the wallet it came from.
  const [came] = seen.came;
  const back = randomUUID();
  const given = String(Number(amount) / 1e6);
  const made = await w.ok(seller, call.BACKS_CREATE, { params: { id: came?.id ?? '' }, body: { id: back, amount: given, left: given } });
  await w.ok(seller, call.BACK_SIGN, { params: { id: back }, body: await w.signed(seller.wallet, made.toSign) });
  await until('the refund to arrive', () => w.balance(buyer), { good: (now) => now === 100_000_000n });
  expect(await w.balance(seller)).toBe(5_000_000n);
  // By the number that the payment has on Pay, so that the purchase there can say what came back.
  const all = await until('the list to name it', async () => (await w.ok(buyer, call.MOVED_READ)).moved, {
    good: (moved) => moved.some((one) => one.back),
  });
  // The purchase itself stands with the cards already, and would be there twice.
  expect(all.filter((one) => one.paid)).toEqual([]);
  expect(all.find((one) => one.back)).toMatchObject({ did: 'got_back', back: { of: held.id, amount: given } });
});

it('an ended card holds no sale', async () => {
  const [seller, buyer] = [await w.person('shop2'), await w.person('buyer2', 100)];
  const slot: Hex = `0x${randomBytes(32).toString('hex')}`;
  const owner = buyer.wallet.address;
  const deadline = (await w.chain.read.getBlock()).timestamp + 300n;
  const terms = { owner, slot, holder: owner, limit: 2_000_000n, version: 0n, deadline };
  const id = walletCardId(owner, slot);
  await w.chain.stranger(guard, setCardCall(terms, await signWith(buyer.wallet, heldCardTypedData(at(), terms))));
  await w.chain.stranger(guard, endCardCall(owner, slot, await signWith(buyer.wallet, endCardTypedData(at(), id))));
  await w.rounds();
  const { code } = await w.offer(seller, { kind: 'sale', title: 'Coffee', amount: '1' });
  const body = { amount: '1', partner: seller.wallet.address, version: '1', card: id };
  expect(await w.no(buyer, call.WALLET_CARD_BUY, { params: { code }, body })).toBe('409 get_paid.shut');
});
