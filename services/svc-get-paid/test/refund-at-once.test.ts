import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** The cashier typed too much and the guest still stands there: given back at once, while the network could still undo the sale. Here the seller's own wallet sends it. */
let w: World;
const create = async (): Promise<World> => {
  const world = await World.create({ town: false });
  world.env.GET_PAID_SENDS = 'buyer';
  world.sender(null);
  return world;
};
beforeAll(async () => {
  w = await create();
  await w.start();
});
afterAll(() => w?.stop());

async function sends(world: World, { wallet: account }: Pick<Stranger, 'wallet'>, send: call.ToSend | null, gas?: bigint): Promise<void> {
  if (send === null) throw new Error('nothing to send');
  const transport = http(world.chain.url);
  const value = parseEther('1');
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value });
  const own = createWalletClient({ account, chain: baseSepolia, transport });
  await own.sendTransaction({ to: send.to as `0x${string}`, data: send.data as `0x${string}`, ...(gas === undefined ? {} : { gas }) });
}
/** $20 that came a moment ago, and that the network could still take back. */
async function received(name: string, world = w) {
  const [seller, buyer] = await Promise.all([world.person(name), world.stranger(500)]);
  const { code } = await world.offer(seller, { kind: 'sale', title: 'Two coffees', amount: '20' });
  const id = await world.buy(buyer, code);
  const { send: sent } = await world.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  await sends(world, buyer, sent);
  await world.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  const came = async (): Promise<call.Came | undefined> => (await world.ok(seller, call.SALE_READ, { params: { code } })).came[0];
  const pay = await came();
  if (!pay) throw new Error('nothing came');
  const read = async () => (await world.read(buyer, id)).payments[0];
  const final = async () => {
    await world.chain.finish();
    await until('the sale to be final', came, { good: (one) => one?.final === true });
  };
  return { world, seller, buyer, code, pay, sent, came, read, final };
}
type Sold = Awaited<ReturnType<typeof received>>;
const asked = (payment: string, amount: string, left: string, id: string = randomUUID()) => ({
  params: { id: payment },
  body: { id, amount, left },
});
async function signs({ world, seller, pay }: Sold, amount: string, left: string, id?: string): Promise<string> {
  const made = asked(pay.id, amount, left, id);
  const { toSign } = await world.ok(seller, call.BACKS_CREATE, made);
  if (toSign.length > 0)
    await world.ok(seller, call.BACK_SIGN, { params: { id: made.body.id }, body: await world.signed(seller.wallet, toSign) });
  return made.body.id;
}
const handed = async ({ world, seller }: Sold, id: string) => (await world.ok(seller, call.BACK_SEND, { params: { id } })).send;
const wentBack = ({ world, seller, buyer }: Sold) => world.chain.transfers(seller.wallet.address, buyer.wallet.address);
const sumOf = (all: readonly bigint[]): bigint => all.reduce((a, b) => a + b, 0n);

// Catches: a refund that leaves while the sale can still be undone, so that the shop gives its own money; one that goes twice; and a guest who reads that
// the money is back before it has left.
it('pressed right after the sale it waits, says so to both, and goes once when the sale is final', async () => {
  const sold = await received('roaster');
  const { seller, pay, came, read, final } = sold;
  const id = await signs(sold, '20', '20');
  // The same press again, and the same one on their other phone.
  expect(await signs(sold, '20', '20', id)).toBe(id);
  await w.rounds(4);
  expect(await wentBack(sold)).toEqual([]);
  expect(await came()).toMatchObject({
    final: false,
    back: '0',
    backComing: '0',
    left: '0',
    toSend: null,
    waiting: [{ back: id, amount: '20' }],
  });
  const now = await read();
  expect(now).toMatchObject({ state: 'arrived', back: '0', backComing: '0', backAt: null, backAgreed: '20' });
  expect(Date.parse(now?.finalAt ?? '')).toBeGreaterThan(Date.parse(now?.paidAt ?? ''));
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.refund_waits');
  // More than was paid, from another phone that still shows all of it.
  expect(await w.no(seller, call.BACKS_CREATE, asked(pay.id, '20', '20'))).toBe('409 get_paid.more_than_came');
  await final();
  const [phone, laptop] = [await handed(sold, id), await handed(sold, id)];
  expect(phone).toEqual(laptop);
  await sends(w, seller, phone);
  await sends(w, seller, laptop, 200_000n);
  await until('the refund', came, { good: (one) => one?.back === '20' });
  expect(await wentBack(sold)).toEqual([usd(20)]);
  expect(await handed(sold, id)).toBeNull();
  expect((await read())?.backAgreed).toBeUndefined();
});

