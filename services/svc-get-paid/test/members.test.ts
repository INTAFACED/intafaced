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

describe('a member', () => {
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

  it('whoever was brought and comes after their day has the free days of everybody else', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', freeDays: 7 });
    const paidUntil = new Date((Number(w.app.head?.time) - 5 * 86_400) * 1000).toISOString();
    const { members } = await w.ok(maya, call.MEMBERS_BRING, {
      params: { id: offer.id },
      body: { people: [{ name: '@tom', paidUntil }] },
    });
    const tom = await w.stranger(500);
    const id = await w.buy(tom, offer.code, { invite: members[0]?.invite ?? '' });
    expect((await w.read(tom, id)).state).toBe('on');
    // The same wallet can't come in a second time beside it.
    expect(
      await w.no(tom, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body: { id: randomUUID(), wallet: tom.wallet.address } }),
    ).toBe('409 get_paid.have_it');
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.seat?.state === 'in');
    expect(await w.balance(tom)).toBe(usd(500));
    await w.wait(7n * 86_400n + 60n);
    await until('the first week', () => w.balance(maya), { good: (has) => has === usd(50) });
  });

  it('an invitation can be opened again before it is signed, and next months signed early are all stopped at once', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const paidUntil = new Date((Number(w.app.head?.time) + 2 * 86_400) * 1000).toISOString();
    const { members } = await w.ok(maya, call.MEMBERS_BRING, {
      params: { id: offer.id },
      body: { people: [{ name: '@tom', paidUntil }] },
    });
    const tom = await w.stranger(5_000);
    const invite = members[0]?.invite ?? '';
    const looks = randomUUID();
    const { purchase } = await w.ok(tom, call.OPEN_BUYS_CREATE, {
      params: { code: offer.code },
      body: { id: looks, wallet: tom.wallet.address, invite },
    });
    expect([purchase.state, purchase.can]).toEqual(['to_sign', ['sign']]);
    const id = await w.buy(tom, offer.code, { invite });
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    // Week after week, until only the last of the twelve is left.
    await w.wait(2n * 86_400n + 60n);
    for (let n = 1; n < call.MOST_MONTHS; n++) {
      await w.until(`week ${n}`, tom, id, (p) => p.payments[n - 1]?.state !== 'sending' && p.payments[n - 1]?.transaction !== null);
      if (n < call.MOST_MONTHS - 1) await w.wait(7n * 86_400n);
    }
    expect((await w.read(tom, id)).asks).toBe('again');
    const more = await w.ok(tom, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    await w.sign(tom, id, more.toSign);
    const { toSign } = await w.ok(tom, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    expect(toSign).toHaveLength(call.MOST_MONTHS + 1);
    const done = await w.ok(tom, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(tom.wallet, toSign) });
    expect(done.next).toBeNull();
  });

  it('whoever is short can take the lower price for this very week', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(95);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    await w.wait(7n * 86_400n + 60n);
    await w.until('it to be short', sam, id, (p) => p.payments[1]?.why === 'money');
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
    const { toSign } = await w.ok(sam, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(toSign[0]?.id).toBe((await w.read(sam, id)).payments[1]?.id);
    await w.sign(sam, id, toSign);
    await w.until('the lower price', sam, id, (p) => p.state === 'on' && p.payments[1]?.state === 'arrived');
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50), usd(40)]);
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
});
