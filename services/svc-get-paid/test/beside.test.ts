import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import * as call from '@intafaced/get-paid-contract';
import { freePort } from '@intafaced/feature-test-kit';
import { hexOf } from '@intafaced/feature-kit';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { termsOf, type PaymentRow } from '../src/rows.js';
import type { Money } from './support/money.js';
import { USD } from './support/chain.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/** Get paid and another part of the app that pays from the same wallets, with svc-money between them, whose answers get lost and which goes away. */
let w: World;
let money: Money;
let line: Server;
/** What happens to a question. `lost`: it was heard, and the answer never comes. `gone`: it never gets there. */
let takes: 'heard' | 'lost' | 'gone' = 'heard';
let asked = 0;
/** Whether what was signed before gets there, or null: as it comes. */
let carries: Promise<boolean> | null = null;
/** What somebody does right before a question is heard. */
let before: (() => Promise<unknown>) | null = null;
/** `next`: what is said next of money that goes back stays on its way, until somebody lets it go. */
let late: 'no' | 'next' | (() => void) = 'no';
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  line = createServer(async (req, res) => {
    if (req.url?.endsWith('/carry') === true && carries !== null && !(await carries)) return void res.destroy();
    const isTake = req.url?.endsWith('/takes') === true;
    if (isTake) asked++;
    const first = isTake ? before : null;
    if (first !== null) {
      before = null;
      await first();
    }
    if (late === 'next' && req.url?.endsWith('/v1/refunds') === true) await new Promise<void>((goes) => void (late = goes));
    if (isTake && takes === 'gone') return void res.destroy();
    const on = request(`${money.url}${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
      if (isTake && takes === 'lost') {
        answer.resume();
        return void res.destroy();
      }
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    on.on('error', () => res.destroy());
    req.pipe(on);
  });
  const port = await freePort();
  await new Promise<void>((ready) => line.listen(port, '127.0.0.1', ready));
  w.env.GET_PAID_MONEY_URL = `http://127.0.0.1:${port}`;
  await w.start();
});
beforeEach(() => {
  takes = 'heard';
  carries = null;
  before = null;
  late = 'no';
});
afterAll(async () => {
  await w?.stop();
  line?.closeAllConnections();
  line?.close();
});

const payerOf = (human: Human) => ({ userId: human.id, wallet: human.wallet.address.toLowerCase() });
/** They send so much to a friend. */
const friend = (human: Human, amount: string) => {
  const nonce = `0x${randomUUID().replaceAll('-', '').padStart(64, '0')}`;
  const diesAt = new Date((Number(w.app.head?.time ?? 0n) + 3_600) * 1000).toISOString();
  const what = { kind: 'person' as const, title: 'A friend', payee: null };
  const one = {
    key: `send:${nonce}`,
    amount,
    to: `0x${'5e'.repeat(20)}`,
    toUser: null,
    nonce,
    validFrom: null,
    diesAt,
    what,
    refunds: null,
  };
  return money.people.take({ ...payerOf(human), takes: [one] });
};
const purse = (human: Human) => money.people.purse(payerOf(human));
const opened = async (buyer: Human, code: string, id = randomUUID()) => {
  const { toSign } = await w.ok(buyer, call.BUYS_CREATE, { params: { code }, body: { id } });
  return { id, toSign };
};
const signs = async (who: Human, { id, toSign }: { id: string; toSign: readonly call.ToSign[] }) => ({
  params: { id },
  body: await w.signed(who.wallet, toSign),
});
/** Whether the service has heard again that svc-money is there. */
const heard = () => until('svc-money to answer', () => w.app.promises?.told, { good: (told) => told === true });
/** Everything that was signed is told to svc-money once more, as after an answer that got lost. */
const toldAgain = async () => {
  if (!w.app.promises) throw new Error('nobody asks svc-money');
  w.app.promises.told = false;
  await heard();
};

// Catches: a dollar promised to a friend and to a seller, and one promised to a seller that a friend gets.
it('a dollar that another part of the app has promised buys nothing, and the other way round', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '5' });
  const ada = await w.person('ada', 10);
  const early = await opened(ada, offer.code);
  expect(await friend(ada, '8')).toMatchObject({ ok: true });
  // What to sign was given out before the friend came. It is still too late.
  const late = await signs(ada, early);
  expect(await w.no(ada, call.BUY_SIGN, late)).toBe('409 get_paid.not_enough');
  expect(await w.read(ada, early.id)).toMatchObject({ state: 'to_sign', refused: expect.stringContaining('isn’t enough') });
  // With more money the same purchase can be signed after all.
  await w.chain.mint(ada.wallet.address, usd(5));
  await w.ok(ada, call.BUY_SIGN, late);
  await w.until('it to arrive', ada, early.id, (p) => p.state === 'on' && p.refused == null);
  const ben = await w.person('ben', 10);
  const id = await w.buy(ben, offer.code);
  expect(await friend(ben, '5.000001')).toEqual({ ok: false, code: 'money.not_enough' });
  await w.until('it to arrive', ben, id, (p) => p.state === 'on');
  // Both at once: one of them, whichever comes first.
  const cid = await w.person('cid', 5);
  const both = await signs(cid, await opened(cid, offer.code));
  const [bought, sent] = await Promise.all([w.ask(cid, call.BUY_SIGN, both), friend(cid, '5')]);
  expect([bought.status === 200, sent.ok].filter(Boolean)).toHaveLength(1);
});

