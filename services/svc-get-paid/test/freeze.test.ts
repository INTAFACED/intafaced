import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/**
 * “Freeze everything” stops what leaves somebody: the next week they signed long ago, and money they give back. It never stops what comes to them, what
 * they take back, or somebody else.
 */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterEach(() => {
  w.frozen.clear();
  w.silent = false;
  w.halted = false;
});
afterAll(() => w.stop());

const WEEK = 7n * 86_400n;
const paid = async (from: Human | Stranger, to: Human) => (await w.chain.transfers(from.wallet.address, to.wallet.address)).length;
/** Somebody with an account who has paid the first week of a place in a group. */
async function member() {
  const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 500)]);
  const { offer } = await w.club(maya, { every: 'week' });
  const id = await w.buy(sam, offer.code);
  await w.join(sam, id);
  await w.until('the first week', sam, id, (p) => p.state === 'on');
  return { maya, sam, offer, id };
}

describe('payments are stopped for everybody', () => {
  // Catches: a week that is taken all the same, twice afterwards, or kept back for good.
  it.each([true, null])('a week that falls due while the answer is %s waits, and is paid once afterwards', async (halted) => {
    const { maya, sam, id } = await member();
    w.halted = halted;
    await w.wait(WEEK + 60n);
    await w.until('it to wait', sam, id, (p) => p.payments[1]?.why === 'paused');
    await w.rounds(4);
    expect(await paid(sam, maya)).toBe(1);
    w.halted = false;
    await until('it to go', () => paid(sam, maya), { good: (n) => n === 2 });
    await w.rounds(3);
    expect([await paid(sam, maya), (await w.read(sam, id)).asks]).toEqual([2, null]);
  });

  // Catches: a yes that is still taken then, from somebody with an account or without one, and money that is given away twice as a refund.
  it('nobody signs a new one, with an account or without', async () => {
    const [maya, sam, joe] = await Promise.all([w.person('maya'), w.person('sam', 200), w.stranger(200)]);
    const offer = await w.offer(maya);
    const body = { id: randomUUID(), wallet: joe.wallet.address };
    const theirs = await w.ok(joe, call.OPEN_BUYS_CREATE, { params: { code: offer.code }, body });
    const own = { id: randomUUID() };
    const mine = await w.ok(sam, call.BUYS_CREATE, { params: { code: offer.code }, body: own });
    const [a, b] = [await w.signed(joe.wallet, theirs.toSign), await w.signed(sam.wallet, mine.toSign)];
    w.halted = true;
    const no = '503 get_paid.stopped';
    expect(await w.no(joe, call.OPEN_BUY_SIGN, { params: { id: body.id }, body: a })).toBe(no);
    expect(await w.no(sam, call.BUY_SIGN, { params: { id: own.id }, body: b })).toBe(no);
    w.halted = false;
    await w.ok(joe, call.OPEN_BUY_SIGN, { params: { id: body.id }, body: a });
    await until('it to go', () => paid(joe, maya), { good: (n) => n === 1 });
    expect(await paid(sam, maya)).toBe(0);
  });
});

