import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { createTestClient, createWalletClient, http, parseEther } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { moneyGate } from '../src/real-money.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** Where nobody here can send, what goes back is sent by the seller's own wallet too. No key of ours has any part in it. */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  w.sender(null);
  await w.start();
});
afterEach(() => w.frozen.clear());
afterAll(() => w.stop());

const transport = () => http(w.chain.url);
const coins = (address: `0x${string}`, value: bigint) =>
  createTestClient({ mode: 'anvil', chain: baseSepolia, transport: transport() }).setBalance({ address, value });
/** Exactly what the service handed out, from that person's own wallet, as a wallet app sends it. */
async function sends({ wallet: account }: Pick<Stranger, 'wallet'>, { to, data }: call.ToSend, gas?: bigint): Promise<`0x${string}`> {
  await coins(account.address, parseEther('1'));
  const own = createWalletClient({ account, chain: baseSepolia, transport: transport() });
  return own.sendTransaction({ to: to as `0x${string}`, data: data as `0x${string}`, ...(gas === undefined ? {} : { gas }) });
}
const came = async (seller: Human, code: string): Promise<call.Came> => {
  const [one] = (await w.ok(seller, call.SALE_READ, { params: { code } })).came;
  if (!one) throw new Error('nothing came');
  return one;
};
/** A sale that somebody has paid, and that nothing can take back any more unless `final` says otherwise. */
async function paid(name: string, amount = '20', { final = true, own = false } = {}) {
  const [seller, buyer] = await Promise.all([own ? w.seller(name) : w.person(name), w.stranger(500)]);
  const { code } = await w.offer(seller, { kind: 'sale', title: 'Two coffees', amount });
  const id = await w.buy(buyer, code);
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  if (send === null) throw new Error('nothing to send');
  await sends(buyer, send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  if (final) {
    await w.finish();
    await w.until('it to be final', buyer, id, (p) => p.payments[0]?.state === 'paid');
  }
  return { seller, buyer, code, id, came: await came(seller, code) };
}
const begins = (seller: Human, payment: string, amount: string, left: string, id: string = randomUUID()) => ({
  id,
  asked: { params: { id: payment }, body: { id, amount, left } },
  make: () => w.ok(seller, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left } }),
});
/** Looked at, signed, and not sent yet. */
async function signed(seller: Human, payment: string, amount: string, left: string) {
  const { id, make } = begins(seller, payment, amount, left);
  const { toSign } = await make();
  const back = await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  return { id, back };
}
const look = (seller: Human, id: string) => w.ok(seller, call.BACK_SEND, { params: { id } });
const toSend = async (seller: Human, id: string): Promise<call.ToSend> => {
  const { send } = await look(seller, id);
  if (send === null) throw new Error('nothing to send');
  return send;
};
const wentBack = (seller: Human, buyer: Stranger) => w.chain.transfers(seller.wallet.address, buyer.wallet.address);

// Catches: a refund that needs a key of ours, goes twice by pressing twice or on two devices, or is said to be on its way before anybody sent it.
it('the seller’s own wallet sends it, once however often they press, and nothing of ours ever does', async () => {
  const { seller, buyer, code, id, came: pay } = await paid('roaster');
  expect(pay).toMatchObject({ ownBack: true, left: '20', toSend: null });
  const { id: back } = await signed(seller, pay.id, '20', '20');
  // Signed and not sent: it is kept for that, and the buyer isn't told that anything comes.
  await w.rounds(4);
  expect(await wentBack(seller, buyer)).toEqual([]);
  expect(await came(seller, code)).toMatchObject({ left: '0', back: '0', backComing: '0', toSend: { back, amount: '20', over: false } });
  expect((await w.read(buyer, id)).payments[0]).toMatchObject({ state: 'paid', back: '0', backComing: '0' });

  const [phone, laptop] = [await toSend(seller, back), await toSend(seller, back)];
  expect(phone).toEqual(laptop);
  const hash = await sends(seller, phone);
  // The other device, or the answer that got lost: the token has taken its number, so this one moves nothing.
  await sends(seller, laptop, 200_000n);
  await until('the refund to be seen', () => came(seller, code), { good: (c) => c.back === '20' });
  expect((await w.chain.read.getTransaction({ hash })).from).toBe(seller.wallet.address.toLowerCase());
  expect((await look(seller, back)).send).toBeNull();
  await w.finish();
  const now = await w.until('the buyer to see it', buyer, id, (p) => p.payments[0]?.back === '20' && p.payments[0].backAt !== null);
  expect(now.payments[0]?.backComing).toBe('0');
  expect(await wentBack(seller, buyer)).toEqual([usd(20)]);
  expect([await w.balance(buyer), await w.balance(seller)]).toEqual([usd(500), 0n]);
  // The same first press once more, long after: the same refund, with nothing to sign and nothing to send.
  expect(await w.no(seller, call.BACKS_CREATE, begins(seller, pay.id, '20', '0').asked)).toBe('409 get_paid.more_than_came');
});