// Catches: a purchase that is taken twice, or never, because the yes to it got lost on the way.
it('a yes that got lost: it says that it waits, nothing goes, and then it goes by itself, once', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '10' });
  const dan = await w.person('dan', 10);
  const press = await signs(dan, await opened(dan, offer.code));
  takes = 'lost';
  expect(await w.ok(dan, call.BUY_SIGN, press)).toMatchObject({ state: 'paused' });
  expect((await purse(dan)).promised).toBe('10');
  await w.rounds(3);
  expect(await w.balance(maya)).toBe(0n);
  takes = 'heard';
  await w.until('it to arrive', dan, press.params.id, (p) => p.state === 'on');
  await w.ok(dan, call.BUY_SIGN, press);
  await w.rounds(3);
  expect([await w.balance(dan), await w.balance(maya)]).toEqual([0n, usd(10)]);
});

// Catches: a payment that nobody promised and that goes later anyway, and somebody who is never told that theirs didn't go.
it('a no that comes later throws the signature away, and the page says why', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '10' });
  const flo = await w.person('flo', 10);
  const press = await signs(flo, await opened(flo, offer.code));
  takes = 'gone';
  const waits = await w.ok(flo, call.BUY_SIGN, press);
  // Nobody is let into a group for a payment that nobody has agreed to.
  expect(waits).toMatchObject({ state: 'paused', seat: { state: 'out', door: null } });
  expect(await friend(flo, '4')).toMatchObject({ ok: true });
  takes = 'heard';
  const after = await w.until('it to say no', flo, press.params.id, (p) => p.state === 'to_sign');
  expect(after.refused).toContain('isn’t enough');
  await w.rounds(3);
  expect(await w.balance(maya)).toBe(0n);
  await w.chain.mint(flo.wallet.address, usd(4));
  await w.ok(flo, call.BUY_SIGN, press);
  await w.join(flo, press.params.id);
  await w.until('the first week', flo, press.params.id, (p) => p.state === 'on');
  expect(await w.balance(maya)).toBe(usd(10));
});

// Catches: later months that read as settled, on the page of whoever signed them, before anybody has agreed to them.
it('months that begin later say that they wait for a yes, and a no takes them all back', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '10', freeDays: 1 });
  const says = (p: call.Purchase) => [p.state, p.paidUntil !== null, ...new Set(p.payments.map((x) => `${x.state} ${x.why}`))];
  const ivy = await w.person('ivy', 10);
  const press = await signs(ivy, await opened(ivy, offer.code));
  takes = 'gone';
  expect(says(await w.ok(ivy, call.BUY_SIGN, press))).toEqual(['paused', false, 'planned paused']);
  takes = 'heard';
  expect(says(await w.until('the yes', ivy, press.params.id, (p) => p.state === 'on'))).toEqual(['on', true, 'planned null']);
  // Somebody else has turned all payments off by the time that svc-money hears of it.
  const gus = await w.person('gus', 10);
  const other = await signs(gus, await opened(gus, offer.code));
  takes = 'gone';
  expect(says(await w.ok(gus, call.BUY_SIGN, other))).toEqual(['paused', false, 'planned paused']);
  const headers = { ...w.door.says(gus.key), 'content-type': 'application/json' };
  expect((await fetch(`${money.url}/v1/off`, { method: 'POST', headers, body: '{}' })).status).toBe(200);
  takes = 'heard';
  const after = await w.until('the no', gus, other.params.id, (p) => p.state === 'to_sign');
  expect([after.refused, after.paidUntil]).toEqual([expect.stringContaining('stopped payments'), null]);
});

