import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { DEPLOYER, practicePoolPlace } from '@intafaced/savings-pool';
import { createTestClient, createWalletClient, http, parseAbi, parseEther, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { ourPlaces, PAYS_OUT } from '../src/own-money.js';
import { signWith } from './practice-town/people.js';
import { USD } from './support/chain.js';
import { TRADING, until, usd, World, type Human } from './support/world.js';

/** Only a transfer from outside can be a buyer's. What the app brings back to its owner, or they bring themselves, is theirs already. */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterAll(() => w.stop());

const ERC20 = parseAbi([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
const POOL = parseAbi([
  'function deposit(uint256 units, address receiver)',
  'function withdraw(uint256 units, address receiver, address owner)',
]);
/** Somebody new. */
const wallet = (): PrivateKeyAccount => privateKeyToAccount(generatePrivateKey());
const chain = () => createTestClient({ mode: 'anvil', chain: baseSepolia, transport: http(w.chain.url) });
/** An address without a key is let act by the network, as on the beta. */
async function as(who: Address | PrivateKeyAccount) {
  const address = typeof who === 'string' ? who : who.address;
  if (typeof who === 'string') await chain().impersonateAccount({ address });
  await chain().setBalance({ address, value: parseEther('1') });
  return createWalletClient({ account: who, chain: baseSepolia, transport: http(w.chain.url) });
}
const lands = async (hash: Hex): Promise<Hex> => {
  const { status } = await w.chain.read.waitForTransactionReceipt({ hash, pollingInterval: 30 });
  expect(status).toBe('success');
  return hash;
};
async function sends(from: Address | PrivateKeyAccount, to: Human, dollars: number): Promise<Hex> {
  await w.chain.mint(typeof from === 'string' ? from : from.address, usd(dollars));
  const args = [to.wallet.address, usd(dollars)] as const;
  return lands(await (await as(from)).writeContract({ address: USD, abi: ERC20, functionName: 'transfer', args }));
}
/** As the made-up partner pays: signed by a key that only that stack has, and handed in by whoever pays out there. */
async function fromPartner(to: Human, dollars: number): Promise<Hex> {
  const signer = wallet();
  await w.chain.mint(signer.address, usd(dollars));
  const terms = {
    from: signer.address,
    to: to.wallet.address,
    units: usd(dollars),
    validAfter: 0n,
    validBefore: 2n ** 40n,
    nonce: toHex(randomUUID(), { size: 36 }).slice(0, 66) as Hex,
  };
  const signature = await signWith(signer, w.app.network.payData(terms));
  return lands(await (await as(PAYS_OUT)).sendTransaction({ to: USD, data: w.app.network.payCall(terms, signature) }));
}
/** A pool lets go of it, and somebody who works for the app asks it to. */
async function outOfSavings(to: Human, dollars: number): Promise<Hex> {
  const runner = wallet();
  const pool = practicePoolPlace(USD, wallet().address, randomUUID());
  await w.chain.stranger(DEPLOYER, pool.deployment);
  await w.chain.mint(runner.address, usd(dollars));
  const does = await as(runner);
  const units = usd(dollars);
  await lands(await does.writeContract({ address: USD, abi: ERC20, functionName: 'approve', args: [pool.address, units] }));
  await lands(await does.writeContract({ address: pool.address, abi: POOL, functionName: 'deposit', args: [units, runner.address] }));
  return lands(
    await does.writeContract({
      address: pool.address,
      abi: POOL,
      functionName: 'withdraw',
      args: [units, to.wallet.address, runner.address],
    }),
  );
}
const invoice = (seller: Human, amount = '15') => w.offer(seller, { title: 'One lesson', amount });
const read = (seller: Human, code: string) => w.ok(seller, call.SALE_READ, { params: { code } });
const asks = (code: string, tx: string, as: 'paid' | 'stray') => ({ params: { code }, body: { tx, log: 0, as } });
const sorted = (txs: readonly Hex[]) =>
  until(
    'each to be sorted',
    () => w.app.sql<{ tx: Hex; own: boolean | null }[]>`SELECT tx, own FROM loose WHERE tx IN ${w.app.sql([...txs])}`,
    { good: (rows) => rows.length === txs.length && rows.every(({ own }) => own !== null) },
  );

// Catches: a way by which the app brings somebody their own money, and that then stands on their invoice as a buyer's.
it('what the app brings back to its owner stands beside no invoice, and a buyer’s transfer beside it still does', async () => {
  const [seller, other, buyer] = [await w.person('lessons'), await w.person('friend'), await w.stranger(100)];
  const offer = await invoice(seller);
  const [second, shop] = [wallet(), wallet()];
  w.second.set(second.address.toLowerCase(), seller.id);
  Object.assign(w.app, { spends: { returns: async ({ from }: { from: string }) => ({ theirs: from === shop.address.toLowerCase() }) } });

  const places = [...ourPlaces(USD)] as Address[];
  // Links, payments out of the wallet, its two kinds of cards, both parts of one payment, the three savings contracts, and payouts.
  expect(places).toHaveLength(9);
  const own: Hex[] = [];
  for (const from of [...places, TRADING, PAYS_OUT, second, shop] as const) own.push(await sends(from, seller, 15));
  own.push(await fromPartner(seller, 15), await outOfSavings(seller, 15));
  const [friends, bought] = [await sends(other.wallet, seller, 15), await sends(buyer.wallet, seller, 15)];
  expect(
    (await sorted([...own, friends, bought]))
      .filter((one) => !one.own)
      .map((one) => one.tx)
      .sort(),
  ).toEqual([friends, bought].sort());

  expect(((await read(seller, offer.code)).loose ?? []).map(({ tx }) => tx).sort()).toEqual([friends, bought].sort());
  for (const tx of own)
    for (const how of ['paid', 'stray'] as const)
      expect(await w.no(seller, call.BY_HAND_TAKE, asks(offer.code, tx, how))).toBe('404 get_paid.not_found');
  expect((await read(seller, offer.code)).came).toEqual([]);

  // Both answers still go for what came from outside.
  const { payment } = await w.ok(seller, call.BY_HAND_TAKE, asks(offer.code, bought, 'paid'));
  await w.ok(seller, call.BY_HAND_TAKE, asks(offer.code, friends, 'stray'));
  const { came } = await read(seller, offer.code);
  expect(came.find(({ id }) => id === payment)).toMatchObject({ amount: '15', byHand: true, stray: false });
  expect(came.find(({ id }) => id !== payment)).toMatchObject({ stray: true, left: '15' });
});

// Catches: "nobody could say" taken for "a buyer".
it('a transfer that nobody can place yet stands nowhere, and is there once somebody can', async () => {
  const [seller, buyer] = [await w.person('calls'), await w.stranger(100)];
  const offer = await invoice(seller);
  w.unowned = true;
  const tx = await sends(buyer.wallet, seller, 15);
  await until('it to be read', () => w.app.sql`SELECT 1 FROM loose WHERE tx = ${tx}`, { good: (rows) => rows.length === 1 });
  await w.rounds(3);
  expect((await read(seller, offer.code)).loose).toEqual([]);
  expect(await w.no(seller, call.BY_HAND_TAKE, asks(offer.code, tx, 'paid'))).toBe('404 get_paid.not_found');
  w.unowned = false;
  await until('it to stand there', () => read(seller, offer.code), { good: (s) => s.loose?.[0]?.tx === tx });
});

// Catches: what was sorted before we knew that address, and stays a buyer's for good.
it('a transfer out of trading that once counted as a buyer’s stands there no longer', async () => {
  const [seller, buyer] = [await w.person('songs'), await w.stranger(100)];
  const offer = await invoice(seller);
  const [own, bought] = [await sends(TRADING, seller, 15), await sends(buyer.wallet, seller, 15)];
  await sorted([own, bought]);
  await w.app.sql`UPDATE loose SET own = false WHERE tx = ${own}`;
  const shown = await until('it to go', () => read(seller, offer.code), { good: (s) => s.loose?.length === 1 });
  expect(shown.loose?.map(({ tx }) => tx)).toEqual([bought]);
  expect(await w.no(seller, call.BY_HAND_TAKE, asks(offer.code, own, 'stray'))).toBe('404 get_paid.not_found');
});

// Catches: one that was taken before it was known whose it is, and that still goes out.
it('nothing goes back of a transfer that turned out to be their own, not even what was started before', async () => {
  const [seller, buyer] = [await w.person('notes'), await w.stranger(100)];
  const offer = await invoice(seller);
  const tx = await sends(buyer.wallet, seller, 15);
  await sorted([tx]);
  const { payment } = await w.ok(seller, call.BY_HAND_TAKE, asks(offer.code, tx, 'stray'));
  const back = (id: string) => ({ params: { id: payment }, body: { id, amount: '5', left: '15' } });
  const id = randomUUID();
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, back(id));
  const body = await w.signed(seller.wallet, toSign);
  // So that nobody says it anew in between.
  w.unowned = true;
  for (const own of [true, null]) {
    await w.app.sql`UPDATE loose SET own = ${own} WHERE tx = ${tx}`;
    expect(await w.no(seller, call.BACK_SIGN, { params: { id }, body })).toBe('409 get_paid.over');
    expect(await w.no(seller, call.BACKS_CREATE, back(randomUUID()))).toBe('409 get_paid.over');
  }
  w.unowned = false;
  await sorted([tx]);
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body });
});
