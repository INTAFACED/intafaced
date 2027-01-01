import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w.stop());

/** An exchange sends this much. It signs nothing, and it says nothing about what it is for. */
const sends = (to: Stranger, dollars: number) => w.chain.mint(to.wallet.address, usd(dollars));
const opens = async (code: string, months = 1): Promise<{ sam: Stranger; id: string }> => {
  const [sam, id] = [await w.stranger(), randomUUID()];
  const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, {
    params: { code },
    body: { id, wallet: sam.wallet.address, name: '@sam', later: true },
  });
  await w.sign(sam, id, toSign.slice(0, months));
  return { sam, id };
};
const morning = (who: Human) => w.ok(who, call.MORNING_READ);
const elsewhere = () => privateKeyToAccount(generatePrivateKey());
const rest = async (sam: Stranger, id: string, to: string, amount: string, one = randomUUID()) => {
  const { toSign } = await w.ok(sam, call.OPEN_REST_CREATE, { params: { id }, body: { id: one, to, amount } });
  return w.ok(sam, call.OPEN_REST_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
};
const has = (wallet: { address: `0x${string}` }) => w.balance({ wallet: wallet as Human['wallet'] });

describe('somebody pays from an exchange', () => {
  // Catches: a page that answers for the wallet of an account, and then hears that something broke here.
  it('signs with an address of its own, and never with the wallet of an account', async () => {
    const [maya, lea] = await Promise.all([w.person('maya'), w.person('lea', 50)]);
    const offer = await w.offer(maya);
    const sam: Stranger = { ...(await w.stranger()), wallet: lea.wallet };
    const id = randomUUID();
    const body = { id, wallet: lea.wallet.address, later: true };
    const { toSign } = await w.ok(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    const says = { params: { id }, body: await w.signed(lea.wallet, toSign) };
    expect(await w.no(sam, call.OPEN_BUY_SIGN, says)).toBe('409 get_paid.no_exchange');
  });
  it('signs first, sends later, and is paid to the last unit once. Until then their seller hears of nobody', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    const waits = await w.read(sam, id);
    expect([waits.state, waits.payments[0]?.state, waits.payments[0]?.why]).toEqual(['to_fund', 'held', 'funds']);
    expect(waits.address).toMatchObject({ wallet: sam.wallet.address.toLowerCase(), has: '0', misses: '50', rest: '0' });
    await w.rounds(3);
    expect((await w.read(sam, id)).state).toBe('to_fund');

    await sends(sam, 50);
    await w.until('it to arrive', sam, id, (p) => p.state === 'on');
    expect(await w.chain.transfers(sam.wallet.address, maya.wallet.address)).toEqual([usd(50)]);
    const now = await morning(maya);
    expect([now.arrived, now.came.map((c) => c.from)]).toEqual(['50', ['@sam']]);
  });

  it('sent too little: says what is missing, takes it once it is there, and what is too much goes where they say', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    await sends(sam, 42);
    const short = await w.until('the first part', sam, id, (p) => p.address?.has === '42');
    expect([short.state, short.address?.misses, short.address?.rest]).toEqual(['to_fund', '8', '0']);
    // Nothing of it goes back while it still waits: that would be two answers to one question.
    expect(
      await w.no(sam, call.OPEN_REST_CREATE, { params: { id }, body: { id: randomUUID(), to: elsewhere().address, amount: '1' } }),
    ).toBe('409 get_paid.not_enough');
    await sends(sam, 11.5);
    const paid = await w.until('the rest to be known', sam, id, (p) => p.state === 'on' && p.address?.rest === '3.5');
    expect(paid.address?.misses).toBe('0');

    const to = elsewhere();
    expect(await w.no(sam, call.OPEN_REST_CREATE, { params: { id }, body: { id: randomUUID(), to: to.address, amount: '3.500001' } })).toBe(
      '409 get_paid.not_enough',
    );
    const one = randomUUID();
    await rest(sam, id, to.address, '3.5', one);
    await w.until('it to be gone', sam, id, (p) => p.address?.sent[0]?.state === 'arrived');
    // The same press again says where it stands, and sends nothing.
    expect((await w.ok(sam, call.OPEN_REST_CREATE, { params: { id }, body: { id: one, to: to.address, amount: '3.5' } })).toSign).toEqual(
      [],
    );
    expect([await has(to), await w.balance(sam), await w.balance(maya)]).toEqual([usd(3.5), 0n, usd(50)]);
    // Money that goes to the buyer's own exchange is no sale and nobody's income.
    expect((await morning(maya)).arrived).toBe('50');
  });

  it('whoever only names a wallet learns nothing of what it has', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const [rich, eve, id] = [await w.stranger(1234.5), await w.stranger(), randomUUID()];
    const body = { id, wallet: rich.wallet.address, later: true };
    const { purchase } = await w.ok(eve, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    expect([purchase.address, (await w.read(eve, id)).address]).toEqual([null, null]);
    expect(JSON.stringify(purchase)).not.toContain('1234');
    const asks = { params: { id }, body: { id: randomUUID(), to: eve.wallet.address, amount: '5000' } };
    expect(await w.no(eve, call.OPEN_REST_CREATE, asks)).toBe('404 get_paid.not_found');
  });

  it('two presses at once never send more on than is there', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    await sends(sam, 60);
    await w.until('it to arrive', sam, id, (p) => p.state === 'on' && p.address?.rest === '10');
    const [a, b] = [elsewhere(), elsewhere()];
    const done = await Promise.allSettled([rest(sam, id, a.address, '10'), rest(sam, id, b.address, '10')]);
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1);
    await w.until('one to go', sam, id, (p) => p.address?.sent.length === 1 && p.address.sent[0]?.state === 'arrived');
    expect((await has(a)) + (await has(b))).toBe(usd(10));
  });

  it('nobody keeps anybody from an invoice by opening an address, and the second one to pay it keeps their money', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, {
      kind: 'invoice',
      amount: '50',
      to: 'Northwind',
      lines: [{ words: 'One hour', count: 1, each: '50' }],
      dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    });
    const [first, second] = [await opens(offer.code), await opens(offer.code)];
    expect((await w.ok(null, call.PAGE_READ, { params: { code: offer.code } })).shut).toBeNull();
    await sends(first.sam, 50);
    await w.until('the first to pay it', first.sam, first.id, (p) => p.state === 'on');
    // Before they send anything, so that they needn't.
    await w.until('the other one to be told', second.sam, second.id, (p) => p.state === 'over');
    await sends(second.sam, 50);
    const late = await w.until('the second to be told', second.sam, second.id, (p) => p.state === 'over' && p.address?.rest === '50');
    expect(late.payments[0]?.state).not.toBe('paid');
    const to = elsewhere();
    await rest(second.sam, second.id, to.address, '50');
    await w.until('it to be gone', second.sam, second.id, (p) => p.address?.sent[0]?.state === 'arrived');
    expect([await has(to), await w.balance(maya)]).toEqual([usd(50), usd(50)]);
  });

  it('the money of two comes at the same moment: one of them pays the invoice', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya, {
      kind: 'invoice',
      amount: '50',
      to: 'Northwind',
      lines: [{ words: 'One hour', count: 1, each: '50' }],
      dueAt: new Date(Date.now() + 5 * 86_400_000).toISOString(),
    });
    const all = await Promise.all(Array.from({ length: 4 }, () => opens(offer.code)));
    await Promise.all(all.map(({ sam }) => sends(sam, 50)));
    await Promise.all(all.map(({ sam, id }) => w.until('an answer', sam, id, (p) => p.state === 'on' || p.address?.rest === '50')));
    await w.rounds(3);
    expect(await w.balance(maya)).toBe(usd(50));
  });

  it('stopped before the money came: what comes later is never taken, and goes back whole', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    expect(toSign).toEqual([]);
    await sends(sam, 50);
    const over = await w.until('it to be known', sam, id, (p) => p.address?.rest === '50');
    await w.rounds(3);
    expect([over.state, await w.balance(maya)]).toEqual(['over', 0n]);
  });

  it('only whoever has the purchase and its wallet sends anything on, and never nowhere', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    await sends(sam, 60);
    await w.until('it to arrive', sam, id, (p) => p.address?.rest === '10');
    const [eve, to] = [await w.stranger(), elsewhere()];
    const asks = (one: string) => ({ params: { id }, body: { id: randomUUID(), to: one, amount: '10' } });
    expect(await w.no(eve, call.OPEN_REST_CREATE, asks(eve.wallet.address))).toBe('404 get_paid.not_found');
    for (const nowhere of [`0x${'0'.repeat(40)}`, sam.wallet.address, w.app.network.at.token])
      expect(await w.no(sam, call.OPEN_REST_CREATE, asks(nowhere))).toBe('400 get_paid.address_wrong');
    const { toSign } = await w.ok(sam, call.OPEN_REST_CREATE, asks(to.address));
    // Whoever only has the private page, without the wallet, signs with another one.
    expect(await w.no(sam, call.OPEN_REST_SIGN, { params: { id }, body: await w.signed(eve.wallet, toSign) })).toBe(
      '400 get_paid.signature_wrong',
    );
    // A purchase that a wallet pays has no address, so nothing of that wallet can be sent on here.
    const lia = await w.stranger(100);
    const theirs = await w.buy(lia, offer.code);
    expect(
      await w.no(lia, call.OPEN_REST_CREATE, { params: { id: theirs }, body: { id: randomUUID(), to: to.address, amount: '1' } }),
    ).toBe('404 get_paid.not_found');
  });
});