// Catches: one that somebody stopped before anybody agreed to it, and that goes once the answer comes.
it('stopped while it still waits for its yes, it never goes', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '10' });
  const kim = await w.person('kim', 10);
  const press = await signs(kim, await opened(kim, offer.code));
  takes = 'lost';
  await w.ok(kim, call.BUY_SIGN, press);
  const { toSign } = await w.ok(kim, call.BUY_STOP, { params: { id: press.params.id }, body: {} });
  takes = 'heard';
  await w.rounds(3);
  await w.ok(kim, call.BUY_STOP_SIGN, await signs(kim, { id: press.params.id, toSign }));
  await until('it to be free again', () => purse(kim), { good: (p) => p.free === '10' });
  expect(await w.balance(maya)).toBe(0n);
});

// Catches: a member who can't use their money for a year, one whose next month is given away on its day, and a lower price that nobody hears of.
it('a membership holds back only the month that is due, and a lower price holds back less', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '10' });
  const eve = await w.person('eve', 25);
  const id = await w.buy(eve, offer.code);
  await w.join(eve, id);
  await w.until('the first week', eve, id, (p) => p.state === 'on');
  const first = await until('the first one to be seen there', () => purse(eve), { good: (p) => p.free === '15' });
  expect(first.promised).toBe('0');
  expect(first.later.length).toBeGreaterThan(5);
  await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '4' } });
  const { toSign } = await w.ok(eve, call.BUY_WORDS, { params: { id }, body: {} });
  // Somebody who has paid stays in, whatever becomes of the answer to the lower price.
  takes = 'lost';
  expect(await w.sign(eve, id, toSign)).toMatchObject({ state: 'on', seat: { state: 'in' } });
  await w.rounds(2);
  takes = 'heard';
  await until('it to be known there', async () => (await w.app.sql`SELECT 1 FROM payments WHERE asks AND stop_asked_at IS NULL`).length, {
    good: (n) => n === 0,
  });
  await w.wait(7n * 86_400n + 60n);
  await w.until('the second week', eve, id, (p) => p.payments[1]?.state === 'arrived');
  expect(await w.chain.transfers(eve.wallet.address, maya.wallet.address)).toEqual([usd(10), usd(4)]);
  await until('the second one to be seen there', () => purse(eve), { good: (p) => p.free === '11' });
});

// Catches: a member with more signed months than fit into one question, whose months are never asked for and never go.
it('a lower price for more months than one question holds reaches all of them', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '3' });
  const ned = await w.person('ned', 100);
  const id = await w.buy(ned, offer.code);
  await w.join(ned, id);
  const paid = (weeks: number) => (p: call.Purchase) =>
    p.payments.filter(({ state }) => ['arrived', 'paid'].includes(state)).length === weeks;
  await w.until('the first week', ned, id, paid(1));
  for (let weeks = 2; weeks <= 11; weeks++) {
    await w.wait(7n * 86_400n);
    await w.until(`week ${weeks}`, ned, id, paid(weeks));
  }
  const more = async () => (await w.ok(ned, call.BUY_WORDS, { params: { id }, body: {} })).toSign;
  await w.sign(ned, id, await more());
  await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '2' } });
  const lower = await more();
  expect(lower).toHaveLength(13);
  await w.sign(ned, id, lower);
  await w.wait(7n * 86_400n);
  await w.until('week 12', ned, id, paid(12));
  expect((await w.chain.transfers(ned.wallet.address, maya.wallet.address)).slice(-2)).toEqual([usd(3), usd(2)]);
  expect(await w.app.sql`SELECT 1 FROM payments WHERE asks AND stop_asked_at IS NULL`).toHaveLength(0);
});

