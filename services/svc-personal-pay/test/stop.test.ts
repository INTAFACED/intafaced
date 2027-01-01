import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** Payments are stopped for everybody: nobody is paid, nothing is lost for good, and what stays somebody's own goes on. */
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.withMoney();
  await w.start();
  await until('our contract to be there', () => w.app.spends, { good: (is) => is });
});
afterAll(() => w?.stop());
afterEach(() => void (w.halted = false));

const NO = '503 personal_pay.stopped';
const DAY = 86_400n;
const got = (from: Human, to: Human) => w.chain.transfers(from.wallet.address, to.wallet.address);
const words = async (from: Human, to: string, amount: string) => {
  const id = randomUUID();
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { id, at: { id }, body: await w.sign(from, toSign) };
};
const linkWords = async (from: Human, amount: string) => {
  const key = privateKeyToAccount(generatePrivateKey());
  const made = await w.ok(from, call.LINKS_CREATE, { body: { id: randomUUID(), claimKey: key.address, amount, note: '', openForDays: 7 } });
  return { key, code: made.link.code, at: { code: made.link.code }, body: await w.sign(from, made.toSign) };
};

// Catches: a payment that somebody can still begin or sign then, an unread answer taken for a yes, and a page that says nothing of it.
it.each([true, null])('nobody is paid while the answer is %s, and it goes once they go again', async (halted) => {
  const one = halted === null ? 'x' : 'y';
  const [ada, ben] = [await w.person(`ada_${one}`, { dollars: 50 }), await w.person(`ben_${one}`, { dollars: 50 })];
  const [pay, link, open] = [await words(ada, `ben_${one}`, '5'), await linkWords(ada, '5'), await linkWords(ada, '4')];
  await w.ok(ada, call.LINK_SIGN, open);
  await w.until('the link to be open', () => w.link(ada, open.code), 'open');
  const { claim } = await w.ok(ben, call.LINK_READ, { at: open.at });
  if (claim === null) throw new Error('it can’t be collected');
  expect((await w.ok(ada, call.OVERVIEW_READ)).standing).not.toHaveProperty('stopped');
  w.halted = halted;
  expect(await w.no(ada, call.PAYMENT_SIGN, pay)).toBe(NO);
  expect(await w.no(ada, call.PAYMENT_WORDS, { at: pay.at, body: {} })).toBe(NO);
  expect(await w.no(ada, call.LINK_SIGN, link)).toBe(NO);
  const more = { id: randomUUID(), to: `ben_${one}`, amount: '1', note: '' };
  expect(await w.no(ada, call.SENDS_CREATE, { body: more })).toBe(NO);
  expect(await w.no(ada, call.REPEATS_CREATE, { body: { ...more, every: 'week', times: 2 } })).toBe(NO);
  expect(await w.no(ben, call.LINK_COLLECT, { at: open.at, body: { signature: await signWith(open.key, claim) } })).toBe(NO);
  const { json } = await w.ask(ada, call.PAYMENT_SIGN, pay);
  expect(JSON.stringify(json)).toContain('Payments are paused for everybody right now. Nothing was sent.');
  // Sending to an address still goes, so the service doesn't say that it is off.
  expect((await w.ok(ada, call.OVERVIEW_READ)).standing).toMatchObject({ stopped: true, service: 'on' });
  await w.rounds(3);
  expect(await got(ada, ben)).toEqual([]);

  w.halted = false;
  await w.ok(ada, call.PAYMENT_SIGN, pay);
  await until('it to arrive', () => got(ada, ben), { good: (all) => all.length === 1 });
});