describe('whoever has frozen everything', () => {
  // Catches: a week that somebody else signed for them, and that leaves by itself in the second their account is open again.
  it('isn’t charged for a week that fell due then, also not once it is open again, and pays it with one press while they are still in', async () => {
    const { maya, sam, offer, id } = await member();
    w.frozen.add(sam.id);
    await w.wait(WEEK + 60n);
    const now = await w.until('it to be kept back', sam, id, (p) => p.asks === 'skipped');
    expect([now.state, now.payments[1]?.state, now.payments[1]?.why, now.can.includes('renew')]).toEqual([
      'short',
      'to_sign',
      'frozen',
      true,
    ]);
    // Their leader sees that it hasn't come, and not what they did with their account.
    const { members } = await w.ok(maya, call.MEMBERS_READ, { params: { id: offer.id } });
    expect(members[0]?.payments[1]).toMatchObject({ state: 'held', why: null });
    expect(JSON.stringify([members, await w.ok(maya, call.MORNING_READ)])).not.toMatch(/paused|frozen/i);
    const { toSign } = await w.ok(sam, call.BUY_WORDS, { params: { id }, body: {} });
    const again = { params: { id }, body: await w.signed(sam.wallet, toSign.slice(0, 1)) };
    expect(await w.no(sam, call.BUY_SIGN, { ...again, body: { ...again.body, payNow: true } })).toBe('409 get_paid.frozen');
    w.frozen.clear();
    await w.rounds(6);
    expect(await paid(sam, maya)).toBe(1);
    // The same signature fits, and an old press that comes late isn't a yes to paying it now.
    expect(await w.no(sam, call.BUY_SIGN, again)).toBe('409 get_paid.held_back');
    const yes = { ...again, body: { ...again.body, payNow: true } };
    await w.ok(sam, call.BUY_SIGN, yes);
    await until('it to go', () => paid(sam, maya), { good: (n) => n === 2 });
    expect((await w.ok(sam, call.BUY_SIGN, yes)).asks).toBeNull();
    await w.until('them to be a member as before', sam, id, (p) => p.state === 'on' && p.seat?.state === 'in');
    await w.rounds(3);
    expect(await paid(sam, maya)).toBe(2);
  });

  // Catches: a freeze that nobody asked about while it lasted, and that changed nothing for what was due then.
  it('isn’t charged for what fell due in a freeze that is over before anybody asks, and is for what comes after it', async () => {
    const { maya, sam, id } = await member();
    w.silent = true;
    w.frozen.add(sam.id);
    await w.wait(WEEK + 60n);
    await w.until('nobody to say anything', sam, id, (p) => p.payments[1]?.why === 'paused');
    w.frozen.clear();
    w.silent = false;
    await w.until('it to be kept back', sam, id, (p) => p.asks === 'skipped');
    expect(await paid(sam, maya)).toBe(1);
  });

  it('buys it again where nothing of it was paid yet', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 500)]);
    const { offer } = await w.club(maya, { every: 'week' });
    const id = await w.buy(sam, offer.code);
    w.frozen.add(sam.id);
    await w.join(sam, id);
    const now = await w.until('it to be over', sam, id, (p) => p.state === 'over');
    expect(now.payments[0]).toMatchObject({ state: 'stopping', why: 'frozen' });
    w.frozen.clear();
    await w.rounds(4);
    expect(await paid(sam, maya)).toBe(0);
    const next = await w.buy(sam, offer.code);
    await w.join(sam, next);
    await w.until('the first week', sam, next, (p) => p.state === 'on');
    expect(await paid(sam, maya)).toBe(1);
  });

  it('is never charged later for a week whose time was over before they thawed it', async () => {
    const { maya, sam, id } = await member();
    w.frozen.add(sam.id);
    await w.wait(WEEK + 60n);
    await w.until('it to be kept back', sam, id, (p) => p.payments[1]?.why === 'frozen');
    await w.wait(86_400n);
    await w.until('them to be out', sam, id, (p) => p.state === 'over' && p.seat?.state === 'out');
    w.frozen.clear();
    await w.wait(WEEK);
    await w.rounds(6);
    expect(await paid(sam, maya)).toBe(1);
  });

  it('gives nothing back by itself, is paid all the same, signs nothing new away, and gives it back anew afterwards', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.stranger(200)]);
    const offer = await w.offer(maya);
    const id = await w.buy(sam, offer.code);
    const payment = (await w.until('it to arrive', sam, id, (p) => p.state === 'on')).payments[0]?.id ?? '';
    const back = (amount: string) => ({ params: { id: payment }, body: { id: randomUUID(), amount, left: '50' } });
    const [first, second] = [back('20'), back('5')];
    const asked = await w.ok(maya, call.BACKS_CREATE, first);
    const later = await w.ok(maya, call.BACKS_CREATE, second);
    await w.ok(maya, call.BACK_SIGN, { params: { id: first.body.id }, body: await w.signed(maya.wallet, asked.toSign) });
    w.frozen.add(maya.id);
    const body = await w.signed(maya.wallet, later.toSign);
    expect(await w.no(maya, call.BACK_SIGN, { params: { id: second.body.id }, body })).toBe('409 get_paid.frozen');
    await w.finish();
    await until('it to be given up', () => w.ok(maya, call.BACKS_CREATE, first), {
      good: ({ back: b, toSign }) => b.state === 'stopped' && b.why === 'frozen' && toSign.length === 0,
    });
    const other = await w.stranger(50);
    const its = await w.buy(other, offer.code);
    await w.until('somebody else’s payment', other, its, (p) => p.state === 'on');
    await w.rounds(5);
    expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toEqual([]);
    w.frozen.clear();
    await w.rounds(5);
    expect(await w.chain.transfers(maya.wallet.address, sam.wallet.address)).toEqual([]);
    const { needs } = await w.ok(maya, call.MORNING_READ);
    expect(needs).toEqual([expect.objectContaining({ what: 'back', payment, words: expect.stringContaining('$20 didn’t go back to') })]);
    const anew = back('20');
    const { toSign } = await w.ok(maya, call.BACKS_CREATE, anew);
    await w.ok(maya, call.BACK_SIGN, { params: { id: anew.body.id }, body: await w.signed(maya.wallet, toSign) });
    await until('it to go back', () => w.balance(sam), { good: (has) => has === usd(170) });
    expect((await w.ok(maya, call.MORNING_READ)).needs).toEqual([]);
  });

  // Catches: a lower price that somebody said yes to and that nobody has written down, and an old yes that is called wrong once the price has fallen.
  it('hears that a lower price isn’t signed while nobody can say whether they have, and the first yes stays one', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 500)]);
    const { offer } = await w.club(maya, { every: 'week' });
    const id = randomUUID();
    const { toSign } = await w.ok(sam, call.BUYS_CREATE, { params: { code: offer.code }, body: { id } });
    const first = { params: { id }, body: await w.signed(sam.wallet, toSign.slice(0, 2)) };
    await w.ok(sam, call.BUY_SIGN, first);
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
    const words = await w.ok(sam, call.BUY_WORDS, { params: { id }, body: {} });
    const lower = { params: { id }, body: await w.signed(sam.wallet, words.toSign.slice(0, 2)) };
    w.silent = true;
    expect(await w.no(sam, call.BUY_SIGN, lower)).toBe('503 get_paid.account_unseen');
    w.silent = false;
    expect(await w.ok(sam, call.BUY_SIGN, first)).toMatchObject({ asks: 'cheaper', amount: '40' });
    expect((await w.ok(sam, call.BUY_SIGN, lower)).asks).toBeNull();
    expect((await w.ok(sam, call.BUY_SIGN, first)).asks).toBeNull();
    await w.join(sam, id);
    await until('the first week', () => w.balance(maya), { good: (has) => has === usd(40) });
  });

  // Catches: a lower price that somebody said yes to and that nobody has written down, and an old yes that is called wrong once the price has fallen.
  it('hears that a lower price isn’t signed while nobody can say whether they have, and the first yes stays one', async () => {
    const [maya, sam] = await Promise.all([w.person('maya'), w.person('sam', 500)]);
    const { offer } = await w.club(maya, { every: 'week' });
    const id = randomUUID();
    const { toSign } = await w.ok(sam, call.BUYS_CREATE, { params: { code: offer.code }, body: { id } });
    const first = { params: { id }, body: await w.signed(sam.wallet, toSign.slice(0, 2)) };
    await w.ok(sam, call.BUY_SIGN, first);
    await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
    const words = await w.ok(sam, call.BUY_WORDS, { params: { id }, body: {} });
    const lower = { params: { id }, body: await w.signed(sam.wallet, words.toSign.slice(0, 2)) };
    w.silent = true;
    expect(await w.no(sam, call.BUY_SIGN, lower)).toBe('503 get_paid.account_unseen');
    w.silent = false;
    expect(await w.ok(sam, call.BUY_SIGN, first)).toMatchObject({ asks: 'cheaper', amount: '40' });
    expect((await w.ok(sam, call.BUY_SIGN, lower)).asks).toBeNull();
    expect((await w.ok(sam, call.BUY_SIGN, first)).asks).toBeNull();
    await w.join(sam, id);
    await until('the first week', () => w.balance(maya), { good: (has) => has === usd(40) });
  });

  it('can still take back what they signed', async () => {
    const { maya, sam, id } = await member();
    w.frozen.add(sam.id);
    const { toSign } = await w.ok(sam, call.BUY_STOP, { params: { id }, body: {} });
    await w.ok(sam, call.BUY_STOP_SIGN, { params: { id }, body: await w.signed(sam.wallet, toSign) });
    // In a block, and not only on its way: what comes into one later is not made certain by the next line.
    await w.until('the next week to be stopped', sam, id, (p) => p.payments[1]?.state === 'stopping' && p.payments[1].transaction !== null);
    await w.finish();
    await w.until('that to be certain', sam, id, (p) => p.payments[1]?.state === 'stopped');
    w.frozen.clear();
    await w.wait(WEEK + 60n);
    await w.rounds(5);
    expect(await paid(sam, maya)).toBe(1);
  });
});

it('while nobody can say who has, nothing leaves anybody with an account, and whoever has none pays as ever', async () => {
  const { maya, sam, offer, id } = await member();
  const lee = await w.person('lee', 100);
  w.silent = true;
  await w.wait(WEEK + 60n);
  await w.until('it to be paused', sam, id, (p) => p.payments[1]?.why === 'paused');
  const words = await w.ok(lee, call.BUYS_CREATE, { params: { code: offer.code }, body: { id: randomUUID() } });
  const signs = { params: { id: words.purchase.id }, body: await w.signed(lee.wallet, words.toSign) };
  expect(await w.no(lee, call.BUY_SIGN, signs)).toBe('503 get_paid.account_unseen');
  const once = await w.offer(maya);
  const tom = await w.stranger(50);
  await w.until('somebody without an account', tom, await w.buy(tom, once.code), (p) => p.state === 'on');
  expect([await paid(sam, maya), await paid(lee, maya)]).toEqual([1, 0]);
  w.silent = false;
  await until('it to go', () => paid(sam, maya), { good: (n) => n === 2 });
});