// Catches: more given back than came, what goes back before the payment is there for good, and a refund that is forgotten because the money came later.
it('giving back is promised there too, once the payment is there for good, and never more than came', async () => {
  const [maya, fay] = [await w.person('maya'), await w.person('fay', 10)];
  const offer = await w.offer(maya, { amount: '10' });
  await w.buy(fay, offer.code);
  const payment = await until('it to stand in the list', () => w.ok(maya, call.MORNING_READ).then((m) => m.came[0]), {
    good: (c) => c !== undefined && c.left === '10',
  });
  const back = async (amount: string, left = '10') => {
    const id = randomUUID();
    const { toSign } = await w.ok(maya, call.BACKS_CREATE, { params: { id: payment?.id ?? '' }, body: { id, amount, left } });
    return signs(maya, { id, toSign });
  };
  const [first, second] = [await back('7'), await back('6')];
  expect(await w.ok(maya, call.BACK_SIGN, first)).toMatchObject({ state: 'held', why: 'final' });
  expect(await w.no(maya, call.BACK_SIGN, second)).toBe('409 get_paid.more_than_came');
  await w.rounds(3);
  expect(await w.balance(fay)).toBe(0n);
  // They pay a friend meanwhile. The money for it comes back an hour later, and so it goes.
  expect(await friend(maya, '5')).toMatchObject({ ok: true });
  await w.chain.finish();
  const said = () => w.ok(maya, call.BACK_SIGN, first);
  await until('it to wait for money', said, { good: (b) => b.why === 'money' });
  await w.chain.mint(maya.wallet.address, usd(5));
  await until('it to arrive', () => w.balance(fay), { good: (has) => has === usd(7) });
});

// Catches: a purchase that is signed and never sent, or a service that has to be started again, because svc-money was away.
it('while svc-money is away our own people sign nothing new, strangers buy as before, and what is on its way arrives', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '4' });
  const [gus, hal, sam] = [await w.person('gus', 10), await w.person('hal', 10), await w.stranger(10)];
  await w.chain.automine(false);
  const going = await w.buy(gus, offer.code);
  const next = await signs(hal, await opened(hal, offer.code));
  await money.kill();
  await until('it to be missed', () => w.app.promises?.told, { good: (told) => told === false });
  expect(await w.no(hal, call.BUY_SIGN, next)).toBe('503 get_paid.network_unseen');
  const theirs = await w.buy(sam, offer.code);
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.until('it to arrive', gus, going, (p) => p.state === 'on');
  await w.until('it to arrive', sam, theirs, (p) => p.state === 'on');
  await money.start();
  await heard();
  await w.ok(hal, call.BUY_SIGN, next);
  await w.until('it to arrive', hal, next.params.id, (p) => p.state === 'on');
  expect(await w.balance(maya)).toBe(usd(12));
});

// Catches: somebody who can't pay, or can't give back, because one answer of svc-money was lost a moment ago.
it('one lost answer of svc-money stops nobody: whoever presses waits for the next one', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '4' });
  const kim = await w.person('kim', 10);
  const press = await signs(kim, await opened(kim, offer.code));
  carries = Promise.resolve(false);
  await until('it to be missed', () => w.app.promises?.told, { good: (told) => told === false });
  let comes!: (ok: boolean) => void;
  carries = new Promise((ready) => (comes = ready));
  const pressed = w.ask(kim, call.BUY_SIGN, press);
  // They wait, and hear no "no" meanwhile.
  expect(await Promise.race([pressed.then(({ status }) => status), w.rounds(5).then(() => 'waits')])).toBe('waits');
  comes(true);
  expect((await pressed).status).toBe(200);
  await w.until('it to arrive', kim, press.params.id, (p) => p.state === 'on');
  expect(await w.balance(maya)).toBe(usd(4));
});

