import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until, usd, World, type Human } from './support/world.js';

/** A sale that is paid by card is the same sale in the same list. `svc-bank` keeps the card and says how it ended. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

const newRef = () => `card:${randomUUID()}`;
type Asked = { code: string; ref: string; buyer: string; amount: string };
async function card(record: typeof call.CARD_HOLD | typeof call.CARD_SETTLE | typeof call.CARD_BACK, body: object): Promise<call.CardSale> {
  const { status, json, code } = await w.says('svc-bank', record, body);
  if (status !== 200) throw new Error(code);
  return call.cardSaleSchema.parse(json);
}
const hold = (asked: Asked) => card(call.CARD_HOLD, asked);
const settle = (ref: string, outcome: 'paid' | 'declined') => card(call.CARD_SETTLE, { ref, outcome });
const no = async (record: Parameters<typeof card>[0], body: object) => (await w.says('svc-bank', record, body)).code;
const sale = (maya: Human) => w.offer(maya, { kind: 'sale', title: 'Flat white', amount: '4.50', shop: 'Corner Café' });
const readSale = (maya: Human, code: string) => w.ok(maya, call.SALE_READ, { params: { code } });
const pageOf = (code: string) => w.ok(null, call.PAGE_READ, { params: { code } });

describe('a sale that is paid by card', () => {
  it('is one payment in the seller’s list, final at once, and the buyer finds it under what they bought', async () => {
    const [maya, sam, eve] = await Promise.all([w.person('maya'), w.person('sam'), w.person('eve')]);
    const { code } = await sale(maya);
    const asked = { code, ref: newRef(), buyer: sam.id, amount: '4.5' };
    const held = await hold(asked);
    expect(held).toMatchObject({ state: 'held', amount: '4.5', title: 'Flat white', shop: 'Corner Café', seller: maya.id });
    expect((await readSale(maya, code)).came).toEqual([]);
    // Held isn't paid yet, and nobody else can pay it meanwhile.
    expect((await pageOf(code)).shut).toBe('busy');
    // The same call again, and all of them at once, is the same payment.
    expect(await Promise.all([hold(asked), hold(asked)])).toEqual([held, held]);
    const paid = await Promise.all([settle(asked.ref, 'paid'), settle(asked.ref, 'paid')]);
    expect(paid.map((p) => [p.state, p.payment])).toEqual([1, 2].map(() => ['paid', held.payment]));
    expect((await hold(asked)).state).toBe('paid');

    const { offer, came } = await readSale(maya, code);
    expect([offer.paid, offer.got, came]).toMatchObject([
      true,
      '4.5',
      [
        {
          id: held.payment,
          how: 'card',
          ref: asked.ref,
          wallet: null,
          from: 'Paid by card',
          amount: '4.5',
          final: true,
          transaction: null,
        },
      ],
    ]);
    expect(JSON.stringify(came)).not.toContain(sam.id);
    expect((await w.ok(maya, call.MORNING_READ)).arrived).toBe('4.5');
    const [bought] = (await w.ok(sam, call.MORNING_READ)).buys;
    expect(bought).toMatchObject({ state: 'on', can: [], payments: [{ id: held.payment, how: 'card', state: 'paid', final: true }] });
    expect(await w.no(eve, call.BUY_READ, { params: { id: bought?.id ?? '' } })).toBe('404 get_paid.not_found');
    expect(await w.no(sam, call.BUY_STOP, { params: { id: bought?.id ?? '' }, body: {} })).toBe('409 get_paid.over');
  });

  it('is told apart from what a wallet paid: what was kept, what was given back, and where the rest lies', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 100)]);
    const byCard = async (amount: string) => {
      const { code } = await w.offer(maya, { kind: 'sale', title: 'Noodles', amount, shop: 'Corner Café' });
      const ref = newRef();
      await hold({ code, ref, buyer: sam.id, amount });
      await settle(ref, 'paid');
      return ref;
    };
    const byWallet = async (amount: string) => {
      const { code } = await w.offer(maya, { kind: 'sale', title: 'Noodles', amount, shop: 'Corner Café' });
      const id = await w.buy(sam, code);
      await w.until('the wallet’s money to come', sam, id, (p) => p.payments[0]?.state === 'arrived');
      await w.finish();
      return (await w.until('the wallet to have paid', sam, id, (p) => p.payments[0]?.state === 'paid')).payments[0]?.id ?? '';
    };
    const giveBack = async (id: string, { amount, left }: { amount: string; left: string }) => {
      const mine = randomUUID();
      const { toSign } = await w.ok(maya, call.BACKS_CREATE, { params: { id }, body: { id: mine, amount, left } });
      await w.ok(maya, call.BACK_SIGN, { params: { id: mine }, body: await w.signed(maya.wallet, toSign) });
    };
    const [cardAll, cardPart] = [await byCard('12.35'), await byCard('8')];
    const [walletAll, walletPart] = [await byWallet('10'), await byWallet('20.05')];
    const read = () => w.ok(maya, call.MORNING_READ);
    expect(await read()).toMatchObject({ arrived: '50.4', parts: { got: '50.4', back: '0', wallet: '30.05', spending: '20.35' } });
    await card(call.CARD_BACK, { ref: cardAll, id: randomUUID(), amount: '12.35' });
    await card(call.CARD_BACK, { ref: cardPart, id: randomUUID(), amount: '3.01' });
    await giveBack(walletAll, { amount: '10', left: '10' });
    await giveBack(walletPart, { amount: '5.04', left: '20.05' });
    const now = await until('all four to be back', read, { good: (m) => m.parts?.back === '30.4' });
    expect(now).toMatchObject({ arrived: '20', parts: { got: '50.4', back: '30.4', wallet: '15.01', spending: '4.99' } });
    // To the last cent what lies in the wallet itself.
    expect(await w.balance(maya)).toBe(usd(15.01));
  });

  it('is paid once: whoever comes with a wallet at the same moment, or while it is held, pays nothing', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam')]);
    for (let i = 0; i < 6; i++) {
      const { code } = await sale(maya);
      const tom = await w.stranger(20);
      const id = randomUUID();
      const { toSign } = await w.ok(tom, call.OPEN_BUYS_CREATE, { params: { code }, body: { id, wallet: tom.wallet.address } });
      const both = await Promise.allSettled([w.sign(tom, id, toSign), hold({ code, ref: newRef(), buyer: sam.id, amount: '4.50' })]);
      expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
      if (both[0]?.status === 'fulfilled') await w.until('the wallet’s payment', tom, id, (p) => p.state === 'on');
      else expect(await w.balance(tom)).toBe(usd(20));
    }
  });

  it('is free again when the card is declined, and what has ended doesn’t end another way', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam')]);
    const { code } = await sale(maya);
    const asked = { code, ref: newRef(), buyer: sam.id, amount: '4.50' };
    await hold(asked);
    expect((await settle(asked.ref, 'declined')).state).toBe('declined');
    expect((await settle(asked.ref, 'declined')).state).toBe('declined');
    expect(await no(call.CARD_SETTLE, { ref: asked.ref, outcome: 'paid' })).toBe('409 get_paid.over');
    expect((await hold(asked)).state).toBe('declined');
    expect((await pageOf(code)).shut).toBeNull();
    const tom = await w.stranger(20);
    await w.until('the wallet’s payment', tom, await w.buy(tom, code), (p) => p.state === 'on');
    expect(await no(call.CARD_HOLD, { ...asked, ref: newRef() })).toBe('409 get_paid.shut');
    expect((await readSale(maya, code)).came.map((c) => c.how)).toEqual(['wallet']);
  });

  it('goes back to the card, each time once, never more than was paid, and never to a wallet', async () => {
    const [maya, sam] = await Promise.all([w.person('maya', 100), w.person('sam')]);
    const { code } = await sale(maya);
    const ref = newRef();
    const { payment } = await hold({ code, ref, buyer: sam.id, amount: '4.50' });
    const back = (id: string, amount: string) => ({ ref, id, amount });
    expect(await no(call.CARD_BACK, back('b1', '1'))).toBe('409 get_paid.over');
    await settle(ref, 'paid');
    const part = back(`b1-${ref}`, '1.25');
    const twice = await Promise.all([card(call.CARD_BACK, part), card(call.CARD_BACK, part)]);
    expect(twice.map((one) => one.back)).toEqual(['1.25', '1.25']);
    expect(await no(call.CARD_BACK, { ...part, amount: '1.26' })).toBe('409 get_paid.id_used');
    expect(await no(call.CARD_BACK, back(`b2-${ref}`, '3.26'))).toBe('409 get_paid.more_than_came');
    const asked = { params: { id: payment }, body: { id: randomUUID(), amount: '1', left: '4.5' } };
    expect(await w.no(maya, call.BACKS_CREATE, asked)).toBe('409 get_paid.over');
    expect((await card(call.CARD_BACK, back(`b3-${ref}`, '3.25'))).back).toBe('4.5');
    const { offer, came } = await readSale(maya, code);
    expect([offer.got, came[0]?.back, came[0]?.left, came[0]?.backAt === null]).toEqual(['0', '4.5', '0', false]);
  });

  it('is held by the service that keeps the cards and by nobody else, for this sale and its price', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam')]);
    const { code } = await sale(maya);
    const asked = { code, ref: newRef(), buyer: sam.id, amount: '4.50' };
    for (const service of [null, 'svc-trade', 'svc-get-paid'] as const)
      for (const [record, body] of [
        [call.CARD_HOLD, asked],
        [call.CARD_SETTLE, { ref: asked.ref, outcome: 'paid' }],
        [call.CARD_BACK, { ref: asked.ref, id: 'b', amount: '1' }],
      ] as const)
        expect((await w.says(service, record, body)).code, `${service} ${record.name}`).toBe('401 get_paid.service_only');
    // Whoever is signed in and knows the address isn't a service.
    expect(await w.no(sam, call.CARD_HOLD, { body: asked })).toBe('401 get_paid.service_only');
    expect(await no(call.CARD_HOLD, { ...asked, amount: '4.49' })).toBe('409 get_paid.other_amount');
    expect(await no(call.CARD_HOLD, { ...asked, buyer: maya.id })).toBe('400 get_paid.yourself');
    expect(await no(call.CARD_HOLD, { ...asked, code: (await w.offer(maya)).code })).toBe('404 get_paid.not_found');
    expect(await no(call.CARD_SETTLE, { ref: asked.ref, outcome: 'paid' })).toBe('404 get_paid.not_found');
    await hold(asked);
    expect(await no(call.CARD_HOLD, { ...asked, buyer: randomUUID() })).toBe('409 get_paid.id_used');
    // It was held in time, so it can still be paid when the minutes are over.
    await w.app.sql`UPDATE offers SET due_at = now() WHERE code = ${code}`;
    expect((await settle(asked.ref, 'paid')).state).toBe('paid');
    // A seller whose shop has no name stands in the buyer's list as on the page they paid on.
    const nameless = await w.offer(maya, { kind: 'sale', title: 'Flat white', amount: '4.50' });
    expect((await hold({ ...asked, code: nameless.code, ref: newRef() })).shop).toBe('@maya');
    const late = await sale(maya);
    await w.app.sql`UPDATE offers SET due_at = now() WHERE code = ${late.code}`;
    expect(await no(call.CARD_HOLD, { ...asked, ref: newRef(), code: late.code })).toBe('409 get_paid.shut');
    await until('the seller to see both', () => w.ok(maya, call.MORNING_READ), { good: (m) => m.came.length === 1 });
  });
});