// Catches: two parts that come to more than the sale, and a second one that is lost behind the first.
it('a second part waits beside the first, each goes once, and never more than was paid', async () => {
  const sold = await received('weaver');
  const { seller, pay, came, read, final } = sold;
  const first = await signs(sold, '12.5', '20');
  expect(await w.no(seller, call.BACKS_CREATE, asked(pay.id, '7.51', '7.5'))).toBe('409 get_paid.more_than_came');
  expect(await w.no(seller, call.BACKS_CREATE, asked(pay.id, '5', '20'))).toBe('409 get_paid.over');
  const second = await signs(sold, '5', '7.5');
  expect((await came())?.waiting).toEqual([
    { back: first, amount: '12.5' },
    { back: second, amount: '5' },
  ]);
  expect((await read())?.backAgreed).toBe('17.5');
  await final();
  // Whichever stands there next, until nothing does.
  for (const back of ['5', '17.5']) {
    const next = (await came())?.toSend;
    await sends(w, seller, await handed(sold, next?.back ?? ''));
    await until('the next part', came, { good: (one) => one?.back === back });
    // It stands in a block that the network could still take back, so nobody reads that it is there.
    expect([(await came())?.backAt, (await read())?.backAt]).toEqual([null, null]);
    if (back === '5') {
      await w.chain.finish();
      await until('the first part for good', came, { good: (one) => one?.backAt != null });
    }
  }
  expect(await came()).toMatchObject({ left: '2.5', toSend: null });
  expect(sumOf(await wentBack(sold))).toBe(usd(17.5));
});

// Catches: two phones that open a refund at the same moment and sign both.
it('of two that are opened side by side only as much as was paid is ever signed', async () => {
  const sold = await received('potter');
  const { seller, pay, final } = sold;
  const [a, b] = [asked(pay.id, '20', '20'), asked(pay.id, '20', '20')];
  const made = [await w.ok(seller, call.BACKS_CREATE, a), await w.ok(seller, call.BACKS_CREATE, b)];
  const answers = await Promise.all(
    [a, b].map(async ({ body: { id } }, i) =>
      w.ask(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, made[i]?.toSign ?? []) }),
    ),
  );
  expect(answers.map(({ status }) => status).sort()).toEqual([200, 409]);
  await final();
  for (const { body } of [a, b]) {
    const { status, json } = await w.ask(seller, call.BACK_SEND, { params: { id: body.id } });
    if (status === 200) await sends(w, seller, (json as { send: call.ToSend }).send);
  }
  await until('the refund', () => wentBack(sold), { good: (all) => all.length > 0 });
  expect(await wentBack(sold)).toEqual([usd(20)]);
});

// Catches: one that was called off and goes all the same, and the shop's money kept for it.
it('can be cancelled until the sale is final, by its seller alone, and then never goes', async () => {
  const sold = await received('baker');
  const { seller, came, read, final } = sold;
  const id = await signs(sold, '20', '20');
  const other = await w.person('next-door');
  expect(await w.no(other, call.BACK_CANCEL, { params: { id } })).toBe('404 get_paid.not_found');
  expect(await w.no(null, call.BACK_CANCEL, { params: { id } })).toMatch(/^401 /);
  for (const press of ['once', 'twice'])
    expect([press, (await w.ok(seller, call.BACK_CANCEL, { params: { id } })).state]).toEqual([press, 'stopped']);
  expect(await came()).toMatchObject({ left: '20', toSend: null });
  expect((await came())?.waiting).toBeUndefined();
  expect((await read())?.backAgreed).toBeUndefined();
  // Nothing of it lies here any more, and nobody is reminded of it.
  const [row] = await w.app.sql<{ signature: string | null }[]>`SELECT signature FROM payments WHERE given::text = ${id}`;
  expect(row?.signature).toBeNull();
  const kept = await signs(sold, '5', '20');
  await final();
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
  expect((await w.ok(seller, call.MORNING_READ)).needs).toEqual([]);
  // Too late: from here on it can leave.
  expect(await w.no(seller, call.BACK_CANCEL, { params: { id: kept } })).toBe('409 get_paid.over');
  await sends(w, seller, await handed(sold, kept));
  await until('the other one', came, { good: (one) => one?.back === '5' });
  expect(await w.no(seller, call.BACK_CANCEL, { params: { id: kept } })).toBe('409 get_paid.over');
  expect(await wentBack(sold)).toEqual([usd(5)]);
});

