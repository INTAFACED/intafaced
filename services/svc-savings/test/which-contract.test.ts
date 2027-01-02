import { randomUUID } from 'node:crypto';
import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import { payWithCall, PRACTICE_PRICE_ABI, PRICE_PLACE } from '@intafaced/savings-pool';
import { encodeFunctionData, type Address } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SHOP, units, usd, World, type Human } from './support/world.js';

/** Two contracts of ours beside each other, a dollar that isn't worth a dollar, and a payment straight out of savings. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

const network = () => {
  if (w.running === null) throw new Error('nothing runs');
  return w.running.app.network;
};
/** How often each of our two contracts moved their money. */
async function by(who: Human): Promise<{ first: number; now: number }> {
  const { first, savings, client } = network();
  const count = async (address: Address) => {
    const logs = await client.getLogs({ address, fromBlock: 0n });
    return logs.filter((log) => log.topics[1]?.endsWith(lowerHex(who.wallet.address).slice(2)) && log.topics.length === 4).length;
  };
  return { first: await count(first), now: await count(savings) };
}
const say = (price: bigint) =>
  w.chain.stranger(PRICE_PLACE.address, encodeFunctionData({ abi: PRACTICE_PRICE_ABI, functionName: 'say', args: [price] }));

// Catches: everybody who saves today locked out on the day a new contract comes, until they sign again.
it('whoever signed for our first contract saves, pays and switches off as before', async () => {
  const ada = await w.person({ dollars: 1_000 });
  await w.onTheFirst(ada, { keep: '200' });
  await w.settled(ada);
  expect((await w.fill(ada, '500')).state).toBe('there');
  expect(await w.pay(ada, '500')).toBe(true);
  const seen = await w.switchOff(ada);
  expect(seen.savings?.worth).toBe('0');
  expect(await w.has(ada)).toBeGreaterThanOrEqual(usd(500) - 2n);
  expect(await by(ada)).toEqual({ first: 3, now: 0 });
});

// Catches: money that the old contract can still put away after they signed for the new one, and savings that are lost on the way from one to the other.
it('the next plan they sign is for the new one, and their savings stay where they are', async () => {
  const ben = await w.person({ dollars: 1_000 });
  await w.onTheFirst(ben, { keep: '200' });
  const before = await w.settled(ben);
  expect(await by(ben)).toEqual({ first: 1, now: 0 });
  const { id, toSign } = await w.ok(ben, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } });
  // What they allowed the one says nothing for the other.
  expect(toSign.map((one) => one.part)).toEqual(['plan', 'dollars', 'shares']);
  expect(toSign[0]?.typedData.domain.verifyingContract.toLowerCase()).toBe(network().savings);
  expect((await w.see(ben)).savings?.worth).toBe(before.savings?.worth);
  await w.ok(ben, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await w.signed(ben, toSign) } });
  await w.settled(ben, (inside) => inside >= usd(900) - 3n);
  expect((await w.fill(ben, '850')).state).toBe('there');
  expect(await by(ben)).toEqual({ first: 1, now: 2 });
  const seen = await w.switchOff(ben);
  expect(units(seen.savings?.earned ?? '-1')).toBeGreaterThanOrEqual(-3n);
  expect(await w.has(ben)).toBeGreaterThanOrEqual(usd(1_000) - 3n);
});

// Catches: money that goes in while a dollar is worth ninety cents, and money that can't come out because of it.
it('while a dollar isn’t a dollar nothing goes in, and what is inside pays all the same', async () => {
  const eve = await w.saver(1_000);
  await say(97_000_000n);
  await w.chain.mint(eve.wallet.address, usd(300));
  const off = await w.look(eve, 'the price to be seen', (seen) => seen.dollar?.isOne === false);
  expect(off).toMatchObject({ state: 'on', dollar: { price: '0.97', isOne: false }, next: null });
  await w.levels(eve);
  await w.waited(eve, 60);
  await w.levels(eve);
  expect(await w.runs(eve, 'in')).toBe(1);
  expect((await w.fill(eve, '600')).state).toBe('there');
  expect(await w.pay(eve, '600')).toBe(true);
  await say(100_000_000n);
  await w.chain.mint(eve.wallet.address, usd(300));
  await w.look(
    eve,
    'the rest to go in',
    (seen) => seen.moves.filter((move) => move.way === 'in' && move.state !== 'not_done').length === 2,
  );
  expect((await w.see(eve)).dollar).toEqual({ price: '1', isOne: true });
});

// Catches: savings that don't know what a payment took out of them, because nobody of ours sent it.
it('a payment that somebody else hands in comes out of wallet and savings at once, and both show it', async () => {
  const kim = await w.saver(1_000);
  const order = await w.order();
  expect(await w.takes(kim, '200', order)).toBeNull();
  const { message, signature } = await w.payment(kim, '700', order);
  const had = await w.chain.has(SHOP);
  const { pool } = await w.own(kim);
  const at = { person: kim.wallet.address, pool, amount: usd(500), payment: message, signature };
  await w.chain.stranger(network().savings, payWithCall(at));
  expect((await w.chain.has(SHOP)) - had).toBe(usd(700));
  expect(await w.has(kim)).toBe(0n);
  await expect(w.chain.stranger(network().savings, payWithCall(at))).rejects.toThrow();
  // And what stays ready as cash comes back after it: 500 for the payment, then 200.
  const seen = await w.look(kim, 'savings to know of it', (one) => one.savings?.takenOut === '700' && one.free === '200');
  expect(units(seen.savings?.worth ?? '0')).toBeGreaterThanOrEqual(usd(100) - 3n);
  expect(units(seen.savings?.earned ?? '-9')).toBeGreaterThanOrEqual(-3n);
});