// Catches: money that leaves the wallet of an account while nothing of it stands in that account, where its owner could stop it.
it('the wallet of an account pays from the account alone, and what it had signed before stands there too', async () => {
  const maya = await w.person('maya');
  const offer = await w.offer(maya, { amount: '6' });
  const lea = await w.person('lea', 10);
  const outside: Stranger = { ...(await w.stranger()), wallet: lea.wallet };
  await expect(w.buy(outside, offer.code)).rejects.toThrow('get_paid.account_wallet');
  expect((await purse(lea)).promised).toBe('0');
  await w.until('it to arrive', lea, await w.buy(lea, offer.code), (p) => p.state === 'on');

  // Signed while nobody knew whose the wallet is.
  const { offer: club } = await w.club(maya, { every: 'week', amount: '5' });
  const sam = await w.stranger(20);
  const id = await w.buy(sam, club.code);
  await w.join(sam, id);
  await w.until('the first week', sam, id, (p) => p.state === 'on');
  const kim: Human = { ...(await w.person('kim')), wallet: sam.wallet };
  w.people.set(kim.id, kim);
  expect((await w.ok(kim, call.MORNING_READ)).buys).toEqual([]);
  await w.wait(7n * 86_400n + 60n);
  await w.until('the second week', sam, id, (p) => p.payments[1]?.state === 'arrived');
  expect((await w.ok(kim, call.MORNING_READ)).buys.map((b) => b.id)).toEqual([id]);
  expect((await w.ok(kim, call.MOVED_READ)).moved.map((m) => m.did)).toEqual(['bought', 'bought']);
  await until('what it signed to be promised', () => purse(kim), { good: (p) => p.later.length > 0 });
  const { toSign } = await w.ok(kim, call.BUY_STOP, { params: { id }, body: {} });
  expect(toSign.length).toBeGreaterThan(0);
  expect((await w.read(sam, id)).state).toBe('ends');
});

/** What somebody says about all that they pay. */
const says = async (who: Human, what: 'off' | 'on' | 'day', body: object = {}) => {
  const headers = { ...w.door.says(who.key), 'content-type': 'application/json' };
  expect((await fetch(`${money.url}/v1/${what}`, { method: 'POST', headers, body: JSON.stringify(body) })).status).toBe(200);
};
const limit = (who: Human, day: string) => says(who, 'day', { day });
// Catches: a shop that can't give money back because its owner reached the limit on what they pay, and a refund that uses that limit up.
it('what goes back to a buyer needs no room in the limit of whoever sold it, with an account or without', async () => {
  const maya = await w.person('maya', 10);
  await limit(maya, '5');
  const offer = await w.offer(maya, { amount: '20' });
  for (const buyer of [await w.person('gil', 20), await w.stranger(20)]) {
    await w.buy(buyer, offer.code);
    const list = () => w.ok(maya, call.MORNING_READ).then((m) => m.came.find((c) => c.left === '20'));
    const payment = await until('it to stand in the list', list, { good: (c) => c !== undefined });
    await w.chain.finish();
    const body = { id: randomUUID(), amount: '20', left: '20' };
    const { toSign } = await w.ok(maya, call.BACKS_CREATE, { params: { id: payment?.id ?? '' }, body });
    await w.ok(maya, call.BACK_SIGN, await signs(maya, { id: body.id, toSign }));
    await until('it to be back', () => w.balance(buyer), { good: (has) => has === usd(20) });
  }
  expect(await friend(maya, '5.01')).toEqual({ ok: false, code: 'money.over_day' });
  expect(await friend(maya, '5')).toMatchObject({ ok: true });
});