// Catches: a shop that gives its own money for a sale that the network took away, and one whose money stays kept for it.
it('a sale that is taken back is never refunded, and one that comes again is refunded once', async () => {
  const sold = await received('florist');
  const { seller, buyer, sent, came, final } = sold;
  const id = await signs(sold, '20', '20');
  const [row] = await w.app.sql<{ seen_block: bigint }[]>`SELECT seen_block FROM payments WHERE id = ${sold.pay.id}`;
  const depth = Number((await w.chain.read.getBlockNumber({ cacheTime: 0 })) - (row?.seen_block ?? 0n)) + 1;
  await w.chain.automine(false);
  try {
    await w.chain.replace(depth);
    await until('the sale to be gone', came, { good: (one) => one === undefined });
  } finally {
    await w.chain.automine(true);
  }
  // The shop has other money, and it stays there.
  await w.chain.mint(seller.wallet.address, usd(50));
  await w.rounds(3);
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.refund_waits');
  expect(await wentBack(sold)).toEqual([]);
  // What the network dropped was handed in by the buyer's own wallet, so it is their wallet that hands it in again.
  await sends(w, buyer, sent);
  await until('the sale to be there again', came, { good: (one) => one !== undefined });
  await final();
  await sends(w, seller, await handed(sold, id));
  await until('the refund', came, { good: (one) => one?.back === '20' });
  expect(await wentBack(sold)).toEqual([usd(20)]);
});

// Catches: a seller who closed the app before it left and reads nowhere that it still waits, one behind many newer sales, and somebody else's that is named.
it('what waits is named with its end until it has left, to its seller alone', async () => {
  const sold = await received('grocer');
  const { seller, pay, code, final } = sold;
  const waits = async (who = seller) => (await w.ok(who, call.BACKS_WAITING)).waiting;
  expect(await waits()).toEqual([]);
  const id = await signs(sold, '12.5', '20');
  const [one, ...others] = await waits();
  const from = seller.wallet.address.toLowerCase();
  expect(one).toEqual({ back: id, payment: pay.id, code, amount: '12.5', final: false, from, until: one?.until });
  expect(others).toEqual([]);
  // Twelve hours from when they signed, and it can't be sent after that.
  const hours = (Date.parse(one?.until ?? '') - Date.parse((await w.ok(seller, call.MORNING_READ)).asOf ?? '')) / 3_600_000;
  expect(hours).toBeGreaterThan(11.9);
  expect(hours).toBeLessThanOrEqual(12);
  expect(await waits(await w.person('grocers-rival'))).toEqual([]);
  expect(await w.no(null, call.BACKS_WAITING)).toMatch(/^401 /);
  await final();
  expect(await waits()).toMatchObject([{ back: id, final: true }]);
  await sends(w, seller, await handed(sold, id));
  // Their wallet has it, so nobody reads that it still waits.
  expect(await waits()).toEqual([]);
  await until('the refund', sold.came, { good: (now) => now?.back === '12.5' });
  expect(await waits()).toEqual([]);
  const second = await signs(sold, '1', '7.5');
  expect(await waits()).toMatchObject([{ back: second, final: true }]);
  // Its time ran out.
  await w.app.sql`UPDATE payments SET valid_before = 1 WHERE given::text = ${second}`;
  expect(await waits()).toEqual([]);
});

// Catches: a refund that is forgotten, or handed out early, because our service began anew while it waited.
it('survives a restart while it waits', async () => {
  const world = await create();
  try {
    await world.startApart();
    const sold = await received('cobbler', world);
    const id = await signs(sold, '8.25', '20');
    await world.killApart();
    await world.startApart();
    await until('the sale to be read again', sold.came, { good: (one) => one?.waiting?.[0]?.back === id });
    expect(await world.no(sold.seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.refund_waits');
    await sold.final();
    await sends(world, sold.seller, await handed(sold, id));
    await until('the refund', sold.came, { good: (one) => one?.back === '8.25' });
    expect(await wentBack(sold)).toEqual([usd(8.25)]);
  } finally {
    await world.stop();
  }
});