// Catches: more going back in parts, or side by side on two devices, than ever came.
it('parts never add up to more than what was paid, also when two are signed side by side', async () => {
  const { seller, buyer, code, came: pay } = await paid('weaver');
  const [a, b] = [begins(seller, pay.id, '12.5', '20'), begins(seller, pay.id, '12.5', '20')];
  const [one, two] = [await a.make(), await b.make()];
  const signs = async (id: string, { toSign }: typeof one) => ({ params: { id }, body: await w.signed(seller.wallet, toSign) });
  await w.ok(seller, call.BACK_SIGN, await signs(a.id, one));
  expect(await w.no(seller, call.BACK_SIGN, await signs(b.id, two))).toMatch(/^409 get_paid\.(more_than_came|over|not_enough)$/);
  expect(await w.no(seller, call.BACK_SEND, { params: { id: b.id } })).toBe('409 get_paid.over');
  await sends(seller, await toSend(seller, a.id));
  await until('the first part', () => came(seller, code), { good: (c) => c.back === '12.5' });
  expect(await w.no(seller, call.BACKS_CREATE, begins(seller, pay.id, '7.51', '7.5').asked)).toBe('409 get_paid.more_than_came');
  const rest = await signed(seller, pay.id, '7.5', '7.5');
  await sends(seller, await toSend(seller, rest.id));
  await until('the rest', () => came(seller, code), { good: (c) => c.back === '20' && c.left === '0' });
  expect((await wentBack(seller, buyer)).reduce((all, units) => all + units, 0n)).toBe(usd(20));
});

// Catches: money given back for a payment that the network then takes away.
it('nothing can go back before the payment itself is there for good', async () => {
  const { seller, buyer, came: pay } = await paid('early', '20', { final: false });
  const { id } = await signed(seller, pay.id, '20', '20');
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.refund_waits');
  expect(await wentBack(seller, buyer)).toEqual([]);
});

// Catches: a second refund while the first can still land, and a sale whose money is stuck because somebody signed and walked away.
it('one that nobody sent is free again only once the network can’t take it any more', async () => {
  const { seller, buyer, code, came: pay } = await paid('baker');
  const { id } = await signed(seller, pay.id, '20', '20');
  const late = await toSend(seller, id);
  expect(await w.no(seller, call.BACKS_CREATE, begins(seller, pay.id, '20', '20').asked)).toBe('409 get_paid.more_than_came');
  await w.wait(601n);
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
  await w.finish();
  await until('it to be free again', () => came(seller, code), { good: (c) => c.left === '20' && c.toSend === null });
  expect((await w.ok(seller, call.MORNING_READ)).needs).toMatchObject([{ what: 'back', payment: pay.id }]);
  // The old one, sent from a wallet that had it lying open all the while.
  await sends(seller, late, 200_000n);
  const again = await signed(seller, pay.id, '20', '20');
  await sends(seller, await toSend(seller, again.id));
  await until('the new one', () => came(seller, code), { good: (c) => c.back === '20' });
  expect(await wentBack(seller, buyer)).toEqual([usd(20)]);
});

// Catches: another person's refund read, signed or fetched.
it('nobody else can fetch it, and only the seller’s signature counts', async () => {
  const { seller, buyer, came: pay } = await paid('potter');
  const other = await w.person('stranger-there', 100);
  const { id, make } = begins(seller, pay.id, '20', '20');
  const { toSign } = await make();
  expect(await w.no(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(other.wallet, toSign) })).toBe(
    '400 get_paid.signature_wrong',
  );
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  expect(await w.no(other, call.BACK_SEND, { params: { id } })).toBe('404 get_paid.not_found');
  expect(await w.no(null, call.BACK_SEND, { params: { id } })).toMatch(/^401 /);
  expect(await wentBack(seller, buyer)).toEqual([]);
});

// Catches: a refund that whoever got into an account signed, and that goes once its owner has frozen it or opened it again.
it('a freeze keeps it back, and what was signed before never goes afterwards', async () => {
  const { seller, code, came: pay } = await paid('florist');
  const { id } = await signed(seller, pay.id, '20', '20');
  w.frozen.add(seller.id);
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.frozen');
  w.frozen.clear();
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
  expect(await came(seller, code)).toMatchObject({ back: '0', toSend: { over: true } });
});