// Catches: somebody kept from their own money by a stop that is about payments.
it.each([true, null])('what stays their own goes on while the answer is %s', async (halted) => {
  const one = halted === null ? 'x' : 'y';
  const eve = await w.person(`eve_${one}`, { dollars: 50 });
  const fay = await w.person(`fay_${one}`);
  const body = { id: randomUUID(), to: `fay_${one}`, amount: '10', note: '', every: 'day', times: 3 };
  const repeat = await w.ok(eve, call.REPEATS_CREATE, { body });
  await w.ok(eve, call.REPEAT_SIGN, { at: { id: body.id }, body: await w.sign(eve, repeat.toSign) });
  await until('the first to arrive', () => got(eve, fay), { good: (all) => all.length === 1 });
  w.halted = halted;
  // To an address of their own.
  const own = privateKeyToAccount(generatePrivateKey()).address;
  await w.send(eve, { to: own, amount: '20' });
  await until('it to arrive there', () => w.chain.transfers(eve.wallet.address, own), { good: (all) => all.length === 1 });
  // And a stop of what isn't due yet.
  const planned = (await w.repeat(eve, body.id)).payments[1]?.payment.id ?? '';
  const stop = await w.ok(eve, call.PAYMENT_STOP_WORDS, { at: { id: planned } });
  await w.ok(eve, call.PAYMENT_STOP, { at: { id: planned }, body: await w.sign(eve, stop.toSign) });
  await until('it to be stopping', () => w.payment(eve, planned), { good: (p) => p.state === 'stopping' || p.state === 'stopped' });
  await w.rounds(3);
  expect(await got(eve, fay)).toEqual([usd(10)]);
});

// The network's clock goes on by a day here, so whatever plans for tomorrow comes before it.
// Catches: what was signed before going out all the same, twice afterwards, or never.
it('what was signed before waits, and goes once afterwards', async () => {
  const [cleo, dan] = [await w.person('cleo', { dollars: 50 }), await w.person('dan')];
  const body = { id: randomUUID(), to: 'dan', amount: '10', note: '', every: 'day', times: 3 };
  const { toSign } = await w.ok(cleo, call.REPEATS_CREATE, { body });
  await w.ok(cleo, call.REPEAT_SIGN, { at: { id: body.id }, body: await w.sign(cleo, toSign) });
  await until('the first to arrive', () => got(cleo, dan), { good: (all) => all.length === 1 });
  const second = async () => (await w.repeat(cleo, body.id)).payments[1]?.payment;
  w.halted = true;
  await w.wait(DAY + 60n);
  await until('it to wait', second, { good: (p) => p?.waitsFor === 'service' });
  await w.rounds(4);
  expect([await got(cleo, dan), (await second())?.state]).toEqual([[usd(10)], 'sending']);
  w.halted = false;
  await until('the second to arrive', () => got(cleo, dan), { good: (all) => all.length === 2 });
  await w.rounds(4);
  expect(await got(cleo, dan)).toEqual([usd(10), usd(10)]);
});

// Catches: a shop that is paid all the same, dollars that don't come back or come back twice, and the code of a paid pass kept from its owner.
it('no partner is asked, the dollars come back once, and what is paid stays theirs', async () => {
  const gil = await w.person('gil', { dollars: 50 });
  const buys = async () => {
    const { id } = await w.ok(gil, call.PASS_BUY, { body: { id: randomUUID(), shop: 'coffee-two', price: '10', face: '10' } });
    const { toSign } = await w.ok(gil, call.SPEND_WORDS, { at: { id } });
    return { id, signature: (await w.sign(gil, toSign)).signatures[0]?.signature ?? '' };
  };
  const signs = ({ id, signature }: { id: string; signature: string }) => ({ at: { id }, body: { signature } });
  const is = (id: string, state: call.Spend['state']) =>
    until(`it to be ${state}`, () => w.ok(gil, call.SPEND_READ, { at: { id } }), { good: (now) => now.state === state });
  const first = await buys();
  await w.ok(gil, call.SPEND_SIGN, signs(first));
  await is(first.id, 'paid');
  const supplier = w.running?.passes?.supplier;
  if (!supplier) throw new Error('nobody supplies passes');
  const make = supplier.make.bind(supplier);
  const asked: string[] = [];
  supplier.make = () => Promise.reject(new Error('not now'));
  try {
    const [second, third] = [await buys(), await buys()];
    await w.ok(gil, call.SPEND_SIGN, signs(second));
    await is(second.id, 'held');
    w.halted = true;
    await w.rounds(2);
    supplier.make = (order) => (asked.push(order.id), make(order));
    await w.app.sql`UPDATE shop_passes SET asked_at = NULL WHERE id = ${second.id}`;
    expect(await w.no(gil, call.SPEND_SIGN, signs(third))).toBe(NO);
    expect((await w.ok(gil, call.PASS_CODE, { at: { id: first.id } })).code).not.toBe('');
    await w.rounds(4);
    await w.wait(301n);
    await is(second.id, 'returned');
    await w.rounds(3);
    expect([asked, await w.balance(gil)]).toEqual([[], usd(40)]);
  } finally {
    supplier.make = make;
  }
});
