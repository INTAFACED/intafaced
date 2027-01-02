import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther, type PrivateKeyAccount } from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { moneyGate } from '../src/real-money.js';
import { COMMIT, ENV, one, other, releaseFor, signedBy, stranger } from './support/founders.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/**
 * A seller only signs what goes back, and our sender takes it to the network. So a wallet that knows another network under the same name can give back too,
 * as the one on the beta that confirmed $11.00 which the guest never got (2 Jan 2027).
 */
let w: World;
const create = async (): Promise<World> => {
  const world = await World.create({ town: false });
  world.env.GET_PAID_SENDS = 'buyer';
  return world;
};
beforeAll(async () => {
  w = await create();
  await w.start();
});
afterAll(() => w?.stop());

async function sends(world: World, account: PrivateKeyAccount, send: call.ToSend | null, gas?: bigint): Promise<void> {
  if (send === null) throw new Error('nothing to send');
  const transport = http(world.chain.url);
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value: parseEther('1') });
  const own = createWalletClient({ account, chain: baseSepolia, transport });
  await own.sendTransaction({ to: send.to as `0x${string}`, data: send.data as `0x${string}`, ...(gas === undefined ? {} : { gas }) });
}
/** $20 that came a moment ago, and that the network could still take back. */
async function received(name: string, world = w, own = false) {
  const [seller, buyer] = await Promise.all([own ? world.seller(name) : world.person(name), world.stranger(500)]);
  const { code } = await world.offer(seller, { kind: 'sale', title: 'Two coffees', amount: '20' });
  const id = await world.buy(buyer, code);
  await sends(world, buyer.wallet, (await world.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send);
  await world.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  const came = async (): Promise<call.Came | undefined> => (await world.ok(seller, call.SALE_READ, { params: { code } })).came[0];
  const read = async () => (await world.read(buyer, id)).payments[0];
  const final = async () => {
    await world.chain.finish();
    await until('the sale to be final', came, { good: (one) => one?.final === true });
  };
  const pay = await came();
  if (!pay) throw new Error('nothing came');
  return { world, seller, buyer, pay, came, read, final };
}
type Sold = Awaited<ReturnType<typeof received>>;
const asks = (payment: string, amount: string, left: string) => ({ params: { id: payment }, body: { id: randomUUID(), amount, left } });
async function signs({ world, seller, pay }: Sold, amount: string, left: string): Promise<string> {
  const made = asks(pay.id, amount, left);
  const { toSign } = await world.ok(seller, call.BACKS_CREATE, made);
  await world.ok(seller, call.BACK_SIGN, { params: { id: made.body.id }, body: await world.signed(seller.wallet, toSign) });
  return made.body.id;
}
const wentBack = ({ world, seller, buyer }: { world: World; seller: Human; buyer: Stranger }) =>
  world.chain.transfers(seller.wallet.address, buyer.wallet.address);
const sentBySeller = ({ world, seller }: Sold) => world.chain.read.getTransactionCount({ address: seller.wallet.address });

// Catches: a refund that the seller’s wallet has to send, one that leaves before the sale is final, goes twice, or is “on the way” before our network has it.
it('the seller signs once, and it goes by itself once the sale is final', async () => {
  const sold = await received('roaster');
  const { seller, pay, came, read, final } = sold;
  expect(pay.ownBack).toBeUndefined();
  const wrong = await signs(sold, '5', '20');
  await w.ok(seller, call.BACK_CANCEL, { params: { id: wrong } });
  const id = await signs(sold, '11', '20');
  // A page of before asks for it all the same, and is given nothing that a wallet could send anywhere.
  expect((await w.ok(seller, call.BACK_SEND, { params: { id } })).send).toBeNull();
  await w.rounds(4);
  expect(await wentBack(sold)).toEqual([]);
  expect(await came()).toMatchObject({ back: '0', backComing: '0', left: '9', toSend: null, waiting: [{ back: id, amount: '11' }] });
  expect(await read()).toMatchObject({ state: 'arrived', back: '0', backComing: '0', backAgreed: '11', backByUs: true });
  await final();
  await until('the refund', came, { good: (one) => one?.back === '11' });
  await w.finish();
  await until('it to be there for good', read, { good: (one) => one?.backAt !== null });
  expect(await wentBack(sold)).toEqual([usd(11)]);
  expect(await sentBySeller(sold)).toBe(0);
  expect(await w.no(seller, call.BACKS_CREATE, asks(pay.id, '9.01', '9'))).toBe('409 get_paid.more_than_came');
});

// Catches: a guest whose refund was handed to another network under the same name, and who is owed it for good.
it('takes over what the seller’s wallet sent to another network, once, also if that wallet sends it here later', async () => {
  const world = await create();
  world.sender(null);
  try {
    await world.startApart();
    const sold = await received('grocer', world);
    await sold.final();
    const id = await signs(sold, '11', '20');
    const { send } = await world.ok(sold.seller, call.BACK_SEND, { params: { id } });
    // Their wallet said yes, and nothing of it is on our network.
    expect(send).not.toBeNull();
    expect(await sold.came()).toMatchObject({ backComing: '0', toSend: { back: id, amount: '11' } });
    await world.killApart();
    world.sender(generatePrivateKey());
    await world.startApart();
    await until('the refund', sold.came, { good: (one) => one?.back === '11' });
    await sends(world, sold.seller.wallet, send, 200_000n);
    await world.chain.finish();
    await until('it to be there for good', sold.read, { good: (one) => one?.backAt !== null });
    expect(await wentBack(sold)).toEqual([usd(11)]);
  } finally {
    await world.stop();
  }
});

// Catches: “on the way” over a refund that the network refuses, a seller who never hears why, and one that is lost although the money comes again.
it('without the dollars it waits and says so, and goes once they are there', async () => {
  const sold = await received('weaver');
  const { seller, came, read, final } = sold;
  const id = await signs(sold, '20', '20');
  await w.chain.empty(seller.wallet.address);
  await final();
  await until('it to say what is missing', came, { good: (one) => one?.waiting?.[0]?.short === true });
  expect(await came()).toMatchObject({ backComing: '0', back: '0', left: '0', waiting: [{ back: id, amount: '20', short: true }] });
  expect((await read())?.backComing).toBe('0');
  await w.chain.mint(seller.wallet.address, usd(50));
  await until('the refund', came, { good: (one) => one?.back === '20' });
  expect(await wentBack(sold)).toEqual([usd(20)]);
});

// Catches: our sender taking real dollars back before both founders have opened it, or counting one refund twice.
it('with real money nothing is given out to sign, and our sender asks the founders right before it sends', async () => {
  const sold = await received('mason', w, true);
  const { seller, pay, came, final } = sold;
  const id = await signs(sold, '5', '20');
  const { gate } = w.app;
  const why: string[] = [];
  const log = { warn: ({ reason }: { reason?: string }) => void why.push(reason ?? ''), error: () => undefined };
  const time = () => w.app.head?.time ?? null;
  const clock = () => new Date(Number(time() ?? 0n) * 1000);
  const opens = (file: string | null) =>
    Object.assign(w.app, {
      gate: moneyGate({ sql: w.app.sql, log: log as never, time }, 8_453, {
        env: ENV,
        builtFrom: () => COMMIT,
        readRelease: () => file,
        clock,
      }),
    });
  const release = releaseFor(seller);
  try {
    opens(null);
    await w.app.sql`UPDATE payments SET chain_id = 8453 WHERE owner = ${seller.id}`;
    expect(await w.no(seller, call.BACKS_CREATE, asks(pay.id, '5', '15'))).toBe('403 get_paid.real_money_shut');
    await final();
    for (const [reason, file] of [
      ['release_missing', null],
      ['signature_missing', await signedBy(release, one)],
      ['signature_not_a_founders', await signedBy(release, one, stranger)],
    ] as const) {
      opens(file);
      await until('our sender to ask', () => why, { good: (all) => all.at(-1) === reason });
      await w.rounds(6);
      expect(await wentBack(sold)).toEqual([]);
      expect(await came()).toMatchObject({ backComing: '0', waiting: [{ amount: '5' }] });
    }
    opens(await signedBy(release, one, other));
    await until('the refund', came, { good: (one) => one?.back === '5' });
    await w.finish();
    expect(await wentBack(sold)).toEqual([usd(5)]);
    const counted = await w.app
      .sql`SELECT 1 FROM real_money_taken WHERE key = (SELECT '8453:' || id FROM payments WHERE given::text = ${id})`;
    expect(counted).toHaveLength(1);
  } finally {
    Object.assign(w.app, { gate });
  }
});