/** Signs at 80 while nobody hears the question, and then for 40, because the price has fallen. */
const cheaper = async (handle: string, day: string, first: 'lost' | 'gone') => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '80' });
  const who = await w.person(handle, 200);
  await limit(who, day);
  const press = await signs(who, await opened(who, offer.code));
  press.body.signatures.splice(1);
  takes = first;
  expect((await w.ok(who, call.BUY_SIGN, press)).state).toBe('paused');
  // Not from the wallet's own key a second time: what it signed for 80 is good at the token as long as its time lasts.
  const [row] = await w.app.sql<PaymentRow[]>`SELECT * FROM payments WHERE id = ${press.body.signatures[0]?.id ?? ''}`;
  if (row === undefined) throw new Error('nothing was signed');
  const dear = w.app.network.payCall(termsOf(row), hexOf(press.body.signatures[0]?.signature ?? ''));
  await w.ok(maya, call.OFFER_CHANGE, { params: { id: offer.id }, body: { amount: '40' } });
  takes = 'heard';
  const words = await w.ok(who, call.BUY_WORDS, { params: { id: press.params.id }, body: {} });
  const id = press.params.id;
  await w.ok(who, call.BUY_SIGN, await signs(who, { id, toSign: words.toSign.slice(0, 1) }));
  return { maya, who, id, dear };
};
// Catches: a no to the old price that throws away what was signed at the new one, an old signature that nobody was asked for, and a refused amount that
// holds the money in the wallet all the same.
it('the price falls while a question is open: the new one is asked by itself, and the old one is never forgotten', async () => {
  const { maya, who, id } = await cheaper('ivy', '60', 'gone');
  const now = await w.until('a yes to the lower one', who, id, (p) => p.state === 'door');
  expect([now.amount, now.payments[0]?.amount, (await purse(who)).promised]).toEqual(['40', '40', '40']);
  // Told again what was signed, svc-money hears nothing of the 80 that it refused. Twice, because one can be on its way already.
  await toldAgain();
  await toldAgain();
  expect((await purse(who)).promised).toBe('40');
  await w.join(who, id);
  await w.until('the first week', who, id, (p) => p.state === 'on');
  expect(await w.balance(maya)).toBe(usd(40));
  // Where both fit, both are counted: either of them can still arrive.
  for (const first of ['gone', 'lost'] as const) {
    const both = await cheaper(`jon_${first}`, '100', first);
    await w.until('a yes to both', both.who, both.id, (p) => p.state === 'door');
    await toldAgain();
    await toldAgain();
    expect((await purse(both.who)).promised).toBe('80');
    await w.chain.stranger(USD, both.dear);
    await w.until('the old one to arrive', both.who, both.id, (p) => p.payments[0]?.state === 'arrived');
    expect(await w.balance(both.maya)).toBe(usd(80));
  }
});

// Catches: what was signed while nobody was asked, and that svc-money then gives away again.
it('what was signed before svc-money was there is told to it first', async () => {
  const maya = await w.person('maya');
  const { offer } = await w.club(maya, { every: 'week', amount: '10' });
  const ida = await w.person('ida', 10);
  const beside = w.env.GET_PAID_MONEY_URL ?? '';
  await w.running?.close();
  w.env.GET_PAID_MONEY_URL = '';
  await w.start();
  // Signed and kept back, because they haven't come to the group yet.
  const id = await w.buy(ida, offer.code);
  expect((await purse(ida)).free).toBe('10');
  await w.running?.close();
  w.env.GET_PAID_MONEY_URL = beside;
  await w.start();
  expect(await purse(ida)).toMatchObject({ free: '0', promised: '10' });
  expect(await friend(ida, '1')).toEqual({ ok: false, code: 'money.not_enough' });
  await w.join(ida, id);
  await w.until('the first week', ida, id, (p) => p.state === 'on');
});

// Catches: a limit or an "off" that holds for a friend and not for a seller, and a no that nobody can read.
it('what somebody said about their wallet holds for a purchase as well, and the no says which it was', async () => {
  const maya = await w.person('maya');
  const joe = await w.person('joe', 100);
  await limit(joe, '30');
  expect(await friend(joe, '20')).toMatchObject({ ok: true });
  const dear = await opened(joe, (await w.offer(maya, { amount: '10.000001' })).code);
  expect(await w.no(joe, call.BUY_SIGN, await signs(joe, dear))).toBe('409 get_paid.over_day');
  const fits = await signs(joe, await opened(joe, (await w.offer(maya, { amount: '10' })).code));
  await says(joe, 'off');
  expect(await w.no(joe, call.BUY_SIGN, fits)).toBe('409 get_paid.wallet_off');
  expect(await w.balance(maya)).toBe(0n);
  await says(joe, 'on');
  await w.ok(joe, call.BUY_SIGN, fits);
  await w.until('it to arrive', joe, fits.params.id, (p) => p.state === 'on');
  expect(await w.balance(maya)).toBe(usd(10));
  expect(asked).toBeGreaterThan(0);
});

// Catches: a seller who began to give all of it back, thought better of it, and can't give back some of it for a day.
it('one to give back that nobody signed holds no room, and another amount goes in its place beside the day', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(30)];
  const offer = await w.offer(maya, { amount: '30' });
  const payment = (await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on')).payments[0]?.id ?? '';
  await w.chain.finish();
  await limit(maya, '5');
  const opens = async (amount: string) => {
    const id = randomUUID();
    return { id, ...(await w.ok(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left: '30' } })) };
  };
  await opens('30');
  await w.ok(maya, call.BACK_SIGN, await signs(maya, await opens('10')));
  await until('the smaller one to be back', () => w.balance(sam), { good: (has) => has === usd(10) });
  expect([await friend(maya, '5.000001'), (await friend(maya, '5')).ok]).toEqual([{ ok: false, code: 'money.over_day' }, true]);
});