// Catches: coins in a seller's wallet that nobody sent, as 100 ETH lay in one after a refund of $9.80 (the beta, 1 Jan 2027).
it('a refund never makes a seller richer: who can pay the fee gets nothing, and who can’t is sent a little', async () => {
  const has = (who: Human) => w.chain.read.getBalance({ address: who.wallet.address });
  const { seller, came: pay } = await paid('brewer');
  const own = parseEther('0.005754428189725549');
  await coins(seller.wallet.address, own);
  const first = await signed(seller, pay.id, '5', '20');
  await toSend(seller, first.id);
  expect(await has(seller)).toBe(own);

  const { seller: poor, came: other } = await paid('cobbler');
  await coins(poor.wallet.address, 7n);
  const from = await w.chain.read.getBlockNumber({ cacheTime: 0 });
  const { id } = await signed(poor, other.id, '20', '20');
  await toSend(poor, id);
  const now = await has(poor);
  expect(now).toBeGreaterThan(7n);
  expect(now).toBeLessThanOrEqual(parseEther('0.003'));
  // Every one of them came in a transaction that the network shows.
  let sent = 0n;
  for (let n = from + 1n; n <= (await w.chain.read.getBlockNumber({ cacheTime: 0 })); n += 1n)
    for (const one of (await w.chain.read.getBlock({ blockNumber: n, includeTransactions: true })).transactions)
      if (one.to?.toLowerCase() === poor.wallet.address.toLowerCase()) sent += one.value;
  expect(now).toBe(7n + sent);
});

// Catches: a seller who signs, and then reads in their wallet that it can't pay the network.
it('without coins for the fee it says so before anything is signed, and nothing is kept for it', async () => {
  const { seller, code, came: pay } = await paid('tailor');
  const { practice } = w.app;
  Object.assign(w.app, { practice: null });
  try {
    await coins(seller.wallet.address, 0n);
    const first = begins(seller, pay.id, '20', '20');
    const { status, json } = await w.ask(seller, call.BACKS_CREATE, first.asked);
    expect([status, JSON.stringify(json)]).toEqual([409, expect.stringContaining('get_paid.no_fee')]);
    expect(await came(seller, code)).toMatchObject({ left: '20', toSend: null });
    await coins(seller.wallet.address, parseEther('0.01'));
    const { id } = await signed(seller, pay.id, '20', '20');
    await coins(seller.wallet.address, 0n);
    expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.no_fee');
  } finally {
    Object.assign(w.app, { practice });
  }
});

// Catches: a fee that is paid for nothing, because the dollars left that wallet after they signed.
it('a wallet that has less by now is told so before it sends', async () => {
  const { seller, came: pay } = await paid('smith');
  const { id } = await signed(seller, pay.id, '20', '20');
  await w.chain.empty(seller.wallet.address);
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.not_enough');
});

// Catches: a seller who presses again and again at “can't see the network”, while their own money or limit stands in the way.
it('says what stands in the way while the money isn’t free, and hands nothing out', async () => {
  const { seller, came: pay } = await paid('cobbler');
  const { id } = await signed(seller, pay.id, '20', '20');
  const row = w.app.sql`given = ${id}`;
  await w.app.sql`UPDATE payments SET asks = true WHERE ${row}`;
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('503 get_paid.network_unseen');
  await w.app.sql`UPDATE payments SET problem = 'money', no_code = 'money.not_enough' WHERE ${row}`;
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.not_enough');
  await w.app.sql`UPDATE payments SET problem = 'paused', no_code = 'money.over_day' WHERE ${row}`;
  expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over_day');
  await w.app.sql`UPDATE payments SET asks = false, problem = NULL, no_code = NULL WHERE ${row}`;
  expect((await look(seller, id)).send).not.toBeNull();
});

// Catches: real dollars given back before both founders have opened it.
it('on every real network the lock refuses a refund before there is anything to sign, and before it is sent', async () => {
  const { seller, came: pay } = await paid('mason', '20', { own: true });
  const { gate } = w.app;
  const { id } = await signed(seller, pay.id, '5', '20');
  try {
    for (const chainId of [1, 10, 137, 8_453, 42_161]) {
      Object.assign(w.app, {
        gate: moneyGate({ ...w.app, time: () => w.app.head?.time ?? null }, chainId, {
          env: { APP_ENV: 'prod' },
          builtFrom: () => 'a'.repeat(40),
        }),
      });
      const { status, json } = await w.ask(seller, call.BACKS_CREATE, begins(seller, pay.id, '5', '15').asked);
      expect([chainId, status]).toEqual([chainId, 403]);
      expect(JSON.stringify(json)).toContain('get_paid.real_money_shut');
      expect(JSON.stringify(json)).not.toContain('typedData');
      expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('403 get_paid.real_money_shut');
    }
  } finally {
    Object.assign(w.app, { gate });
  }
  expect((await look(seller, id)).send).not.toBeNull();
});
