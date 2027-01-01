import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { expect, it } from 'vitest';
import { until, World, type Human } from './support/world.js';

// Catches: a file for the accountant that misses a payment, counts one twice, forgets a refund, or holds somebody else's.
it('till and link stand in one book, each payment and each refund once, and it adds up to the cent', async () => {
  const w = await World.create({ town: false });
  try {
    await w.start();
    const shop = await w.person('corner_cafe');
    const other = await w.person('other_shop');
    const buyer = await w.person('alex', 200);
    const sell = async (seller: Human, offer: Record<string, unknown>): Promise<string> => {
      const { code } = await w.offer(seller, offer);
      const id = randomUUID();
      const { toSign } = await w.ok(buyer, call.BUYS_CREATE, { params: { code }, body: { id } });
      await w.ok(buyer, call.BUY_SIGN, { params: { id }, body: await w.signed(buyer.wallet, toSign) });
      const sale = await until('the payment', () => w.ok(seller, call.SALE_READ, { params: { code } }), {
        good: (s) => s.came.length === 1,
      });
      return sale.came[0]?.id ?? '';
    };
    const year = { params: { from: '1735689600', to: '1767225600' } };
    const ahead = Math.floor(Date.now() / 1000) + 200 * 86_400;
    const now = { params: { from: `${ahead - 365 * 86_400}`, to: `${ahead}` } };
    const coffee = await sell(shop, { kind: 'sale', title: 'Order 1042', amount: '19.99', shop: 'Corner Café' });
    const hour = await sell(shop, { kind: 'once', title: 'One hour', amount: '120.01' });
    await sell(other, { kind: 'once', title: 'Not theirs', amount: '33' });
    // Two that nobody paid: one only looked at, one not even that.
    const { code } = await w.offer(shop, { kind: 'sale', title: 'Order 1043', amount: '5' });
    await w.ok(buyer, call.BUYS_CREATE, { params: { code }, body: { id: randomUUID() } });
    await w.offer(shop, { kind: 'sale', title: 'Order 1044', amount: '6' });
    await w.finish();

    const back = randomUUID();
    const refund = await w.ok(shop, call.BACKS_CREATE, { params: { id: coffee }, body: { id: back, amount: '7.49', left: '19.99' } });
    await w.ok(shop, call.BACK_SIGN, { params: { id: back }, body: await w.signed(shop.wallet, refund.toSign) });
    const book = await until('the refund in the book', () => w.ok(shop, call.BOOK_READ, now), { good: (b) => b.lines.length === 3 });
    expect(book.lines.map((l) => [l.did, l.id, l.for, l.shop, l.amount, l.of])).toEqual([
      ['sale', coffee, 'Order 1042', 'Corner Café', '19.99', null],
      ['sale', hour, 'One hour', null, '120.01', null],
      ['refund', back, 'Order 1042', 'Corner Café', '7.49', coffee],
    ]);
    expect([book.got, book.back, book.net]).toEqual(['140', '7.49', '132.51']);
    // The same dollars as in the wallet, and as on the seller's own page.
    expect(await w.balance(shop)).toBe(132_510_000n);
    const { parts } = await w.ok(shop, call.MORNING_READ);
    expect([parts?.got, parts?.back]).toEqual([book.got, book.back]);

    expect((await w.ok(shop, call.BOOK_READ, year)).lines).toEqual([]);
    expect(await w.no(shop, call.BOOK_READ, { params: { from: '0', to: '1767225600' } })).toBe('400 get_paid.input_invalid');
    expect(await w.no(null, call.BOOK_READ, now)).toBe('401 get_paid.sign_in');
  } finally {
    await w.stop();
  }
});
