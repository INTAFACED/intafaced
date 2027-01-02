import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { expect, it } from 'vitest';
import { until, usd, World } from './support/world.js';

it('the buyer and seller can find the same till receipt after both answers were lost', async () => {
  const w = await World.create({ town: false });
  try {
    await w.start();
    const shop = await w.person('corner_cafe');
    const buyer = await w.person('alex', 10);
    const other = await w.person('sam', 10);
    const { code } = await w.offer(shop, { kind: 'sale', title: 'Flat white', amount: '4.50', shop: 'Corner Café' });
    const read = () => w.ok(shop, call.SALE_READ, { params: { code } });
    const id = randomUUID();
    const { toSign } = await w.ok(buyer, call.BUYS_CREATE, { params: { code }, body: { id } });
    const proof = { params: { id }, body: await w.signed(buyer.wallet, toSign) };
    await w.ok(buyer, call.BUY_SIGN, proof);
    await w.ok(buyer, call.BUY_SIGN, proof);
    const paid = await until('the till receipt', read, { good: (s) => s.offer.paid && s.came.length === 1 });
    const receipt = paid.came[0]?.id ?? '';
    await w.finish();
    const mine = () => w.read(buyer, id);
    const bought = await until('the buyer’s receipt', mine, { good: (p) => p.payments[0]?.final === true });
    expect(bought.payments.map((p) => p.id)).toEqual([receipt]);
    expect(await w.balance(buyer)).toBe(usd(5.5));
    expect(await w.no(other, call.SALE_READ, { params: { code } })).toBe('404 get_paid.not_found');
    const publicPage = JSON.stringify(await w.ok(null, call.PAGE_READ, { params: { code } }));
    expect(publicPage).not.toContain(receipt);
    expect(publicPage).not.toContain(buyer.wallet.address);
    expect((await w.ok(other, call.MORNING_READ)).buys).toHaveLength(0);

    const back = randomUUID();
    const refund = await w.ok(shop, call.BACKS_CREATE, { params: { id: receipt }, body: { id: back, amount: '4.5', left: '4.5' } });
    const signed = { params: { id: back }, body: await w.signed(shop.wallet, refund.toSign) };
    await w.ok(shop, call.BACK_SIGN, signed);
    await w.ok(shop, call.BACK_SIGN, signed);
    await until('the return', read, { good: (s) => s.came[0]?.back === '4.5' });
    await w.finish();
    const returned = await until('the refund to reach both phones', mine, { good: (p) => p.payments[0]?.backAt != null });
    const seller = await read();
    expect(seller.came.map(({ id, backAt }) => [id, backAt])).toEqual([[receipt, returned.payments[0]?.backAt]]);
    expect(await w.chain.transfers(buyer.wallet.address, shop.wallet.address)).toEqual([usd(4.5)]);
    expect(await w.chain.transfers(shop.wallet.address, buyer.wallet.address)).toEqual([usd(4.5)]);
    expect(await w.balance(buyer)).toBe(usd(10));
    expect(await w.balance(shop)).toBe(0n);
  } finally {
    await w.stop();
  }
});