describe('a place in a group from an exchange', () => {
  it('no door before the money, then in, then charged, and their month begins on the day the money came', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8' });
    const { sam, id } = await opens(offer.code, 3);
    expect((await w.read(sam, id)).seat).toMatchObject({ state: 'out', door: null });
    await w.wait(2n * 86_400n);
    expect((await w.read(sam, id)).state).toBe('to_fund');
    await sends(sam, 24);
    await w.until('the door', sam, id, (p) => p.state === 'door');
    expect(await w.balance(maya)).toBe(0n);
    await w.join(sam, id);
    const on = await w.until('them to be in', sam, id, (p) => p.state === 'on' && p.address?.has !== '24');
    // One is paid, and the other two are what the rest of the money is for.
    expect([on.address?.has, on.address?.rest]).toEqual(['16', '0']);
    const now = Number(w.app.head?.time ?? 0n) * 1000;
    expect(Math.abs(Date.parse(on.payments[0]?.covers?.from ?? '') - now)).toBeLessThan(120_000);

    // Stopped: they stay until then, and what was for the months after it is theirs again.
    const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    await w.until('it to be free', sam, id, (p) => p.state === 'ends' && p.address?.rest === '16');
  });

  it('the money comes late: no month is taken before the one that is paid is over, and each can be for as long as ever', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', amount: '8' });
    const { sam, id } = await opens(offer.code, 2);
    await w.wait(20n * 3_600n);
    await sends(sam, 32);
    await w.until('the door', sam, id, (p) => p.state === 'door');
    await w.join(sam, id);
    const on = await w.until('the first week', sam, id, (p) => p.state === 'on');
    const until = BigInt(Date.parse(on.paidUntil ?? '') / 1000);
    expect(on.next?.at).toBe(on.paidUntil);
    // What was signed for the second week could be taken by now.
    await w.wait(until - (w.app.head?.time ?? 0n) - 3_600n);
    await w.rounds(4);
    expect(await w.balance(maya)).toBe(usd(8));
    // The next ones are signed for the days as they are now, without a gap.
    const { toSign } = await w.ok(sam, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(toSign[0]?.typedData.message['validAfter']).toBe(String(until + 7n * 86_400n - 1n));
    await w.sign(sam, id, toSign.slice(0, 1));
    // Nearly a day late, and they are still in.
    await w.stopTown();
    await w.wait(24n * 3_600n);
    await w.startTown();
    await w.until('the second week', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(16));
  });

  it('free days need no money, and say from the first day what has to be there and when', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8', freeDays: 7 });
    const { sam, id } = await opens(offer.code);
    await w.join(sam, id);
    const free = await w.until('them to be in', sam, id, (p) => p.seat?.state === 'in');
    expect([free.state, free.address?.misses, free.address?.until]).toEqual(['on', '8', null]);
    await sends(sam, 8);
    await w.until('it to be there', sam, id, (p) => p.address?.misses === '0' && p.address.rest === '0');
    expect(await w.balance(maya)).toBe(0n);
  });

  it('the money never comes: it ends by itself, and what comes after that is theirs', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8' });
    const { sam, id } = await opens(offer.code);
    await w.wait(BigInt(call.ADDRESS_WAITS_SECONDS.month) + 60n);
    await w.until('it to be over', sam, id, (p) => p.state === 'over');
    await sends(sam, 8);
    await w.until('it to be theirs', sam, id, (p) => p.address?.rest === '8');
    await w.rounds(3);
    expect([(await w.read(sam, id)).state, await w.balance(maya)]).toEqual(['over', 0n]);
    expect((await w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } })).members).toEqual([]);
  });

  it('the money never comes, or they stop before it: each later month they signed ends for good too', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', amount: '8' });
    const [never, stopped] = [await opens(offer.code, 3), await opens(offer.code, 3)];
    await w.ok(stopped.sam, call.OPEN_BUY_STOP, { params: { id: stopped.id }, body: {} });
    await w.wait(BigInt(call.ADDRESS_WAITS_SECONDS.week) + 4n * 7n * 86_400n);
    await w.chain.finish();
    const ends = (p: call.Purchase) => p.payments.filter(({ state }) => state !== 'to_sign').map(({ state, final }) => [state, final]);
    const isOver = (p: call.Purchase) => ends(p).every(([, final]) => final);
    const over = await w.until('all three to be over', never.sam, never.id, isOver);
    expect(ends(over)).toEqual(Array(3).fill(['missed', true]));
    expect(ends(await w.until('what was stopped to be over', stopped.sam, stopped.id, isOver))).toEqual(Array(3).fill(['stopped', true]));
    expect([over.state, await w.balance(maya)]).toEqual(['over', 0n]);
  });

  it('only whoever has the purchase and its wallet sends anything on, and never nowhere', async () => {
    const maya = await w.person('maya');
    const offer = await w.offer(maya);
    const { sam, id } = await opens(offer.code);
    await sends(sam, 60);
    await w.until('it to arrive', sam, id, (p) => p.address?.rest === '10');
    const [eve, to] = [await w.stranger(), elsewhere()];
    const asks = (one: string) => ({ params: { id }, body: { id: randomUUID(), to: one, amount: '10' } });
    expect(await w.no(eve, call.OPEN_REST_CREATE, asks(eve.wallet.address))).toBe('404 get_paid.not_found');
    for (const nowhere of [`0x${'0'.repeat(40)}`, sam.wallet.address, w.app.network.at.token])
      expect(await w.no(sam, call.OPEN_REST_CREATE, asks(nowhere))).toBe('400 get_paid.address_wrong');
    const { toSign } = await w.ok(sam, call.OPEN_REST_CREATE, asks(to.address));
    // Whoever only has the private page, without the wallet, signs with another one.
    expect(await w.no(sam, call.OPEN_REST_SIGN, { params: { id }, body: await w.signed(eve.wallet, toSign) })).toBe(
      '400 get_paid.signature_wrong',
    );
    // A purchase that a wallet pays has no address, so nothing of that wallet can be sent on here.
    const lia = await w.stranger(100);
    const theirs = await w.buy(lia, offer.code);
    expect(
      await w.no(lia, call.OPEN_REST_CREATE, { params: { id: theirs }, body: { id: randomUUID(), to: to.address, amount: '1' } }),
    ).toBe('404 get_paid.not_found');
  });
});

