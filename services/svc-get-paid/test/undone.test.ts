import { randomUUID } from 'node:crypto';
import { hexOf } from '@intafaced/feature-kit';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { termsOf, type PaymentRow } from '../src/rows.js';
import { signWith } from './practice-town/people.js';
import { USD } from './support/chain.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** What the network takes back, and what it takes for something else than we asked for. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterEach(() => w.chain.automine(true));
afterAll(() => w.stop());
const rowOf = async (id: string): Promise<PaymentRow> => {
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${id}`;
  if (row === undefined) throw new Error('no row');
  return row;
};
const depthOf = async (row: PaymentRow) => Number((await w.chain.read.getBlockNumber({ cacheTime: 0 })) - (row.seen_block ?? 0n)) + 1;
const back = async (leader: Human, payment: string, amount: string, left: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(leader, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left } });
  await w.ok(leader, call.BACK_SIGN, { params: { id }, body: await w.signed(leader.wallet, toSign) });
  return toSign[0]?.id ?? '';
};
const shows = async (who: Stranger, code: string) => {
  const id = randomUUID();
  const body = { id, wallet: who.wallet.address };
  return { id, ...(await w.ok(who, call.OPEN_BUYS_CREATE, { params: { code }, body })) };
};

// Catches: money that goes back twice, because the block it was in is gone.
it('a refund that the network takes back arrives once, and its amount is never free meanwhile', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya);
  const sam = await w.stranger(50);
  const id = await w.buy(sam, offer.code);
  await w.until('arrived', sam, id, (p) => p.state === 'on');
  await w.finish();
  const { payments } = await w.until('certain', sam, id, (p) => p.payments[0]?.state === 'paid');
  await w.chain.mint(maya.wallet.address, usd(50));
  await w.finish();
  const one = await back(maya, payments[0]?.id ?? '', '50', '50');
  await until('seen', async () => (await rowOf(one)).seen, { good: (s) => s === 'paid' });
  await w.chain.automine(false);
  await w.chain.replace(await depthOf(await rowOf(one)));
  const no = await w.ask(maya, call.BACKS_CREATE, {
    params: { id: payments[0]?.id ?? '' },
    body: { id: randomUUID(), amount: '50', left: '50' },
  });
  expect(no.status).toBe(409);
  await w.chain.automine(true);
  await w.chain.mine(1);
  await until('there again', () => w.balance(sam), { good: (b) => b === usd(50) });
  await w.finish();
  await w.rounds(5);
  expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toEqual([usd(50)]);
  expect(await w.balance(maya)).toBe(usd(50));
});

// Catches: the same, because its seller took the first one back in a block that is gone.
it('a refund whose number the seller took back at the token is free again only once that is final', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya);
  const sam = await w.stranger(50);
  const id = await w.buy(sam, offer.code);
  const { payments } = await w.until('arrived', sam, id, (p) => p.state === 'on');
  const pay = payments[0]?.id ?? '';
  // Signed before the payment is final, so it waits; then it is taken back at the token.
  const one = await back(maya, pay, '50', '50');
  const row = await rowOf(one);
  const stop = w.app.network.stopData(termsOf(row));
  await w.chain.stranger(USD, w.app.network.stopCall(termsOf(row), hexOf(await signWith(maya.wallet, stop))));
  await until('seen', async () => (await rowOf(one)).seen, { good: (s) => s === 'stopped' });
  const ask = () => w.ask(maya, call.BACKS_CREATE, { params: { id: pay }, body: { id: randomUUID(), amount: '50', left: '50' } });
  expect((await ask()).status).toBe(409);
  await w.chain.replace(await depthOf(await rowOf(one)));
  await w.rounds(3);
  expect((await ask()).status).toBe(409);
  await w.finish();
  await until('back', () => w.balance(sam), { good: (b) => b === usd(50) });
  await w.finish();
  expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toEqual([usd(50)]);
});

// Catches: an invoice that is called paid by a cent, or by money for somebody else, and one that nobody can pay any more.
it('our number used for less, or for somebody else, pays nothing, and the buyer can still pay', async () => {
  const maya = await w.person('maya');
  const eve = await w.stranger();
  for (const wrong of ['less', 'somebody else']) {
    const offer = await w.offer(maya, {
      kind: 'invoice',
      to: 'Sam',
      lines: [{ words: 'One', count: 1, each: '7' }],
      amount: '7',
      dueAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    const sam = await w.stranger(50);
    const first = await shows(sam, offer.code);
    const [one] = first.toSign;
    if (one === undefined) throw new Error('nothing');
    const terms = termsOf(await rowOf(one.id));
    const other = wrong === 'less' ? { ...terms, units: 1n } : { ...terms, to: eve.wallet.address };
    await w.chain.stranger(USD, w.app.network.payCall(other, hexOf(await signWith(sam.wallet, w.app.network.payData(other)))));
    await until('seen', async () => (await rowOf(one.id)).seen, { good: (s) => s !== null });
    expect((await rowOf(one.id)).seen).toBe('stopped');
    await w.finish();
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBeNull();
    expect((await w.ok(maya, call.SALE_READ, { params: { code: offer.code } })).came).toEqual([]);
    const id = await w.buy(sam, offer.code);
    await w.until('paid', sam, id, (p) => p.state === 'on');
  }
  await w.rounds(3);
  expect((await w.ok(maya, call.MORNING_READ)).arrived).toBe('14');
});

// Catches: a shop and a guest who both read "Paid" and never hear that the network took the payment back, and a sale that counts all the same.
it('a sale that the network takes back counts for nobody, both are told, and it is paid once when it is there again', async () => {
  const shop = await w.person('corner_shop');
  const buyer = await w.person('robin', 20);
  const { code } = await w.offer(shop, { kind: 'sale', title: 'Dinner', amount: '12.4' });
  const id = randomUUID();
  const { toSign } = await w.ok(buyer, call.BUYS_CREATE, { params: { code }, body: { id } });
  await w.ok(buyer, call.BUY_SIGN, { params: { id }, body: await w.signed(buyer.wallet, toSign) });
  const sale = () => w.ok(shop, call.SALE_READ, { params: { code } });
  const mine = async () => (await w.read(buyer, id)).payments[0];
  const there = await until('in a block', sale, { good: (s) => s.came.length === 1 });
  expect([there.came[0]?.final, there.undone]).toEqual([false, []]);
  expect(await mine()).toMatchObject({ state: 'arrived', final: false });
  expect((await mine())?.undone).toBeUndefined();
  const payment = there.came[0]?.id ?? '';
  // Nothing may be built on it yet: what is given back waits for the block that nothing can take back.
  const one = await back(shop, payment, '12.4', '12.4');
  expect((await rowOf(one)).sent_at).toBeNull();

  await w.chain.automine(false);
  await w.chain.replace(await depthOf(await rowOf(payment)));
  const gone = await until('taken back', sale, { good: (s) => s.came.length === 0 });
  expect(gone.undone).toMatchObject([{ id: payment, code, kind: 'sale', amount: '12.4', again: true }]);
  expect(gone.offer).toMatchObject({ paid: false, got: '0' });
  expect((await w.ok(shop, call.MORNING_READ)).undone?.map((u) => u.id)).toEqual([payment]);
  expect(await mine()).toMatchObject({ undone: true, paidAt: null, final: false });
  // Somebody else is told neither of it nor by whom it was paid.
  expect(JSON.stringify(await w.ok(null, call.PAGE_READ, { params: { code } }))).not.toContain(payment);

  await w.chain.automine(true);
  await w.chain.mine(1);
  const again = await until('there again', sale, { good: (s) => s.came.length === 1 });
  expect(again.undone).toEqual([]);
  await w.finish();
  await until('for good, and given back', () => w.balance(buyer), { good: (b) => b === usd(20) });
  expect(await w.chain.transfers(buyer.wallet.address, shop.wallet.address)).toEqual([usd(12.4)]);
  expect(await w.chain.transfers(shop.wallet.address, buyer.wallet.address)).toEqual([usd(12.4)]);
});
