import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, encodeFunctionData, http, parseAbi, parseEther, type Hex } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** Somebody copied the address and sent the dollars by themselves. Only the seller says what they were for. */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterEach(() => w.chain.automine(true));
afterAll(() => w.stop());

const ERC20 = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);
type Anyone = Pick<Stranger, 'wallet'>;
const own = async ({ wallet: account }: Anyone) => {
  const transport = http(w.chain.url);
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value: parseEther('1') });
  return createWalletClient({ account, chain: baseSepolia, transport });
};
const byHand = async (from: Anyone, to: Anyone, dollars: number): Promise<Hex> =>
  (await own(from)).writeContract({ address: USD, abi: ERC20, functionName: 'transfer', args: [to.wallet.address, usd(dollars)] });
const sends = async (from: Anyone, send: call.ToSend | null) => {
  if (send === null) throw new Error('nothing to send');
  await (await own(from)).sendTransaction({ to: send.to as Hex, data: send.data as Hex });
};
const sale = (seller: Human, amount = '15') => w.offer(seller, { kind: 'sale', title: 'Two mugs', amount });
const sold = (seller: Human, code: string) => w.ok(seller, call.SALE_READ, { params: { code } });
const loose = async (seller: Human, code: string, count = 1) =>
  (await until('what came by hand', () => sold(seller, code), { good: (s) => s.loose?.length === count })).loose ?? [];
const says = (code: string, one: call.Loose | undefined, as: 'paid' | 'stray') => ({
  params: { code },
  body: { tx: one?.tx, log: one?.log, as },
});

// Catches: a sale that waits for good although its dollars are there, and one transfer that pays twice.
it('the seller says which sale it was, once, and it is paid for good only when the network can’t take it back', async () => {
  const [seller, buyer] = [await w.person('mugs'), await w.stranger(100)];
  const [one, other] = [await sale(seller), await sale(seller)];
  const tx = await byHand(buyer, seller, 15);
  const [came] = await loose(seller, one.code);
  expect(came).toMatchObject({ tx, from: buyer.wallet.address.toLowerCase(), amount: '15', same: true });
  // Nothing is paid by it until they say so.
  expect((await sold(seller, one.code)).came).toEqual([]);

  const first = await w.ok(seller, call.BY_HAND_TAKE, says(one.code, came, 'paid'));
  expect(await w.ok(seller, call.BY_HAND_TAKE, says(one.code, came, 'paid'))).toEqual(first);
  expect(await w.no(seller, call.BY_HAND_TAKE, says(other.code, came, 'paid'))).toBe('409 get_paid.over');
  expect(await sold(seller, one.code)).toMatchObject({
    loose: [],
    came: [{ id: first.payment, amount: '15', byHand: true, final: false }],
  });
  expect((await sold(seller, other.code)).loose).toEqual([]);
  expect((await w.ok(null, call.PAGE_READ, { params: { code: one.code } })).shut).toBe('paid');

  await w.finish();
  await until('it to be final', () => sold(seller, one.code), { good: (s) => s.came[0]?.final === true });
  const id = randomUUID();
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, { params: { id: first.payment }, body: { id, amount: '5', left: '15' } });
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  await sends(seller, (await w.ok(seller, call.BACK_SEND, { params: { id } })).send);
  await until('the refund', () => sold(seller, one.code), { good: (s) => s.came[0]?.back === '5' });
  expect([await w.balance(seller), await w.balance(buyer)]).toEqual([usd(10), usd(90)]);
});