// Catches: a seller who reads that no more can leave today, because their other phone opened a refund of the same payment in the same second.
it('one that is opened on another phone while this one is asked for doesn’t make it count as a payment', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(30)];
  const offer = await w.offer(maya, { amount: '30' });
  const payment = (await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on')).payments[0]?.id ?? '';
  await w.chain.finish();
  await limit(maya, '5');
  const opens = async (amount: string) => {
    const id = randomUUID();
    return { id, ...(await w.ok(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left: '30' } })) };
  };
  const mine = await signs(maya, await opens('20'));
  late = 'next';
  const other = opens('15');
  const goes = await until('the other one to be on its way', async () => late, { good: (is) => typeof is === 'function' });
  before = () => {
    if (typeof goes === 'function') goes();
    return other;
  };
  await w.ok(maya, call.BACK_SIGN, mine);
  expect(before).toBeNull();
  await until('it to be back', () => w.balance(sam), { good: (has) => has === usd(20) });
  expect([await friend(maya, '5.000001'), (await friend(maya, '5')).ok]).toEqual([{ ok: false, code: 'money.over_day' }, true]);
});

// Catches: a refund that its seller signed, and that waits for ever because another one of the same payment was opened after it.
it.each(['before', 'after'] as const)(
  'of two that are open for the same payment the one they sign goes beside the day, signed %s the payment is there for good',
  async (when) => {
    const [maya, sam] = [await w.person('maya'), await w.stranger(30)];
    const offer = await w.offer(maya, { amount: '30' });
    const payment = (await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on')).payments[0]?.id ?? '';
    await limit(maya, '5');
    const opens = async (amount: string) => {
      const id = randomUUID();
      return { id, ...(await w.ok(maya, call.BACKS_CREATE, { params: { id: payment }, body: { id, amount, left: '30' } })) };
    };
    const [first, second] = [await opens('20'), await opens('25')];
    if (when === 'after') await w.chain.finish();
    await w.ok(maya, call.BACK_SIGN, await signs(maya, first));
    if (when === 'before') await w.chain.finish();
    await until('the one they signed to be back', () => w.balance(sam), { good: (has) => has === usd(20) });
    expect(await w.no(maya, call.BACK_SIGN, await signs(maya, second))).toBe('409 get_paid.more_than_came');
    expect([await friend(maya, '5.000001'), (await friend(maya, '5')).ok]).toEqual([{ ok: false, code: 'money.over_day' }, true]);
  },
);

// Catches: a refund that was signed before its seller stopped payments, and that goes by itself once they pay again.
it('what goes back and was signed before they stopped payments never goes later, and is given back anew', async () => {
  const [maya, sam] = [await w.person('maya'), await w.stranger(10)];
  const offer = await w.offer(maya, { amount: '10' });
  const payment = (await w.until('it to arrive', sam, await w.buy(sam, offer.code), (p) => p.state === 'on')).payments[0]?.id ?? '';
  const asks = () => ({ params: { id: payment }, body: { id: randomUUID(), amount: '10', left: '10' } });
  const first = asks();
  const { toSign } = await w.ok(maya, call.BACKS_CREATE, first);
  await w.ok(maya, call.BACK_SIGN, await signs(maya, { id: first.body.id, toSign }));
  await says(maya, 'off');
  await says(maya, 'on');
  await w.chain.finish();
  await until('it to be given up', () => w.ok(maya, call.BACKS_CREATE, first), { good: ({ back }) => back.state === 'stopped' });
  await w.rounds(3);
  expect(await w.balance(sam)).toBe(0n);
  const { needs } = await w.ok(maya, call.MORNING_READ);
  expect(needs).toEqual([expect.objectContaining({ what: 'back', payment, words: expect.stringContaining('you had stopped payments') })]);
  const anew = asks();
  const again = await w.ok(maya, call.BACKS_CREATE, anew);
  await w.ok(maya, call.BACK_SIGN, await signs(maya, { id: anew.body.id, toSign: again.toSign }));
  await until('it to be back', () => w.balance(sam), { good: (has) => has === usd(10) });
});
