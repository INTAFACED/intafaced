import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { moneyDoor, type MoneyDoor } from '@intafaced/money-contract';
import { createTestClient, createWalletClient, http, parseEther } from 'viem';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Promises } from '../src/promises.js';
import type { Money } from './support/money.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** A refund in the seconds after a sale is paid. As on the beta, svc-money looks at the network less often than get paid, and a question is asked again only after 20 seconds. */
let w: World;
let money: Money;
beforeAll(async () => {
  w = await World.create({ town: false });
  Object.assign(w.env, { GET_PAID_SENDS: 'buyer', GET_PAID_RETRY_SECONDS: '20' });
  money = await w.withMoney({ pollMs: 1_500 });
  await w.start();
});
afterAll(() => w?.stop());

async function sends({ wallet: account }: Pick<Stranger, 'wallet'>, send: call.ToSend | null): Promise<void> {
  if (send === null) throw new Error('nothing to send');
  const transport = http(w.chain.url);
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value: parseEther('1') });
  const own = createWalletClient({ account, chain: baseSepolia, transport });
  await own.sendTransaction({ to: send.to as `0x${string}`, data: send.data as `0x${string}` });
}
/** Paid a moment ago, as the till says it. `first`: what happens while the network could still undo it. */
async function paid(
  seller: Human,
  buyer: Human | Stranger,
  first: (came: call.Came) => Promise<void> = async () => undefined,
): Promise<call.Came> {
  const { code } = await w.offer(seller, { kind: 'sale', title: 'Two coffees', amount: '20' });
  const id = await w.buy(buyer, code);
  if ('browser' in buyer) await sends(buyer, (await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send);
  await w.until('it to arrive', buyer, id, (p) => p.payments[0]?.state === 'arrived');
  const [early] = (await w.ok(seller, call.SALE_READ, { params: { code } })).came;
  if (early) await first(early);
  await w.chain.finish();
  await w.until('it to be final', buyer, id, (p) => p.payments[0]?.state === 'paid');
  const [one] = (await w.ok(seller, call.SALE_READ, { params: { code } })).came;
  if (!one) throw new Error('nothing came');
  return one;
}
async function signed(seller: Human, payment: string): Promise<string> {
  const id = randomUUID();
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount: '2.5', left: '20' } });
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  return id;
}
const wentBack = (seller: Human, buyer: Human | Stranger) => w.chain.transfers(seller.wallet.address, buyer.wallet.address);

// Catches: a seller who holds to refund right after “Paid” and reads that nobody can see the network, because svc-money sees the same block a moment later.
it.each(['a stranger', 'somebody with an account'])('held right after a sale of %s is paid, it goes out with one hold', async (who) => {
  const seller = await w.person('roaster');
  const buyer = who === 'a stranger' ? await w.stranger(100) : await w.person('guest', 100);
  const back = await signed(seller, (await paid(seller, buyer)).id);
  await sends(seller, (await w.ok(seller, call.BACK_SEND, { params: { id: back } })).send);
  await until('the refund', () => wentBack(seller, buyer), { good: (all) => all.length > 0 });
  expect(await wentBack(seller, buyer)).toEqual([usd(2.5)]);
});

// Catches: a refund given back at once whose yes of svc-money was asked too early and then never again, and money that it goes on keeping after a cancel.
it.each(['a stranger', 'somebody with an account'])('given back to %s before the sale is final, it goes out once it is', async (who) => {
  const seller = await w.person('potter');
  const buyer = who === 'a stranger' ? await w.stranger(100) : await w.person('visitor', 100);
  let back = '';
  await paid(seller, buyer, async ({ id }) => {
    const wrong = await signed(seller, id);
    await w.ok(seller, call.BACK_CANCEL, { params: { id: wrong } });
    back = await signed(seller, id);
    expect(await w.no(seller, call.BACK_SEND, { params: { id: back } })).toBe('409 get_paid.refund_waits');
  });
  await sends(seller, (await w.ok(seller, call.BACK_SEND, { params: { id: back } })).send);
  await until('the refund', () => wentBack(seller, buyer), { good: (all) => all.length > 0 });
  expect(await wentBack(seller, buyer)).toEqual([usd(2.5)]);
});

// Catches: “We can’t see the network” over a payment that only isn’t there for good yet, and a refund handed out without the yes.
it('while svc-money doesn’t see the payment for good, the seller reads that, and nothing is handed out', async () => {
  const [seller, buyer] = [await w.person('weaver'), await w.stranger(100)];
  const payment = await paid(seller, buyer);
  const real = moneyDoor({ s2s: undefined, url: money.url, service: 'svc-get-paid', secret: money.secret, timeoutMs: 20_000 });
  const { promises, sql, settings } = w.app;
  const log = { warn: () => undefined, error: () => undefined };
  const answers = async (take: MoneyDoor['take']) => {
    const other = new Promises({ sql, settings, log, door: { ...real, take } });
    other.told = true;
    Object.assign(w.app, { promises: other });
  };
  try {
    await answers(async () => ({ ok: false, code: 'money.refund_early' }));
    const id = await signed(seller, payment.id);
    expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.refund_waits');
    // A no that is for good ends it, and says which one it was.
    await answers(async () => ({ ok: false, code: 'money.refund_too_much' }));
    expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.more_than_came');
    expect(await w.no(seller, call.BACK_SEND, { params: { id } })).toBe('409 get_paid.over');
    expect(await wentBack(seller, buyer)).toEqual([]);
  } finally {
    Object.assign(w.app, { promises });
  }
});
