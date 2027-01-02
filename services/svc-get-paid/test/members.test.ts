import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserOf } from '../src/ids.js';
import { termsOf, type PaymentRow } from '../src/rows.js';
import { newKey, signWith } from './practice-town/people.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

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

  // Another service of ours, some seconds ahead of this one, has made the words.
  it('nobody has free days, or stays in for nothing, because two services of ours are some seconds apart', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(60);
    const id = randomUUID();
    const body = { id, wallet: sam.wallet.address };
    await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    await w.app
      .sql`UPDATE payments SET covers_from = covers_from + 12, covers_until = covers_until + 12, valid_after = valid_after + 12, valid_before = valid_before + 12
        WHERE offer_id = (SELECT id FROM offers WHERE code = ${offer.code})`;
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    const signed = await w.sign(sam, id, toSign);
    expect([signed.paidUntil, signed.seat?.state]).toEqual([null, 'link']);
    // What this one signs away counts at once, so the same dollars don't go for something else as well.
    const { offer: other } = await w.club(maya, { every: 'week', amount: '20' });
    expect(await w.no(sam, call.OPEN_BUYS_CREATE, { params: { code: other.code }, body: { ...body, id: randomUUID() } })).toBe(
      '409 get_paid.not_enough',
    );
    // The money is spent on something else, so nothing comes: they never get in, and have no days of grace.
    await w.chain.empty(sam.wallet.address);
    await w.wait(2n * 3_600n);
    await w.until('it to be over', sam, id, (p) => p.state === 'over' && p.paidUntil === null);
    expect(await w.balance(maya)).toBe(0n);
  });

  // They had their free days with their leader long ago, so they are no reason to come late.
  it('whoever was brought and comes after their day pays from that moment on, and gets no free days a second time', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', freeDays: 7 });
    const paidUntil = new Date((Number(w.app.head?.time) - 5 * 86_400) * 1000).toISOString();
    const { members } = await w.ok(maya, call.MEMBERS_BRING, {
      params: { id: offer.id },
      body: { people: [{ name: '@tom', paidUntil }] },
    });
    const tom = await w.stranger(500);
    const id = await w.buy(tom, offer.code, { invite: members[0]?.invite ?? '' });
    expect((await w.read(tom, id)).state).toBe('door');
    // The same wallet can't come in a second time beside it.
    expect(
      await w.no(tom, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body: { id: randomUUID(), wallet: tom.wallet.address } }),
    ).toBe('409 get_paid.have_it');
    await w.join(tom, id);
    await w.until('them to be in', tom, id, (p) => p.seat?.state === 'in');
    await until('the first week', () => w.balance(maya), { good: (has) => has === usd(50) });
    expect(await w.balance(tom)).toBe(usd(450));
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

  // Catches: a place for nothing until the second week, for whoever reads what to sign and signs it when the first one can't be paid any more.
  it('whoever signs when the time of their first payment is over has bought nothing, and is in nowhere', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const [sam, tom] = await Promise.all([w.stranger(500), w.stranger(500)]);
    const looks = async (who: Stranger) => {
      const id = randomUUID();
      const body = { id, wallet: who.wallet.address };
      return { id, ...(await w.ok(who, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body })) };
    };
    // One signs when the hour is over, the other when it is certain as well that the first payment never came.
    const [soon, late] = [await looks(sam), await looks(tom)];
    await w.wait(3_700n);
    expect(await w.no(sam, call.OPEN_BUY_SIGN, { params: { id: soon.id }, body: await w.signed(sam.wallet, soon.toSign) })).toBe(
      '409 get_paid.over',
    );
    await w.finish();
    await w.until('the first payment to be over', tom, late.id, (p) => p.payments[0]?.state === 'missed');
    const words = await w.ok(tom, call.OPEN_BUY_WORDS, { params: { id: late.id }, body: {} });
    expect([words.purchase.state, words.toSign]).toEqual(['over', []]);
    for (const toSign of [late.toSign, late.toSign.slice(1)])
      expect(await w.no(tom, call.OPEN_BUY_SIGN, { params: { id: late.id }, body: await w.signed(tom.wallet, toSign) })).toBe(
        '409 get_paid.over',
      );
    const now = await w.read(tom, late.id);
    expect([now.state, now.paidUntil, now.can]).toEqual(['over', null, []]);
    // Whoever comes back opens it again, and pays from the first day on. This time only for one week.
    const id = randomUUID();
    const body = { id, wallet: tom.wallet.address };
    const again = await w.ok(tom, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    await w.sign(tom, id, again.toSign.slice(0, 1));
    await w.join(tom, id);
    await w.until('the first week', tom, id, (p) => p.state === 'on');
    expect(await w.balance(tom)).toBe(usd(450));
    // They read the next weeks, and sign them only when they have been out for long.
    const next = await w.ok(tom, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(next.toSign).toHaveLength(call.MOST_MONTHS - 1);
    await w.wait(8n * 86_400n + 60n);
    await w.until('them to be out', tom, id, (p) => p.state === 'over');
    expect(await w.no(tom, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(tom.wallet, next.toSign) })).toBe(
      '409 get_paid.over',
    );
    expect((await w.ok(tom, call.OPEN_BUY_WORDS, { params: { id }, body: {} })).toSign).toEqual([]);
    await w.wait(7n * 86_400n);
    await w.rounds(4);
    expect(await w.balance(tom)).toBe(usd(450));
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

  // Catches: the same dollars promised twice, because what was stopped after it had arrived no longer counts once the network takes its block back.
  it('what the network took back after they stopped keeps its dollars while it can still arrive again', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', amount: '40' });
    const { offer: other } = await w.club(maya, { every: 'week', amount: '30' });
    const sam = await w.stranger(60);
    await w.chain.mine(4);
    const id = await w.buy(sam, offer.code);
    await w.join(sam, id);
    await w.until('the first week to arrive', sam, id, (p) => p.payments[0]?.state === 'arrived');
    await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    await w.chain.replace(3);
    await w.until('its block to be gone', sam, id, (p) => p.payments[0]?.state === 'stopping');
    await w.rounds();
    expect(await w.balance(sam)).toBe(usd(60));
    const again = () =>
      w.ask(sam, call.OPEN_BUYS_CREATE, { params: { code: other.code }, body: { id: randomUUID(), wallet: sam.wallet.address } });
    expect((await again()).status).toBe(409);
    // Once its time is over it can't come any more, and the dollars are theirs again.
    await w.wait(2n * 3_600n);
    await w.rounds();
    expect((await again()).status).toBeLessThan(300);
  });

  // Catches: a seller whose own dollars are kept for a refund of something that never came.
  it.each(['takes it back at the token', 'lets its time run out'])(
    'a payment is undone and its buyer %s: nothing is kept for its refund',
    async (how) => {
      const [maya, sam, bob] = await Promise.all([w.person('maya', 50), w.person('sam', 50), w.person('bob')]);
      const [offer, other] = [await w.offer(maya), await w.offer(bob, { amount: '10' })];
      await w.chain.mine(4);
      const id = await w.buy(sam, offer.code);
      const { payments } = await w.until('it to arrive', sam, id, (p) => p.payments[0]?.state === 'arrived');
      const back = { params: { id: payments[0]?.id ?? '' }, body: { id: randomUUID(), amount: '50', left: '50' } };
      const { toSign } = await w.ok(maya, call.BACKS_CREATE, back);
      await w.ok(maya, call.BACK_SIGN, { params: { id: back.body.id }, body: await w.signed(maya.wallet, toSign) });
      const looks = () => w.ask(maya, call.BUYS_CREATE, { params: { code: other.code }, body: { id: randomUUID() } });
      await w.ok(sam, call.BUY_STOP, { params: { id }, body: {} });
      const [row] = await w.app.sql<{ seen_block: bigint }[]>`SELECT seen_block FROM payments WHERE id = ${back.params.id}`;
      await w.chain.replace(Number((await w.chain.read.getBlockNumber()) - (row?.seen_block ?? 0n)) + 1);
      const gone = await until('what to take back', () => w.ok(sam, call.BUY_STOP, { params: { id }, body: {} }), {
        good: (s) => s.toSign.length > 0,
      });
      expect((await looks()).status).toBe(409);
      if (how.startsWith('takes')) await w.ok(sam, call.BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, gone.toSign) });
      else await w.wait(2n * 3_600n);
      await until(
        'it to be over for good',
        async () => {
          await w.finish();
          return (await looks()).status;
        },
        { good: (status) => status === 200 },
      );
      expect([await w.balance(maya), await w.balance(sam)]).toEqual([usd(50), usd(50)]);
    },
  );

  // Catches: a signed stop that is thrown away without a word, because the payment still stood there as arrived when they pressed.
  it('they stop a payment at the very moment the network takes it back: what they signed for it counts', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 50)]);
    const offer = await w.offer(maya);
    const id = await w.buy(sam, offer.code);
    const { payments } = await w.until('it to arrive', sam, id, (p) => p.payments[0]?.state === 'arrived');
    const payment = payments[0]?.id ?? '';
    const rowOf = async () => {
      const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${payment}`;
      if (row === undefined) throw new Error('no payment');
      return row;
    };
    const there = await rowOf();
    await w.ok(sam, call.BUY_STOP, { params: { id }, body: {} });
    await w.chain.replace(Number((await w.chain.read.getBlockNumber()) - (there.seen_block ?? 0n)) + 1);
    await until('it to be gone', rowOf, { good: (row) => row.seen === null });
    const toSign = [{ id: payment, typedData: w.app.network.stopData(termsOf(there)) }];
    await w.ok(sam, call.BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    await until('the token to have heard it', rowOf, { good: (row) => row.seen === 'stopped' });
    await w.finish();
    expect([await w.balance(maya), await w.balance(sam)]).toEqual([0n, usd(50)]);
  });

  // Catches: a buyer who is told that nothing was signed, because the answer to a yes that was heard got lost.
  it('the same yes a second time changes nothing, and signs no month that wasn’t in it', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week' });
    const sam = await w.stranger(500);
    const id = randomUUID();
    const body = { id, wallet: sam.wallet.address };
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    await w.sign(sam, id, toSign.slice(0, 2));
    await w.sign(sam, id, toSign.slice(0, 2));
    const { payments } = await w.read(sam, id);
    expect(payments.filter((p) => p.state !== 'to_sign').map((p) => p.n)).toEqual([1, 2]);
  });

  it('on another device the wallet opens it again and stops it, and nobody else can', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { kind: 'member', every: 'week' });
    const sam = await w.stranger(500);
    const id = randomUUID();
    const body = { id, wallet: sam.wallet.address };
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    await w.sign(sam, id, toSign.slice(0, 2));
    await w.until('the first week', sam, id, (p) => p.state === 'on');
    const phone: Stranger = { ...sam, browser: newKey() };
    expect(await w.no(phone, call.OPEN_BUY_READ, { params: { id } })).toBe('404 get_paid.not_found');
    const { network } = await w.ok(null, call.PAGE_READ, { params: { code: offer.code } });
    const now = Math.floor(Date.now() / 1000);
    const asks = async (by: Stranger, how: { signer?: Stranger; at?: number; browser?: string } = {}) => {
      const { signer = by, at = now, browser = browserOf(by.browser) } = how;
      const wallet = by.wallet.address;
      const signature = await signWith(signer.wallet, call.findData({ wallet, code: offer.code, browser, at, network }));
      return { params: { code: offer.code }, body: { wallet, at, signature } };
    };
    const thief = await w.stranger();
    const stolen = { ...thief, wallet: sam.wallet };
    // Without the wallet; with a yes that was given to another browser, or for something that is over by now; and a wallet that has bought nothing.
    expect(await w.no(stolen, call.OPEN_BUY_FIND, await asks(stolen, { signer: thief }))).toBe('400 get_paid.signature_wrong');
    expect(await w.no(stolen, call.OPEN_BUY_FIND, await asks(stolen, { browser: browserOf(phone.browser) }))).toBe(
      '400 get_paid.signature_wrong',
    );
    expect(await w.no(phone, call.OPEN_BUY_FIND, await asks(phone, { at: now - call.FIND_LASTS_SECONDS - 60 }))).toBe('409 get_paid.over');
    expect(await w.no(thief, call.OPEN_BUY_FIND, await asks(thief))).toBe('404 get_paid.not_found');

    const found = await w.ok(phone, call.OPEN_BUY_FIND, await asks(phone));
    expect([found.id, found.state, found.can.includes('stop')]).toEqual([id, 'on', true]);
    await w.ok(phone, call.OPEN_BUY_STOP, { params: { id } });
    const after = (await w.read(phone, id)).payments.map((p) => p.state);
    expect(after).toEqual(['arrived', 'stopping', ...Array.from({ length: call.MOST_MONTHS - 2 }, () => 'to_sign')]);
    await w.wait(8n * 86_400n);
    await w.rounds(5);
    expect(await w.balance(maya)).toBe(usd(50));
    expect(await w.no(sam, call.OPEN_BUY_READ, { params: { id } })).toBe('404 get_paid.not_found');
  });

  it('the first practice minute lasts as long as the page says, and each one after it a minute', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { kind: 'member', every: 'minute' });
    const sam = await w.stranger(600);
    const { payments } = await w.read(sam, await w.buy(sam, offer.code));
    const lasts = payments.map(({ covers }) => (Date.parse(covers?.until ?? '') - Date.parse(covers?.from ?? '')) / 60_000);
    expect(lasts).toEqual([call.FIRST_MINUTES, ...Array.from({ length: call.MOST_MONTHS - 1 }, () => 1)]);
  });

  it('whoever opens a link that has ended is told so', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, { kind: 'member', every: 'week' });
    for (const state of ['closed', 'ended']) {
      await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { state } });
      expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBe(state);
    }
  });
});
