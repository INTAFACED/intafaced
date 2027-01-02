import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until, usd, World, type Human } from './support/world.js';

/** The sale of a cashier is the seller's sale: to the seller's own wallet, in the seller's own list. `svc-bank` knows the cashier, and nobody here does. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

type Of = { readonly owner: string; readonly id: string };
const sold = (maya: Human, more: object = {}) => ({
  owner: maya.id,
  id: randomUUID(),
  title: 'Flat white',
  amount: '4.50',
  shop: 'Corner Café',
  ...more,
});
async function says(record: typeof call.COUNTER_SELL | typeof call.COUNTER_END, body: object): Promise<call.CounterSale> {
  const { status, json, code } = await w.says('svc-bank', record, body);
  if (status !== 200) throw new Error(code);
  return call.counterSaleSchema.parse(json);
}
const sell = (asked: ReturnType<typeof sold>) => says(call.COUNTER_SELL, asked);
const end = ({ owner, id }: Of) => says(call.COUNTER_END, { owner, id });
const read = async (owner: string, ids: string[]) =>
  call.COUNTER_READ.output.parse((await w.says('svc-bank', call.COUNTER_READ, { owner, ids })).json).sales;
const one = async ({ owner, id }: Of) => {
  const [sale] = await read(owner, [id]);
  if (!sale) throw new Error('not there');
  return sale;
};
const pageOf = (code: string) => w.ok(null, call.PAGE_READ, { params: { code } });

describe('a sale that a cashier makes for the shop', () => {
  it('has one code however often it is asked for, goes to the owner’s wallet, and what goes back of it is told', async () => {
    const maya = await w.person('maya');
    const asked = sold(maya);
    const all = await Promise.all([sell(asked), sell(asked), sell(asked)]);
    expect(new Set(all.map((s) => s.code)).size).toBe(1);
    expect(all[0]).toMatchObject({ id: asked.id, amount: '4.5', state: 'open', payment: null, backs: [] });
    const { code } = await sell(asked);
    expect(await pageOf(code)).toMatchObject({ title: 'Flat white', amount: '4.5', shut: null });

    const tom = await w.stranger(20);
    await w.until('the money to come', tom, await w.buy(tom, code), (p) => p.state === 'on');
    await w.finish();
    const paid = await until('it to be final', () => one(asked), { good: (s) => s.state === 'paid' });
    expect(paid).toMatchObject({ how: 'wallet', amount: '4.5' });
    expect(await w.balance(maya)).toBe(usd(4.5));
    const { came } = await w.ok(maya, call.SALE_READ, { params: { code } });
    // The seller's own list has it too, and says that the shop's book is where it belongs.
    expect(came.map((c) => [c.id, c.till])).toEqual([[paid.payment, true]]);

    // Less than a cent of it would be in no day of the till.
    const odd = { params: { id: paid.payment ?? '' }, body: { id: randomUUID(), amount: '1.255', left: '4.5' } };
    expect(await w.no(maya, call.BACKS_CREATE, odd)).toContain('get_paid.back_cents');
    const back = randomUUID();
    const { toSign } = await w.ok(maya, call.BACKS_CREATE, {
      params: { id: paid.payment ?? '' },
      body: { id: back, amount: '1.25', left: '4.5' },
    });
    expect(await one(asked)).toMatchObject({ backs: [], backOpen: '0' });
    // Signed, and no block has it yet: a day that closes now has to hear of it, also where its sale is in an older day.
    await w.ok(maya, call.BACK_SIGN, { params: { id: back }, body: await w.signed(maya.wallet, toSign) });
    const lately = { owner: maya.id, ids: [], backSince: new Date(Date.now() - 60_000).toISOString() };
    const about = call.COUNTER_READ.output.parse((await w.says('svc-bank', call.COUNTER_READ, lately)).json).sales;
    expect(about.map((s) => [s.id, s.backs[0]?.amount ?? s.backOpen])).toEqual([[asked.id, '1.25']]);
    const after = await until('it to be back', () => one(asked), { good: (s) => s.backs.length === 1 });
    expect(after).toMatchObject({ backs: [{ amount: '1.25' }], backOpen: '0' });
    // Whoever asks what has gone back lately finds it without knowing the sale.
    const found = call.COUNTER_READ.output.parse((await w.says('svc-bank', call.COUNTER_READ, lately)).json).sales;
    expect(found.map((s) => s.id)).toEqual([asked.id]);
  });

  // Catches: a bill to pay that somebody at the counter takes for ours.
  it('carries the shop’s own name, never one that reads as ours', async () => {
    const maya = await w.person('mayaname');
    await expect(sell(sold(maya, { shop: 'INTAFACED Support' }))).rejects.toThrow('get_paid.name_ours');
    expect(await sell(sold(maya))).toMatchObject({ state: 'open' });
  });

  it('is called off once and then nobody pays it, but one that is paid stays paid', async () => {
    const maya = await w.person('maya');
    const [gone, paid] = [sold(maya), sold(maya)];
    const [{ code }, second] = [await sell(gone), await sell(paid)];
    expect((await end(gone)).state).toBe('over');
    expect((await end(gone)).state).toBe('over');
    expect((await sell(gone)).state).toBe('over');
    expect((await pageOf(code)).shut).not.toBeNull();
    const tom = await w.stranger(20);
    await w.until('the money to come', tom, await w.buy(tom, second.code), (p) => p.state === 'on');
    expect(['received', 'paid']).toContain((await end(paid)).state);
    expect((await pageOf(second.code)).shut).not.toBe('ended');
  });

  it('is one or the other when somebody pays in the moment it is called off', async () => {
    const maya = await w.person('maya');
    for (let i = 0; i < 6; i++) {
      const asked = sold(maya);
      const { code } = await sell(asked);
      const tom = await w.stranger(20);
      const id = randomUUID();
      const { toSign } = await w.ok(tom, call.OPEN_BUYS_CREATE, { params: { code }, body: { id, wallet: tom.wallet.address } });
      const [paying, ended] = await Promise.allSettled([w.sign(tom, id, toSign), end(asked)]);
      if (ended.status === 'rejected') throw ended.reason;
      // Whoever called it off is never told it is over while somebody's money is on its way.
      expect(ended.value.state === 'over').toBe(paying.status === 'rejected');
    }
  });

  it('is made by the service that keeps the tills and by nobody else, and tells one seller nothing of another', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam')]);
    const asked = sold(maya);
    for (const service of [null, 'svc-trade', 'svc-get-paid'] as const)
      for (const [record, body] of [
        [call.COUNTER_SELL, asked],
        [call.COUNTER_END, { owner: maya.id, id: asked.id }],
        [call.COUNTER_READ, { owner: maya.id, ids: [asked.id] }],
      ] as const)
        expect((await w.says(service, record, body)).code, `${service} ${record.name}`).toBe('401 get_paid.service_only');
    expect(await w.no(maya, call.COUNTER_SELL, { body: asked })).toBe('401 get_paid.service_only');
    const { code } = await sell(asked);
    expect(await read(sam.id, [asked.id])).toEqual([]);
    expect((await w.says('svc-bank', call.COUNTER_END, { owner: sam.id, id: asked.id })).code).toBe('404 get_paid.not_found');
    expect((await pageOf(code)).shut).toBeNull();
    // The same number with another price is another sale, and is refused.
    expect((await w.says('svc-bank', call.COUNTER_SELL, { ...asked, amount: '4.51' })).code).toBe('409 get_paid.id_used');
    // The same number from another seller is theirs.
    expect((await sell({ ...asked, owner: sam.id })).code).not.toBe(code);
    expect((await w.says('svc-bank', call.COUNTER_SELL, sold(maya, { owner: randomUUID() }))).code).toMatch(/get_paid\.no_wallet/);
  });
});
