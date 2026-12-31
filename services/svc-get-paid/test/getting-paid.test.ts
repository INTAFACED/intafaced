import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newKey } from './practice-town/people.js';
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
  const { toSign } = await w.ok(leader, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount } });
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
      [call.BACKS_CREATE, payment, { id: randomUUID(), amount: '1' }],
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
    expect(await w.no(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id: randomUUID(), amount: '0.000001' } })).toBe(
      '409 get_paid.more_than_came',
    );
    expect(await w.balance(sam)).toBe(0n);
    await w.finish();
    await until('it to be back', () => w.balance(sam), { good: (has) => has === usd(50) });
    expect(await w.balance(maya)).toBe(0n);
    await w.rounds(5);
    expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toHaveLength(2);
    expect((await morning(maya)).came[0]).toMatchObject({ amount: '50', back: '50', left: '0' });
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
    await until('it to be paid', () => w.balance(maya), { good: (has) => has === 30_030_000n });
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe('paid');
  });
});

describe('a place in a group', () => {
  it('is charged once they are in, and never before', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya);
    const sam = await w.stranger(100);
    const id = await w.buy(sam, offer.code);
    await w.rounds(4);
    const outside = await w.read(sam, id);
    expect([outside.state, outside.seat?.state, outside.payments[0]?.state, outside.payments[0]?.why]).toEqual([
      'door',
      'link',
      'held',
      'seat',
    ]);
    expect(await w.balance(sam)).toBe(usd(100));
    await w.join(sam, id);
    const inside = await w.until('them to be in and charged', sam, id, (p) => p.state === 'on');
    expect(inside.seat?.state).toBe('in');
    expect(await w.balance(maya)).toBe(usd(50));
    expect(inside.payments.filter((p) => p.state === 'planned')).toHaveLength(call.MOST_MONTHS - 1);
    expect((await morning(maya)).members).toMatchObject({ now: 1, fresh: 1 });
  });

  it('whoever empties the wallet before they are charged is out again, and is never charged for it later', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya);
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    // The money goes somewhere else between the signature and the door.
    const lee = await w.person('lee');
    const other = await w.offer(lee);
    const again = randomUUID();
    const { toSign } = await w
      .ok(sam, call.OPEN_BUYS_CREATE, { params: { code: other.code }, body: { id: again, wallet: sam.wallet.address } })
      .catch(() => ({ toSign: [] }));
    expect(toSign, 'one dollar isn’t promised twice').toEqual([]);
    await w.chain.empty(sam.wallet.address);
    await w.join(sam, id);
    await w.until('them to be let in', sam, id, (p) => p.seat?.state === 'in');
    await w.wait(200n);
    await w.until('them to be out again', sam, id, (p) => p.state === 'over');
    await until('the door to be shut', () => w.read(sam, id), { good: (p) => p.seat?.state === 'out' });
    await w.chain.mint(sam.wallet.address, usd(50));
    await w.rounds(6);
    expect(await w.balance(sam)).toBe(usd(50));
    expect(await w.balance(maya)).toBe(0n);
  });

  it('a month that isn’t paid keeps them in for the grace and not longer, and a month that is dead stays dead', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.wait(7n * 86_400n + 60n);
    const late = await w.until('it to be short', sam, id, (p) => p.state === 'short');
    expect([late.seat?.state, late.payments[1]?.why]).toEqual(['in', 'money']);
    // What they typed is a claim. Who they are at the door of the chat is what their leader sees from then on.
    expect((await morning(maya)).short.map((s) => s.name)).toEqual([expect.stringMatching(/^@guest_\d+$/)]);
    await w.wait(86_400n);
    await w.until('them to be out', sam, id, (p) => p.state === 'over' && p.seat?.state === 'out');
    await w.chain.mint(sam.wallet.address, usd(500));
    await w.wait(7n * 86_400n);
    await w.rounds(6);
    expect(await w.balance(sam)).toBe(usd(500));
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toHaveLength(1);
  });

  it('whoever leaves the group isn’t charged again unless they say so', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    const door = (await w.read(sam, id)).seat?.door ?? '';
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.chat(sam.browser, door, 'leave');
    expect((await w.until('it to be noticed', sam, id, (p) => p.seat?.state === 'left')).asks).toBe('stop');
    await w.wait(7n * 86_400n + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'left' });
    expect(await w.balance(maya)).toBe(usd(50));
    await w.chat(sam.browser, door, 'join');
    await w.until('them to be back and charged', sam, id, (p) => p.state === 'on' && p.payments[1]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(100));
  });

  it('while the doorman is out of the group nobody is charged, nobody can buy, and the leader is told', async () => {
    const maya = await w.person('maya');
    const { offer, leaderIn, group } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    const door = `${w.env.GET_PAID_TELEGRAM_LINK}/x?startgroup=none`;
    await w.chat(leaderIn, door, 'remove_doorman');
    await until('the trouble to be known', () => w.ok(maya, call.GROUP_READ, { params: { id: group.id } }), {
      good: (g) => g.state === 'trouble',
    });
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe('door');
    expect((await morning(maya)).needs.map((n) => n.what)).toEqual(['door']);
    await w.wait(7n * 86_400n + 60n);
    await w.rounds(5);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'door' });
    expect(await w.balance(maya)).toBe(usd(50));
    await w.chat(leaderIn, door, 'let_doorman_back');
    await w.until('it to go on', sam, id, (p) => p.payments[1]?.state === 'arrived');
  });

  it('a lower price is asked for, and the higher one is never taken', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
    expect((await w.read(sam, id)).asks).toBe('cheaper');
    await w.wait(7n * 86_400n + 60n);
    await w.rounds(4);
    expect((await w.read(sam, id)).payments[1]).toMatchObject({ state: 'held', why: 'price' });
    const { toSign } = await w.ok(sam, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(toSign).toHaveLength(call.MOST_MONTHS - 1);
    await w.sign(sam, id, toSign);
    await w.until('the lower price', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50), usd(40)]);
  });

  it('members a leader brings are in until the day they have paid for elsewhere, and are charged from then on', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const paidUntil = new Date((Number(w.app.head?.time) + 3 * 86_400) * 1000).toISOString();
    const bring = (people: { name: string; paidUntil: string }[]) =>
      w.ok(maya, call.MEMBERS_BRING, { params: { id: offer.id }, body: { people } });
    await bring([{ name: '@tom', paidUntil }]);
    const { members } = await bring([{ name: '@Tom', paidUntil }]);
    expect(members).toHaveLength(1);
    const invite = members[0]?.invite ?? '';
    const [tom, eve] = await Promise.all([w.stranger(50), w.stranger(50)]);
    const id = await w.buy(tom, offer.code, { invite });
    expect(
      await w.no(eve, call.OPEN_BUYS_CREATE, {
        params: { code: offer.code },
        body: { id: randomUUID(), wallet: eve.wallet.address, invite },
      }),
    ).toBe('404 get_paid.not_found');
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    expect(await w.balance(tom)).toBe(usd(50));
    await w.wait(3n * 86_400n + 60n);
    await until('the first week they pay here', () => w.balance(maya), { good: (has) => has === usd(50) });
  });

  it('stop is certain once the network has it, and they stay until the day they have paid for', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    expect(toSign).toHaveLength(call.MOST_MONTHS - 1);
    const now = await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    expect([now.state, now.seat?.state, now.next]).toEqual(['ends', 'in', null]);
    await w.wait(7n * 86_400n + 60n);
    await w.until('them to be out', sam, id, (p) => p.state === 'over' && p.seat?.state === 'out');
    expect(await w.balance(sam)).toBe(usd(450));
  });

  it('a channel works as a group does', async () => {
    const maya = await w.person('maya');
    const waits = await w.ok(maya, call.GROUPS_CREATE, { body: { id: randomUUID(), chat: 'telegram' } });
    await w.chat(newKey(), waits.channelDoor ?? '', 'open_channel');
    const group = await until('the doorman to stand there', () => w.ok(maya, call.GROUP_READ, { params: { id: waits.id } }), {
      good: (g) => g.state === 'ready',
    });
    expect(group.title).toBe('My trading channel');
    const offer = await w.offer(maya, { kind: 'member', every: 'month', group: group.id });
    const sam = await w.stranger(50);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('them to be in and charged', sam, id, (p) => p.state === 'on' && p.seat?.state === 'in');
  });
});