// Catches: our own payment offered as somebody's transfer, too little taken as paid, and somebody else's money that can be claimed.
it('takes no payment of ours, nothing too small, nothing from before, and nobody else’s', async () => {
  const [seller, thief, buyer] = [await w.person('cups'), await w.person('thief'), await w.stranger(100)];
  const before = await byHand(buyer, seller, 15);
  // The clock of this network runs ahead of ours. So what came before is put an hour back, once nothing reads its block again.
  await sale(seller);
  await w.finish();
  const readPast = async () => w.app.sql`SELECT 1 FROM loose l, loose_until u WHERE l.tx = ${before} AND l.block <= u.block`;
  await until('its block to be read for good', readPast, { good: (rows) => rows.length === 1 });
  await w.app.sql`UPDATE loose SET at = at - 3600 WHERE tx = ${before}`;
  const offer = await sale(seller);
  const id = await w.buy(buyer, offer.code);
  await sends(buyer, (await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send);
  await until('it to arrive', () => sold(seller, offer.code), { good: (s) => s.came.length === 1 });
  await w.rounds(4);
  expect((await sold(seller, offer.code)).loose).toEqual([]);

  const next = await sale(seller);
  await byHand(buyer, seller, 14);
  const [little] = await loose(seller, next.code);
  expect(little).toMatchObject({ amount: '14', same: false });
  expect(await w.no(seller, call.BY_HAND_TAKE, says(next.code, little, 'paid'))).toBe('409 get_paid.over');
  const theirs = await sale(thief, '14');
  expect(await w.no(thief, call.BY_HAND_TAKE, says(theirs.code, little, 'paid'))).toBe('404 get_paid.not_found');
  expect(await w.no(thief, call.BY_HAND_TAKE, says(next.code, little, 'paid'))).toBe('404 get_paid.not_found');
  // It was for nothing here: it bought nothing, and it can go back.
  await w.ok(seller, call.BY_HAND_TAKE, says(next.code, little, 'stray'));
  expect(await sold(seller, next.code)).toMatchObject({ loose: [], came: [{ amount: '14', stray: true, byHand: true, left: '14' }] });
  expect((await w.ok(null, call.PAGE_READ, { params: { code: next.code } })).shut).toBeNull();
});

// Catches: two payments for one sale, because the other one was signed and could still come.
it('waits while somebody pays by the link', async () => {
  const [seller, a, b] = [await w.person('bowls'), await w.stranger(100), await w.stranger(100)];
  const offer = await sale(seller);
  await w.buy(a, offer.code);
  await byHand(b, seller, 15);
  const [came] = await loose(seller, offer.code);
  expect(await w.no(seller, call.BY_HAND_TAKE, says(offer.code, came, 'paid'))).toBe('409 get_paid.over');
});

// Catches: a sale that stays paid although the network took the transfer back.
it('a transfer that the network takes back counts nowhere', async () => {
  const [seller, buyer] = [await w.person('plates'), await w.stranger(100)];
  const offer = await sale(seller);
  const tx = await byHand(buyer, seller, 15);
  const [came] = await loose(seller, offer.code);
  await w.ok(seller, call.BY_HAND_TAKE, says(offer.code, came, 'paid'));
  await w.chain.automine(false);
  const { blockNumber } = await w.chain.read.getTransactionReceipt({ hash: tx });
  await w.chain.another(Number((await w.chain.read.getBlockNumber({ cacheTime: 0 })) - blockNumber) + 1);
  const there = await w.chain.read.getTransactionReceipt({ hash: tx }).then(
    () => true,
    () => false,
  );
  const now = await until('the service to see it', () => sold(seller, offer.code), { good: (s) => there || (s.undone?.length ?? 0) === 1 });
  // What was on its way may stand in the first new block. Then it is paid as before, and never twice.
  expect(now.came.length).toBe(there ? 1 : 0);
});

// Catches: one transfer that pays two sales, because its transaction stands at another place in the block that took the place of its own.
it('a transfer that lands again in another block is the same one, and pays nothing a second time', async () => {
  const [seller, buyer, rival] = [await w.person('spoons'), await w.stranger(100), await w.stranger(100)];
  const [one, other] = [await sale(seller), await sale(seller)];
  const [mine, before] = [await own(buyer), await own(rival)];
  const call15 = { address: USD, abi: ERC20, functionName: 'transfer', args: [seller.wallet.address, usd(15)] } as const;
  const raw = await mine.signTransaction(
    await mine.prepareTransactionRequest({ to: USD, data: encodeFunctionData(call15), gas: 100_000n }),
  );
  const tx = await mine.sendRawTransaction({ serializedTransaction: raw });
  const [came] = await loose(seller, one.code);
  await w.ok(seller, call.BY_HAND_TAKE, says(one.code, came, 'paid'));
  const first = await w.chain.read.getTransactionReceipt({ hash: tx });

  await w.chain.automine(false);
  await w.chain.replace(Number((await w.chain.read.getBlockNumber({ cacheTime: 0 })) - first.blockNumber) + 1);
  const fee = (await w.chain.read.getGasPrice()) * 20n;
  await before.writeContract({
    address: USD,
    abi: ERC20,
    functionName: 'transfer',
    args: [seller.wallet.address, usd(14)],
    gas: 100_000n,
    maxFeePerGas: fee,
    maxPriorityFeePerGas: fee,
  });
  await mine.sendRawTransaction({ serializedTransaction: raw });
  await w.chain.mine(1);
  await w.chain.automine(true);
  const again = await w.chain.read.waitForTransactionReceipt({ hash: tx, pollingInterval: 30 });
  expect([first.logs[0]?.logIndex, again.logs[0]?.logIndex]).toEqual([0, 1]);

  expect(await loose(seller, other.code)).toMatchObject([{ amount: '14' }]);
  await w.finish();
  await until('it to be final', () => sold(seller, one.code), { good: (s) => s.came[0]?.final === true });
  expect(await loose(seller, other.code)).toMatchObject([{ amount: '14' }]);
  for (const log of [0, 1, 2])
    expect(await w.no(seller, call.BY_HAND_TAKE, says(other.code, { ...came!, log }, 'paid'))).toMatch(/over|not_found/);
});
