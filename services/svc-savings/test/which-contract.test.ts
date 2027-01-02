import { randomUUID } from 'node:crypto';
import { lowerHex } from '@intafaced/feature-kit';
import * as call from '@intafaced/savings-contract';
import { PRACTICE_PRICE_ABI, PRICE_PLACE, secondSavingsPlace } from '@intafaced/savings-pool';
import { encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { SHOP, units, usd, World, type Human, type Order } from './support/world.js';

/** Contracts of ours beside each other, a dollar that isn't worth a dollar, and a payment that somebody else hands in. */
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
/** Those that new plans aren't signed for any more. Null stands for the first one, as in the tables. */
const SECOND = lowerHex(secondSavingsPlace(USD).address);
const OLDER = [
  ['first', null],
  ['second', SECOND],
] as const;
/** How often a contract of ours moved their money: the one from before, and the one of today. */
async function by(who: Human, older: Address | null): Promise<{ older: number; now: number }> {
  const { first, savings, client } = network();
  const count = async (address: Address) => {
    const logs = await client.getLogs({ address, fromBlock: 0n });
    return logs.filter((log) => log.topics[1]?.endsWith(lowerHex(who.wallet.address).slice(2)) && log.topics.length === 4).length;
  };
  return { older: await count(older ?? first), now: await count(savings) };
}
const say = (price: bigint) =>
  w.chain.stranger(PRICE_PLACE.address, encodeFunctionData({ abi: PRACTICE_PRICE_ABI, functionName: 'say', args: [price] }));

// Catches: everybody who saves today locked out on the day a new contract comes, until they sign again.
it.each(OLDER)('whoever signed for our %s contract saves, pays and switches off as before', async (_, older) => {
  const ada = await w.person({ dollars: 1_000 });
  await w.onAnOlder(ada, older, { keep: '200' });
  await w.settled(ada);
  expect((await w.fill(ada, '500')).state).toBe('there');
  expect(await w.pay(ada, '500')).toBe(true);
  const seen = await w.switchOff(ada);
  expect(seen.savings?.worth).toBe('0');
  expect(await w.has(ada)).toBeGreaterThanOrEqual(usd(500) - 2n);
  expect(await by(ada, older)).toEqual({ older: 3, now: 0 });
});

// Catches: money that the old contract can still put away after they signed for the new one, and savings that are lost on the way from one to the other.
it.each(OLDER)('on the %s one the next plan they sign is for the new one, and their savings stay where they are', async (_, older) => {
  const ben = await w.person({ dollars: 1_000 });
  await w.onAnOlder(ben, older, { keep: '200' });
  const before = await w.settled(ben);
  expect(await by(ben, older)).toEqual({ older: 1, now: 0 });
  const { id, toSign } = await w.ok(ben, call.SAVINGS_WORDS, { body: { id: randomUUID(), keep: '100' } });
  // What they allowed the one says nothing for the other.
  expect(toSign.map((one) => one.part)).toEqual(['plan', 'dollars', 'shares']);
  expect(toSign[0]?.typedData.domain.verifyingContract.toLowerCase()).toBe(network().savings);
  expect((await w.see(ben)).savings?.worth).toBe(before.savings?.worth);
  await w.ok(ben, call.SAVINGS_SIGN, { at: { id }, body: { signatures: await w.signed(ben, toSign) } });
  await w.settled(ben, (inside) => inside >= usd(900) - 3n);
  expect((await w.fill(ben, '850')).state).toBe('there');
  expect(await by(ben, older)).toEqual({ older: 1, now: 2 });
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

const PAY_WITH = parseAbi([
  'function payWith(address person, address pool, uint256 amount, (address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce) payment, bytes signature)',
]);
const SHARES = parseAbi(['function balanceOf(address owner) view returns (uint256)']);
/** A payment that they signed, as somebody hands it to our contract who wants savings to pay `out` of it. Our service knows of what the wallet pays: `told`. */
async function handedIn(who: Human, amount: string, out: number, told = amount): Promise<{ order: Order; data: Hex }> {
  const order = await w.order();
  expect(await w.takes(who, told, order)).toBeNull();
  const { message, signature } = await w.payment(who, amount, order);
  const { pool } = await w.own(who);
  const args = [who.wallet.address, pool, usd(out), message, signature] as const;
  return { order, data: encodeFunctionData({ abi: PAY_WITH, functionName: 'payWith', args }) };
}

// Catches: somebody who holds a payment that a person signed, and chooses that it is paid out of their savings although their wallet has enough.
it('a payment that somebody else hands in never comes out of savings, and the wallet pays it', async () => {
  const kim = await w.saver(1_000, '300');
  const had = await w.chain.has(SHOP);
  const { order, data } = await handedIn(kim, '250', 250);
  const { pool } = await w.own(kim);
  const shares = () => network().client.readContract({ address: pool, abi: SHARES, functionName: 'balanceOf', args: [kim.wallet.address] });
  const before = await shares();
  expect(before).toBeGreaterThan(0n);
  await expect(w.chain.stranger(network().savings, data)).rejects.toThrow();
  await w.collect(kim, '250', order);
  expect((await w.chain.has(SHOP)) - had).toBe(usd(250));
  expect([await w.has(kim), await shares()]).toEqual([usd(50), before]);
});

// Catches: savings at the contract before this one that don't know what a payment took out of them, because nobody of ours sent it.
it('at our second contract such a payment still comes out of wallet and savings at once, and both show it', async () => {
  const kim = await w.person({ dollars: 1_000 });
  await w.onAnOlder(kim, SECOND, { keep: '200' });
  await w.settled(kim);
  const had = await w.chain.has(SHOP);
  const { data } = await handedIn(kim, '700', 500, '200');
  await w.chain.stranger(SECOND, data);
  expect((await w.chain.has(SHOP)) - had).toBe(usd(700));
  expect(await w.has(kim)).toBe(0n);
  await expect(w.chain.stranger(SECOND, data)).rejects.toThrow();
  // And what stays ready as cash comes back after it: 500 for the payment, then 200.
  const seen = await w.look(kim, 'savings to know of it', (one) => one.savings?.takenOut === '700' && one.free === '200');
  expect(units(seen.savings?.worth ?? '0')).toBeGreaterThanOrEqual(usd(100) - 3n);
  expect(units(seen.savings?.earned ?? '-9')).toBeGreaterThanOrEqual(-3n);
});
