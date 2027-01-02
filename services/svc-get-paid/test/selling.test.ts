import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until, usd, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

const morning = (who: Human) => w.ok(who, call.MORNING_READ);
const back = async (leader: Human, payment: string, amount: string) => {
  const id = randomUUID();
  const left = (await morning(leader)).came.find((c) => c.id === payment)?.left ?? amount;
  const { toSign } = await w.ok(leader, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left } });
  return w.ok(leader, call.BACK_SIGN, { params: { id }, body: await w.signed(leader.wallet, toSign) });
};

describe('one link, once', () => {
  it('somebody without an account pays it, it arrives to the last unit, and nobody pays twice by pressing twice', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { amount: '49.999999' });
    const sam = await w.stranger(100);
    const page = await w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
    expect([page.amount, page.shut, page.leader.handle, page.leader.wallet]).toEqual([
      '49.999999',
      null,
      'maya',
      maya.wallet.address.toLowerCase(),
    ]);

    const id = randomUUID();
    const body = { id, wallet: sam.wallet.address, name: '@sam' };
    const [a, b] = await Promise.all([1, 2].map(() => w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body })));
    expect(a?.toSign).toEqual(b?.toSign);
    await Promise.all([1, 2, 3].map(() => w.sign(sam, id, a?.toSign ?? [])));
    await w.until('it to arrive', sam, id, (p) => p.state === 'on');
    expect(await w.balance(maya)).toBe(49_999_999n);
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([49_999_999n]);

    const now = await morning(maya);
    expect(now.arrived).toBe('49.999999');
    expect(now.came.map((c) => [c.from, c.for, c.amount, c.final])).toEqual([['@sam', 'One hour', '49.999999', false]]);
    await w.finish();
    expect((await morning(maya)).came[0]?.final).toBe(true);
  });

  // Catches: one of the two reads only an address in what moved, a stranger learns what somebody bought, or a give-back reads as a sale.
  it('both say the same of the same transaction, and nobody else hears of it', async () => {
    const [maya, sam, eve] = await Promise.all([w.person('maya'), w.person('sam', 100), w.person('eve')]);
    const offer = await w.offer(maya, { amount: '5' });
    const moved = async (who: Human) => (await w.ok(who, call.MOVED_READ)).moved;
    const id = await w.buy(sam, offer.code);
    expect([await moved(maya), await moved(sam)]).toEqual([[], []]);
    await w.until('it to arrive', sam, id, (p) => p.state === 'on');
    const hash = (await morning(maya)).came[0]?.transaction?.hash;
    expect(await moved(maya)).toEqual([{ hash, did: 'sold', who: '@sam', for: 'One hour' }]);
    // Whoever paid straight from their wallet reads the payment itself too: nothing else keeps it for them.
    const [own] = (await w.ok(sam, call.BUY_READ, { params: { id } })).payments;
    const paid = { id: own?.id, amount: '5', at: expect.any(String), final: false };
    expect(await moved(sam)).toEqual([{ hash, did: 'bought', who: '@maya', for: 'One hour', paid }]);

    await w.finish();
    await back(maya, (await morning(maya)).came[0]?.id ?? '', '2');
    await until('it to go back', () => moved(sam), { good: (all) => all.length === 2 });
    expect((await moved(maya)).map((one) => [one.did, one.who])).toEqual([
      ['gave_back', '@sam'],
      ['sold', '@sam'],
    ]);
    expect((await moved(sam)).map((one) => [one.did, one.who])).toEqual([
      ['got_back', '@maya'],
      ['bought', '@maya'],
    ]);
    // Whoever paid also reads of which payment it was, how much and when. Their seller has that in what came.
    expect((await moved(sam)).map((one) => one.back)).toEqual([{ of: own?.id, amount: '2', at: expect.any(String) }, undefined]);
    expect((await moved(sam)).map((one) => one.paid)).toEqual([undefined, { ...paid, final: true }]);
    expect((await moved(maya)).map((one) => one.back ?? one.paid)).toEqual([undefined, undefined]);
    expect(await moved(eve)).toEqual([]);
    expect(await w.no(null, call.MOVED_READ)).toMatch(/^401 /);
  });

  it('whoever has somebody else’s number finds nothing there, whatever they ask', async () => {
    const [maya, eve] = await Promise.all([w.person('maya'), w.person('eve', 100)]);
    const offer = await w.offer(maya);
    const [sam, mallory] = await Promise.all([w.stranger(100), w.stranger(100)]);
    const id = await w.buy(sam, offer.code);
    const paid = await w.until('it to arrive', sam, id, (p) => p.state === 'on');
    const payment = paid.payments[0]?.id ?? '';
    const signatures = { signatures: [{ id: payment, signature: `0x${'11'.repeat(65)}` }] };
    const params = { id };
    for (const [who, record, body] of [
      [mallory, call.OPEN_BUY_READ, undefined],
      [mallory, call.OPEN_BUY_WORDS, {}],
      [mallory, call.OPEN_BUY_STOP, {}],
      [mallory, call.OPEN_BUY_STAY, {}],
      [mallory, call.OPEN_BUY_SIGN, signatures],
      [mallory, call.OPEN_BUY_STOP_SIGN, signatures],
      [eve, call.BUY_READ, undefined],
      [eve, call.BUY_STOP, {}],
      [eve, call.BUY_SIGN, signatures],
      // The leader doesn't open their buyer's purchase either.
      [maya, call.BUY_READ, undefined],
    ] as const)
      expect(await w.no(who, record, { params, body }), record.name).toBe('404 get_paid.not_found');
    for (const [record, at, body] of [
      [call.OFFER_CHANGE, offer.id, { amount: '1' }],
      [call.MEMBERS_READ, offer.id, undefined],
      [call.MEMBERS_BRING, offer.id, { people: [{ name: 'x', paidUntil: '2030-01-01T00:00:00.000Z' }] }],
      [call.BACKS_CREATE, payment, { id: randomUUID(), amount: '1', left: '50' }],
      [call.BACK_SIGN, randomUUID(), signatures],
      [call.GROUP_READ, randomUUID(), undefined],
    ] as const)
      expect(await w.no(eve, record, { params: { id: at }, body }), record.name).toBe('404 get_paid.not_found');
    expect(await w.no(null, call.OPEN_BUY_READ, { params })).toBe('401 get_paid.key_missing');
    expect(await w.no(null, call.MORNING_READ)).toBe('401 get_paid.sign_in');
    expect((await morning(eve)).came).toEqual([]);
  });

  it('gives back once, never more than came, and only when the payment can’t be undone any more', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    const paid = await w.until('it to arrive', sam, id, (p) => p.state === 'on');
    const payment = paid.payments[0]?.id ?? '';
    const waits = await back(maya, payment, '20');
    expect([waits.state, waits.why]).toEqual(['held', 'final']);
    // Two that are open side by side and together too much: one of them is refused.
    const both = await Promise.allSettled([back(maya, payment, '30'), back(maya, payment, '30')]);
    expect(both.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      await w.no(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id: randomUUID(), amount: '0.000001', left: '0.000001' } }),
    ).toBe('409 get_paid.more_than_came');
    expect(await w.balance(sam)).toBe(0n);
    await w.finish();
    await until('it to be back', () => w.balance(sam), { good: (has) => has === usd(50) });
    expect(await w.balance(maya)).toBe(0n);
    await w.rounds(5);
    expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toHaveLength(2);
    expect((await morning(maya)).came[0]).toMatchObject({ amount: '50', back: '50', left: '0' });
  });

  // Catches: a seller whose sales and sums are gone from their lists, because a link of theirs was opened very often.
  it('however often a link is only opened, what was paid by it stands in every list and sum', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { amount: '20' });
    const sam = await w.stranger(50);
    await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on');
    const before = await morning(maya);
    await w.app.sql`
      INSERT INTO members (id, given, offer_id, buyer, wallet, name, door, request_hash, created_at)
      SELECT gen_random_uuid(), gen_random_uuid(), o.id, 'key:' || n, ${sam.wallet.address.toLowerCase()}, 'Somebody', 'door-' || o.code || n, '', now() + interval '1 second'
      FROM offers o, generate_series(1, 5001) n WHERE o.code = ${offer.code}`;
    const after = await morning(maya);
    expect([after.arrived, after.came.map((c) => c.id)]).toEqual([before.arrived, before.came.map((c) => c.id)]);
    expect(after.offers.map((o) => [o.members, o.got])).toEqual([[1, '20']]);
    const sale = await w.ok(maya, call.SALE_READ, { params: { code: offer.code } });
    expect([sale.offer.got, sale.came.map((c) => c.amount)]).toEqual(['20', ['20']]);
  });

  it('an invoice is paid once, by whoever it is for, and its lines are its amount', async () => {
    const maya = await w.person('maya');
    const bill = {
      kind: 'invoice',
      to: 'Acme',
      dueAt: '2030-01-01T00:00:00.000Z',
      amount: '30.03',
      lines: [{ words: 'Coaching', count: 3, each: '10.01' }],
    };
    const wrong = { id: randomUUID(), title: 'December', ...bill, amount: '30' };
    expect(await w.no(maya, call.OFFERS_CREATE, { body: wrong })).toBe('400 get_paid.lines_do_not_add_up');
    const offer = await w.offer(maya, bill);
    expect(offer.invoice?.number).toBe('INV-0001');
    const [sam, lee] = await Promise.all([w.stranger(100), w.stranger(100)]);
    const words = await Promise.all(
      [sam, lee].map(async (who) => {
        const id = randomUUID();
        const { toSign } = await w.ok(who, call.OPEN_BUYS_CREATE, {
          params: { code: offer.code },
          body: { id, wallet: who.wallet.address },
        });
        return { who, id, toSign };
      }),
    );
    const all = await Promise.allSettled(words.map(({ who, id, toSign }) => w.sign(who, id, toSign)));
    expect(all.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    // Until it is there somebody is paying it, and nobody says that it is paid.
    const page = () => w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
    expect(['busy', 'paid']).toContain((await page()).shut);
    await until('it to be paid', page, { good: (p) => p.shut === 'paid' });
    expect(await w.balance(maya)).toBe(30_030_000n);
  });

  it('a sale at a till is paid once, within its minutes, and its seller finds it for good', async () => {
    const [maya, eve] = await Promise.all([w.person('maya'), w.person('eve')]);
    const sale = () => w.offer(maya, { kind: 'sale', title: 'Flat white', amount: '4.50', shop: 'Corner Café' });
    const part = { id: randomUUID(), kind: 'sale', title: 'Flat white', amount: '4.505', freeDays: 0 } as const;
    expect(await w.no(maya, call.OFFERS_CREATE, { body: part })).toBe('400 get_paid.whole_cents');
    const offer = await sale();
    const page = await w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
    expect([page.shop, page.leader.handle, page.shut, page.dueAt]).toEqual(['Corner Café', 'maya', null, offer.dueAt]);
    expect(await w.no(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '1' } })).toBe('409 get_paid.over');

    const people = await Promise.all([w.stranger(50), w.stranger(50)]);
    const all = await Promise.allSettled(people.map((who) => w.buy(who, offer.code)));
    expect(all.map((one) => one.status).sort()).toEqual(['fulfilled', 'rejected']);
    await until('it to be paid', () => w.balance(maya), { good: (has) => has === usd(4.5) });
    const read = () => w.ok(maya, call.SALE_READ, { params: { code: offer.code } });
    const { offer: now, came } = await until('the seller to see it', read, { good: (s) => s.offer.paid });
    expect([now.got, came.map((c) => [c.amount, c.code, c.kind])]).toEqual(['4.5', [['4.5', offer.code, 'sale']]]);
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe('paid');
    expect(await w.no(eve, call.SALE_READ, { params: { code: offer.code } })).toBe('404 get_paid.not_found');
    // Its line stands in the morning, and it doesn't push away what else they sell.
    const { came: lines, offers } = await morning(maya);
    expect([lines.map((c) => c.id), offers]).toEqual([came.map((c) => c.id), []]);
    await back(maya, came[0]?.id ?? '', '4.5');
    // It goes once the payment is certain, and has reached them once that is certain as well.
    await w.finish();
    await until('it to go back', read, { good: (s) => s.came[0]?.back === '4.5' && s.offer.got === '0' });
    await w.finish();
    const done = await until('it to be back for good', read, { good: (s) => s.came[0]?.backAt != null });
    expect(Date.parse(done.came[0]?.backAt ?? '')).toBeGreaterThanOrEqual(Date.parse(done.came[0]?.at ?? ''));

    // Whoever opened it in time and says yes too late pays nothing.
    const late = await sale();
    const [sam] = people;
    const id = randomUUID();
    if (!sam) throw new Error('nobody is there');
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: late.code }, body: { id, wallet: sam.wallet.address } });
    await w.app.sql`UPDATE offers SET due_at = now() WHERE code = ${late.code}`;
    const has = await w.balance(sam);
    const body = await w.signed(sam.wallet, toSign);
    expect(await w.no(sam, call.OPEN_BUY_SIGN, { params: { id }, body })).toBe('409 get_paid.over');
    expect((await w.ok(null, call.PAGE_READ, { params: { code: late.code } })).shut).toBe('overdue');
    expect(await w.balance(sam)).toBe(has);
  });
});