describe('a place in a group from an exchange', () => {
  it('no door before the money, then in, then charged, and their month begins on the day the money came', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8' });
    const { sam, id } = await opens(offer.code, 3);
    expect((await w.read(sam, id)).seat).toMatchObject({ state: 'out', door: null });
    await w.wait(2n * 86_400n);
    expect((await w.read(sam, id)).state).toBe('to_fund');
    await sends(sam, 24);
    await w.until('the door', sam, id, (p) => p.state === 'door');
    expect(await w.balance(maya)).toBe(0n);
    await w.join(sam, id);
    const on = await w.until('them to be in', sam, id, (p) => p.state === 'on' && p.address?.has !== '24');
    // One is paid, and the other two are what the rest of the money is for.
    expect([on.address?.has, on.address?.rest]).toEqual(['16', '0']);
    const now = Number(w.app.head?.time ?? 0n) * 1000;
    expect(Math.abs(Date.parse(on.payments[0]?.covers?.from ?? '') - now)).toBeLessThan(120_000);

    // Stopped: they stay until then, and what was for the months after it is theirs again.
    const { toSign } = await w.ok(sam, call.OPEN_BUY_STOP, { params: { id }, body: {} });
    await w.ok(sam, call.OPEN_BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    await w.until('it to be free', sam, id, (p) => p.state === 'ends' && p.address?.rest === '16');
  });

  it('the money comes late: no month is taken before the one that is paid is over, and each can be for as long as ever', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', amount: '8' });
    const { sam, id } = await opens(offer.code, 2);
    await w.wait(20n * 3_600n);
    await sends(sam, 32);
    await w.until('the door', sam, id, (p) => p.state === 'door');
    await w.join(sam, id);
    const on = await w.until('the first week', sam, id, (p) => p.state === 'on');
    const until = BigInt(Date.parse(on.paidUntil ?? '') / 1000);
    expect(on.next?.at).toBe(on.paidUntil);
    // What was signed for the second week could be taken by now.
    await w.wait(until - (w.app.head?.time ?? 0n) - 3_600n);
    await w.rounds(4);
    expect(await w.balance(maya)).toBe(usd(8));
    // The next ones are signed for the days as they are now, without a gap.
    const { toSign } = await w.ok(sam, call.OPEN_BUY_WORDS, { params: { id }, body: {} });
    expect(toSign[0]?.typedData.message['validAfter']).toBe(String(until + 7n * 86_400n - 1n));
    await w.sign(sam, id, toSign.slice(0, 1));
    // Nearly a day late, and they are still in.
    await w.stopTown();
    await w.wait(24n * 3_600n);
    await w.startTown();
    await w.until('the second week', sam, id, (p) => p.payments[1]?.state === 'arrived');
    expect(await w.balance(maya)).toBe(usd(16));
  });

  it('free days need no money, and say from the first day what has to be there and when', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8', freeDays: 7 });
    const { sam, id } = await opens(offer.code);
    await w.join(sam, id);
    const free = await w.until('them to be in', sam, id, (p) => p.seat?.state === 'in');
    expect([free.state, free.address?.misses, free.address?.until]).toEqual(['on', '8', null]);
    await sends(sam, 8);
    await w.until('it to be there', sam, id, (p) => p.address?.misses === '0' && p.address.rest === '0');
    expect(await w.balance(maya)).toBe(0n);
  });

  it('the money never comes: it ends by itself, and what comes after that is theirs', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { amount: '8' });
    const { sam, id } = await opens(offer.code);
    await w.wait(BigInt(call.ADDRESS_WAITS_SECONDS.month) + 60n);
    await w.until('it to be over', sam, id, (p) => p.state === 'over');
    await sends(sam, 8);
    await w.until('it to be theirs', sam, id, (p) => p.address?.rest === '8');
    await w.rounds(3);
    expect([(await w.read(sam, id)).state, await w.balance(maya)]).toEqual(['over', 0n]);
    expect((await w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } })).members).toEqual([]);
  });

  it('the money never comes, or they stop before it: each later month they signed ends for good too', async () => {
    const maya = await w.person('maya');
    const { offer } = await w.club(maya, { every: 'week', amount: '8' });
    const [never, stopped] = [await opens(offer.code, 3), await opens(offer.code, 3)];
    const { toSign } = await w.ok(stopped.sam, call.OPEN_BUY_STOP, { params: { id: stopped.id }, body: {} });
    await w.ok(stopped.sam, call.OPEN_BUY_STOP_SIGN, { params: { id: stopped.id }, body: await w.signed(stopped.sam.wallet, toSign) });
    const ends = (p: call.Purchase) => p.payments.filter(({ state }) => state !== 'to_sign').map(({ state, final }) => [state, final]);
    await w.chain.finish();
    await w.until('what was stopped to be over', stopped.sam, stopped.id, (p) =>
      ends(p).every(([state, final]) => state === 'stopped' && final),
    );
    await w.wait(BigInt(call.ADDRESS_WAITS_SECONDS.week) + 4n * 7n * 86_400n);
    await w.chain.finish();
    const over = await w.until('all three to be over', never.sam, never.id, (p) => ends(p).every(([, final]) => final));
    expect([ends(over).length, ends(over)]).toEqual([3, Array(3).fill(['missed', true])]);
    expect([over.state, await w.balance(maya)]).toEqual(['over', 0n]);
  });

  it('a kept place and a sale at a till take none', async () => {
    const maya = await w.person('maya');
    const sale = await w.offer(maya, { kind: 'sale', amount: '4.50', title: 'Coffee' });
    const sam = await w.stranger();
    const body = { id: randomUUID(), wallet: sam.wallet.address, later: true };
    expect(await w.no(sam, call.OPEN_BUYS_CREATE, { params: { code: sale.code }, body })).toBe('409 get_paid.no_exchange');
    const { offer } = await w.club(maya);
    expect(await w.no(sam, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body: { ...body, invite: 'whoever' } })).toBe(
      '409 get_paid.no_exchange',
    );
  });
});

it('a hundred empty addresses take no turn from whoever has paid, and the seller’s list stays theirs', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya);
  await Promise.all(Array.from({ length: 100 }, () => opens(offer.code)));
  const sam = await w.stranger(50);
  const id = await w.buy(sam, offer.code);
  await w.until('it to arrive', sam, id, (p) => p.state === 'on');
  const { came, offers } = await morning(maya);
  expect([came.length, offers[0]?.members, offers[0]?.got]).toEqual([1, 1, '50']);
  expect(await until('the list', () => w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } }), { good: () => true })).toMatchObject({
    members: [{ name: '@sam' }],
  });
});
