import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import type { ProcedureRecord } from '@intafaced/contracts/procedure';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { unseen } from '../src/promises.js';
import { Line } from './support/line.js';
import type { Money } from './support/money.js';
import { until, usd, World, type Human } from './support/world.js';

/** People-pay and another part of the app that pays from the same wallets, with svc-money between them, whose answers get lost and which goes away. */
let w: World;
let money: Money;
let line: Line;
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  line = await Line.to(money.url);
  w.env.PERSONAL_PAY_MONEY_URL = line.url;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.close();
});

const shop = async (human: Human, amount: string) => {
  const nonce = `0x${randomUUID().replaceAll('-', '').padStart(64, '0')}`;
  const diesAt = new Date((Number(w.app.head?.time ?? 0n) + 3_600) * 1000).toISOString();
  const what = { kind: 'purchase' as const, title: 'A book', payee: 'shop' };
  const one = {
    key: `order:${nonce}`,
    amount,
    to: `0x${'5e'.repeat(20)}`,
    toUser: null,
    nonce,
    validFrom: null,
    diesAt,
    what,
    refunds: null,
  };
  return money.shop.take({ userId: human.id, wallet: human.wallet.address.toLowerCase(), takes: [one] });
};
const say = async (human: Human, what: 'off' | 'on' | 'day', body: object = {}) => {
  const headers = { ...w.door.says(human.key), 'content-type': 'application/json' };
  const answer = await fetch(`${money.url}/v1/${what}`, { method: 'POST', headers, body: JSON.stringify(body) });
  expect(answer.status).toBe(200);
};
const purse = (human: Human) => money.shop.purse({ userId: human.id, wallet: human.wallet.address.toLowerCase() });
const free = async (human: Human) => (await w.ok(human, call.OVERVIEW_READ)).free;
const made = async (from: Human, { id = randomUUID(), to, amount }: { id?: string; to: string; amount: string }) => {
  const { toSign } = await w.ok(from, call.SENDS_CREATE, { body: { id, to, amount, note: '' } });
  return { at: { id }, body: await w.sign(from, toSign) };
};

// Catches: a dollar promised to a shop and sent to a friend, and one sent to a friend that a shop is promised.
it('a dollar that another part of the app has promised can’t be sent to anybody, and the other way round', async () => {
  const [ada] = [await w.person('ada', { dollars: 10 }), await w.person('ben')];
  const early = await made(ada, { to: 'ben', amount: '5' });
  expect(await shop(ada, '8')).toMatchObject({ ok: true });
  expect(await free(ada)).toBe('2');
  // Its words were given out before the shop came. It is still too late.
  expect(await w.no(ada, call.PAYMENT_SIGN, early)).toBe('409 personal_pay.not_enough');
  expect(await w.no(ada, call.SENDS_CREATE, { body: { id: randomUUID(), to: 'ben', amount: '2.000001', note: '' } })).toBe(
    '409 personal_pay.not_enough',
  );
  await w.send(ada, { to: 'ben', amount: '1.5' });
  expect(await shop(ada, '0.6')).toEqual({ ok: false, code: 'money.not_enough' });
  expect(await shop(ada, '0.5')).toMatchObject({ ok: true });
  // Both at once: one of them, whichever comes first.
  const cid = await w.person('cid', { dollars: 10 });
  const both = await made(cid, { to: 'ben', amount: '6' });
  const [sent, bought] = await Promise.all([w.ask(cid, call.PAYMENT_SIGN, both), shop(cid, '6')]);
  expect([sent.status === 200, bought.ok].filter(Boolean)).toHaveLength(1);
});

// Catches: "nothing was sent" about a payment that goes out a moment later, or one that goes twice, because the yes to it got lost on the way.
it('a yes that got lost: the payment is on its way, nobody is told that nothing was sent, and it goes once', async () => {
  const [dan, eve] = [await w.person('dan', { dollars: 10 }), await w.person('eve')];
  const all = await made(dan, { to: 'eve', amount: '10' });
  line.losesAnswer = /takes$/;
  expect(await w.ok(dan, call.PAYMENT_SIGN, all)).toMatchObject({ state: 'sending', final: false });
  expect(line.losesAnswer).toBeNull();
  expect(await w.ok(dan, call.OUTCOME_READ, { at: all.at })).not.toMatchObject({ answer: 'not_paid' });
  // Whoever presses again, and twice at once, gets the same payment.
  await Promise.all([w.ok(dan, call.PAYMENT_SIGN, all), w.ok(dan, call.PAYMENT_SIGN, all)]);
  await w.until('it to arrive', () => w.payment(dan, all.at.id), 'arrived');
  await w.rounds(3);
  expect([await w.balance(dan), await w.balance(eve)]).toEqual([0n, usd(10)]);
});

// Catches: dollars that stay promised for payments nobody has a signature for any more, because the first of them was over when the question was asked again.
it('a yes that got lost for longer than the first of them had: that one is missed, and the others go', async () => {
  const [ann, bob] = [await w.person('ann', { dollars: 10 }), await w.person('bob')];
  const id = randomUUID();
  const { toSign } = await w.ok(ann, call.REPEATS_CREATE, { body: { id, to: 'bob', amount: '4', note: '', every: 'day', times: 3 } });
  line.losesAnswer = /takes$/;
  line.isCutAfter = true;
  const signed = await w.ok(ann, call.REPEAT_SIGN, { at: { id }, body: await w.sign(ann, toSign) });
  // Nobody knows of a yes yet, also not for the ones of the next days.
  expect(signed.payments.map(({ payment }) => payment.waitsFor)).toEqual(['service', 'service', 'service']);
  await w.wait(86_405n);
  await w.chain.finish();
  await until('the first to be over there', async () => (await purse(ann)).later.length, { good: (left) => left === 1 });
  line.isCut = null;
  const now = await until('the second to go', () => w.repeat(ann, id), {
    good: ({ payments: [, second] }) => ['arrived', 'paid'].includes(second?.payment.state ?? ''),
  });
  expect(now.payments.map(({ payment }) => payment.state)).toEqual(['missed', expect.stringMatching(/^(arrived|paid)$/), 'planned']);
  expect(await w.balance(bob)).toBe(usd(4));
  // What is kept for them is what they can still send, and nothing else.
  await until('the purse to agree', () => purse(ann), {
    good: ({ has, promised, free: left }) => has === '6' && promised === '0' && left === '6',
  });
});

// Catches: every payment of a repeat given up because its first one was over by the time the answer came.
it('a question that waits until the first of them is over: the others go all the same', async () => {
  const [pia, rob] = [await w.person('pia', { dollars: 10 }), await w.person('rob')];
  const id = randomUUID();
  const { toSign } = await w.ok(pia, call.REPEATS_CREATE, { body: { id, to: 'rob', amount: '4', note: '', every: 'day', times: 3 } });
  line.losesAnswer = /takes$/;
  line.isCutAfter = true;
  await w.ok(pia, call.REPEAT_SIGN, { at: { id }, body: await w.sign(pia, toSign) });
  // None of the round that ran beside it is under way any more.
  await w.rounds(2);
  // The next question is about all three, and gets there only once the first of them is over.
  let goOn = () => {};
  line.holds = { call: /takes$/, until: new Promise<void>((done) => (goOn = done)) };
  line.isCut = null;
  await until('the question to be under way', async () => line.holds, { good: (waits) => waits === null, everyMs: 5 });
  await w.wait(86_405n);
  await w.chain.finish();
  await until('only the second to be promised there', () => purse(pia), { good: (it) => it.promised === '4' && it.later.length === 1 });
  goOn();
  const now = await until('the second to go', () => w.repeat(pia, id), {
    good: ({ payments: [, second] }) => ['arrived', 'paid'].includes(second?.payment.state ?? ''),
  });
  expect(now.payments.map(({ payment }) => payment.state)).toEqual(['missed', expect.stringMatching(/^(arrived|paid)$/), 'planned']);
  expect(await w.balance(rob)).toBe(usd(4));
});

// Catches: "nothing was sent" about a link that works, after which its owner makes a second one.
it('a press that nobody answered hears how it stands when the one before it was written down in the meantime', async () => {
  const [ivy] = [await w.person('ivy', { dollars: 10 }), await w.person('jan')];
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(ivy, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '3', note: '', openForDays: 7 },
  });
  const [byLink, payment] = [{ at: { code: link.code }, body: await w.sign(ivy, toSign) }, await made(ivy, { to: 'jan', amount: '2' })];
  const { promises } = w.app;
  if (promises === null) throw new Error('nobody is asked');
  // Within one copy of the service they come one after the other.
  const { running, url } = await w.another();
  const presses: [ProcedureRecord, typeof payment | typeof byLink][] = [
    [call.LINK_SIGN, byLink],
    [call.PAYMENT_SIGN, payment],
  ];
  for (const [record, press] of presses) {
    // While this one waits for its answer the other one goes all the way through the other copy, and then there is no answer.
    const free = async () => {
      Reflect.deleteProperty(promises, 'free');
      expect((await w.ask(ivy, record, { ...press, by: url })).status).toBe(200);
      throw unseen();
    };
    Object.defineProperty(promises, 'free', { configurable: true, value: free });
    expect(await w.ask(ivy, record, press)).toMatchObject({ status: 200, json: { amount: record === call.LINK_SIGN ? '3' : '2' } });
    expect(Object.hasOwn(promises, 'free')).toBe(false);
  }
  await running.close();
  // Where nobody can say, it isn't said that nothing was sent.
  const other = await made(ivy, { to: 'jan', amount: '1' });
  line.isCut = /purse/;
  const no = await w.ask(ivy, call.PAYMENT_SIGN, other);
  line.isCut = null;
  expect(no.status).toBe(503);
  expect(JSON.stringify(no.json)).not.toMatch(/nothing/i);
});

// Catches: a payment sent without the yes, a "not paid" while it can still go, and one that can never be signed again after a no.
it('without an answer it waits and is not sent, and a no that comes later throws the signature away', async () => {
  const [lea, max] = [await w.person('lea', { dollars: 10 }), await w.person('max')];
  const one = await made(lea, { to: 'max', amount: '7' });
  line.isCut = /takes$/;
  expect(await w.ok(lea, call.PAYMENT_SIGN, one)).toMatchObject({ state: 'sending', waitsFor: 'service' });
  await w.rounds(3);
  expect(await w.payment(lea, one.at.id)).toMatchObject({ state: 'sending', waitsFor: 'service' });
  expect(await w.ok(lea, call.OUTCOME_READ, { at: one.at })).toMatchObject({ answer: 'not_certain_yet' });
  expect(
    await w.app.sql`SELECT 1 FROM payments WHERE given = ${one.at.id} AND (signature IS NOT NULL OR sent_tx IS NOT NULL)`,
  ).toHaveLength(0);
  expect(await w.balance(max)).toBe(0n);
  // Meanwhile another part of the app gets the dollars.
  expect(await shop(lea, '5')).toMatchObject({ ok: true });
  line.isCut = null;
  await w.until('the no to come', () => w.payment(lea, one.at.id), 'to_sign');
  expect(await w.ok(lea, call.OUTCOME_READ, { at: one.at })).toMatchObject({ answer: 'not_paid' });
  await w.rounds(3);
  expect([await w.balance(max), (await purse(lea)).promised, await free(lea)]).toEqual([0n, '5', '5']);
  // With enough for both it is signed once more, under the same id, and goes.
  await w.chain.mint(lea.wallet.address, usd(2));
  await until('there to be enough', () => w.ask(lea, call.PAYMENT_WORDS, { at: one.at }).then(({ status }) => status), {
    good: (status) => status === 200,
  });
  await w.ok(lea, call.PAYMENT_SIGN, one);
  await w.until('it to arrive', () => w.payment(lea, one.at.id), 'arrived');
  expect(await w.balance(max)).toBe(usd(7));
});

// Catches: "it goes by itself" about something that a freeze keeps back, wherever they read it, and a payment that goes by itself once they are back.
// Also where the network's clock is ahead of ours and no block comes for a while: then it mustn't seem to come due after the freeze.
it('what still waits for its yes says that it is paused while they have frozen their account, and doesn’t go afterwards', async () => {
  await w.wait(60n);
  const [nia, oli] = [await w.person('nia', { dollars: 30 }), await w.person('oli')];
  const one = await made(nia, { to: 'oli', amount: '7' });
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(nia, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '3', note: '', openForDays: 7 },
  });
  const byLink = { at: { code: link.code }, body: await w.sign(nia, toSign) };
  const id = randomUUID();
  const often = await w.ok(nia, call.REPEATS_CREATE, { body: { id, to: 'oli', amount: '2', note: '', every: 'day', times: 2 } });
  line.isCut = /takes$/;
  await w.ok(nia, call.PAYMENT_SIGN, one);
  await w.ok(nia, call.LINK_SIGN, byLink);
  await w.ok(nia, call.REPEAT_SIGN, { at: { id }, body: await w.sign(nia, often.toSign) });
  /** Of the payment, the link and each time of the repeat: on its own page and among all of them. */
  const says = async () => {
    const all = await w.ok(nia, call.OVERVIEW_READ);
    const [payment, itsLink, repeat] = [await w.payment(nia, one.at.id), await w.link(nia, link.code), await w.repeat(nia, id)];
    const times = (r: typeof repeat | undefined) => (r?.payments ?? []).map((p) => p.payment.waitsFor);
    const listed = [all.sent.find((p) => p.id === payment.id), all.links.find((l) => l.id === itsLink.id)].map((x) => x?.waitsFor);
    return [payment.waitsFor, itsLink.waitsFor, ...times(repeat), ...listed, ...times(all.repeats.find((r) => r.id === id))];
  };
  expect(await says()).toEqual(Array.from({ length: 8 }, () => 'service'));
  w.frozen.add(nia.id);
  expect(await says()).toEqual(Array.from({ length: 8 }, () => 'frozen'));
  // Whoever presses once more hears the same.
  expect(await w.ok(nia, call.PAYMENT_SIGN, one)).toMatchObject({ state: 'sending', waitsFor: 'frozen' });
  // Whoever is to get it hears nothing of a freeze.
  expect(JSON.stringify(await w.ok(oli, call.OVERVIEW_READ))).not.toContain('"frozen"');
  w.frozen.clear();
  w.thawed.set(nia.id, new Date());
  const later = vi.spyOn(Date, 'now').mockImplementation(() => performance.timeOrigin + performance.now() + 5_000);
  line.isCut = null;
  await until('the payment to be kept back', () => w.payment(nia, one.at.id), { good: (p) => p.heldBack === true });
  await until('the link to be kept back', () => w.link(nia, link.code), { good: (l) => l.heldBack === true });
  await w.rounds(3);
  later.mockRestore();
  expect([await w.balance(nia), await w.balance(oli)]).toEqual([usd(30), 0n]);
});

// Catches: a payment or a link that goes out after its owner stopped it, because the yes came after that.
it('what is stopped while there is no answer never goes, whatever the answer is', async () => {
  const [nel, ole] = [await w.person('nel', { dollars: 20 }), await w.person('ole')];
  const one = await made(nel, { to: 'ole', amount: '7' });
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(nel, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '6', note: '', openForDays: 7 },
  });
  const at = { code: link.code };
  line.losesAnswer = /takes$/;
  line.isCutAfter = true;
  await w.ok(nel, call.PAYMENT_SIGN, one);
  expect(line.isCut).not.toBeNull();
  expect(await w.ok(nel, call.LINK_SIGN, { at, body: await w.sign(nel, toSign) })).toMatchObject({ state: 'sending', waitsFor: 'service' });
  const { toSign: stop } = await w.ok(nel, call.PAYMENT_STOP_WORDS, { at: one.at });
  await w.ok(nel, call.PAYMENT_STOP, { at: one.at, body: await w.sign(nel, stop) });
  const { toSign: back } = await w.ok(nel, call.LINK_BACK_WORDS, { at });
  await w.ok(nel, call.LINK_TAKE_BACK, { at, body: await w.sign(nel, back) });
  line.isCut = null;
  await until('both numbers to be taken away', async () => (await purse(nel)).promised, { good: (promised) => promised === '0' });
  // Only what is in a block by then becomes final with it, and nothing brings new blocks here.
  await until(
    'both to be in a block',
    async () => [(await w.payment(nel, one.at.id)).transaction, (await w.link(nel, link.code)).arrived],
    {
      good: (both) => both.every(Boolean),
    },
  );
  await w.chain.finish();
  await w.until('it to be stopped', () => w.payment(nel, one.at.id), 'stopped');
  await w.until('it to be back', () => w.link(nel, link.code), 'returned');
  expect([await w.balance(nel), await w.balance(ole)]).toEqual([usd(20), 0n]);
});

// Catches: a review that promises money, and one that is dropped although it is signed and only the answer to it is missing.
it('what nobody signed promises nothing, and what is signed can’t be dropped or made anew as something else', async () => {
  const fay = await w.person('fay', { dollars: 10 });
  await w.person('gus');
  const old = await made(fay, { to: 'gus', amount: '7' });
  await w.ok(fay, call.REVIEW_LEAVE, { at: old.at });
  expect((await purse(fay)).promised).toBe('0');
  const now = await made(fay, { id: old.at.id, to: 'gus', amount: '9' });
  line.losesAnswer = /takes$/;
  await w.ok(fay, call.PAYMENT_SIGN, now);
  expect(await w.ok(fay, call.REVIEW_LEAVE, { at: now.at })).toMatchObject({ what: 'payment' });
  const other = { id: old.at.id, to: 'gus', amount: '2', note: '' };
  await until('it to answer again', () => w.no(fay, call.SENDS_CREATE, { body: other }), {
    good: (no) => no === '409 personal_pay.id_used',
  });
  await w.until('it to arrive', () => w.payment(fay, now.at.id), 'arrived');
  expect(await w.balance(fay)).toBe(usd(1));
});

// Catches: dollars that stay promised for a month to a request that was refused, though nobody has a signature for it.
it('a check that fails promises nothing: not for a moment, and the dollars go to somebody else', async () => {
  const [pia, old, quin] = [
    await w.person('pia', { dollars: 10 }),
    await w.person('roy', { dollars: 10 }),
    await w.person('quin', { dollars: 1 }),
  ];
  await w.person('sue');
  await w.send(pia, { to: 'roy', amount: '1' });
  const ask = randomUUID();
  await w.ok(quin, call.ASKS_CREATE, { body: { id: ask, of: 'pia', amount: '8', note: '', payWithinDays: 30 } });
  const [its] = (await w.ok(pia, call.OVERVIEW_READ)).toAnswer;
  const at = { id: its?.id ?? '' };
  const { toSign } = await w.ok(pia, call.PAYMENT_WORDS, { at });
  const body = await w.sign(pia, toSign);
  // The name that she knows belongs to somebody else by now, and that one is who asks.
  w.rename(old, 'roy_was');
  w.rename(quin, 'roy');
  await w.app.sql`UPDATE people SET handle = NULL WHERE user_id = ${old.id}`;
  await w.app.sql`UPDATE people SET handle = 'roy' WHERE user_id = ${quin.id}`;
  expect(await w.no(pia, call.PAYMENT_SIGN, { at, body })).toBe('409 personal_pay.name_changed');
  expect(await w.payment(pia, at.id)).toMatchObject({ state: 'asked' });
  // Nine are free while the first is still on its way, too.
  await until('the first to have left', () => purse(pia), { good: ({ has, free: left }) => has === '9' && left === '9' });
  expect((await purse(pia)).promised).toBe('0');
  await w.send(pia, { to: 'sue', amount: '9' });
});

// Catches: dollars that are gone from "you can send" with nothing that says where they are.
it('says what is held by any part of the app, and how much of the day is left', async () => {
  const [tom, dan] = [await w.person('tom', { dollars: 10 }), await w.person('uma')];
  expect(await shop(tom, '8')).toMatchObject({ ok: true });
  expect(await w.ok(tom, call.OVERVIEW_READ)).toMatchObject({ held: '8', free: '2', day: { limited: false, left: null } });
  await say(tom, 'day', { day: '9' });
  const { day, freeAt, standing } = await w.ok(tom, call.OVERVIEW_READ);
  // Of which moment that is, so that whoever has a later answer from somewhere else knows which one counts.
  expect(Date.parse(freeAt!)).toBeGreaterThanOrEqual(Date.parse(standing.asOf!) - 60_000);
  expect(day?.left).toBe('1');
  // It can still go for an hour, and counts for a day from then on.
  expect(Math.abs(Date.parse(day?.frees[0]?.from ?? '') - Date.parse(standing.asOf!) - 90_000_000)).toBeLessThan(300_000);
  expect(await w.no(tom, call.PAYMENT_SIGN, await made(tom, { to: 'uma', amount: '1.000001' }))).toBe('409 personal_pay.over_day');
  expect(await w.balance(dan)).toBe(0n);
  // Whoever stopped payments hears it before they fill a form in.
  expect(day?.off).toBeUndefined();
  await say(tom, 'off');
  expect((await w.ok(tom, call.OVERVIEW_READ)).day?.off).toBe(true);
});

// Catches: a payment that stands still, or is signed and never sent, while svc-money is away.
it('while svc-money is away nothing new is signed, what is on its way arrives, and nothing has to be started again', async () => {
  const [hal, ida] = [await w.person('hal', { dollars: 10 }), await w.person('ida')];
  await w.chain.automine(false);
  const going = await w.send(hal, { to: 'ida', amount: '3' });
  const next = await made(hal, { to: 'ida', amount: '4' });
  const ready = () => fetch(`${w.url}/ready`).then(({ status }) => status);
  expect(await ready()).toBe(200);
  await money.kill();
  // Nobody has to run into it first.
  await until('it to say so', ready, { good: (status) => status === 503 });
  expect(await w.no(hal, call.PAYMENT_SIGN, next)).toBe('503 personal_pay.network_unseen');
  expect(await free(hal)).toBeNull();
  expect((await w.payment(hal, next.at.id)).state).toBe('to_sign');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.until('it to arrive', () => w.payment(hal, going), 'arrived');
  expect(await w.balance(ida)).toBe(usd(3));
  await money.start();
  await until('it to say so', ready, { good: (status) => status === 200 });
  await until('it to take a signature', () => w.ask(hal, call.PAYMENT_SIGN, next).then(({ status }) => status), {
    good: (status) => status === 200,
  });
  await w.until('it to arrive', () => w.payment(hal, next.at.id), 'arrived');
  expect([await w.balance(hal), await w.balance(ida), await free(hal)]).toEqual([usd(3), usd(7), '3']);
});

// Catches: a limit or an "off" that holds in one part of the app and not for a friend, and a no that nobody can read.
it('what somebody said about their wallet holds for a friend as well, and the no says which it was', async () => {
  const [joe, kim] = [await w.person('joe', { dollars: 100 }), await w.person('kim')];
  await say(joe, 'day', { day: '30' });
  expect(await shop(joe, '20')).toMatchObject({ ok: true });
  expect(await w.no(joe, call.PAYMENT_SIGN, await made(joe, { to: 'kim', amount: '10.000001' }))).toBe('409 personal_pay.over_day');
  const fits = await made(joe, { to: 'kim', amount: '10' });
  await say(joe, 'off');
  expect(await w.no(joe, call.PAYMENT_SIGN, fits)).toBe('409 personal_pay.wallet_off');
  expect(await w.balance(kim)).toBe(0n);
  await say(joe, 'on');
  await w.ok(joe, call.PAYMENT_SIGN, fits);
  await w.until('it to arrive', () => w.payment(joe, fits.at.id), 'arrived');
  expect(await w.balance(kim)).toBe(usd(10));
});

// Catches: a payment that somebody signed while payments were stopped, whoever that was, and that goes by itself as soon as they go again.
it('what was signed before payments went again never goes by itself, and goes once they say yes again', async () => {
  const [ray, sam] = [await w.person('ray', { dollars: 20 }), await w.person('sam')];
  const [before, during] = [await made(ray, { to: 'sam', amount: '3' }), await made(ray, { to: 'sam', amount: '7' })];
  const key = privateKeyToAccount(generatePrivateKey());
  const { link, toSign } = await w.ok(ray, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: key.address, amount: '2', note: '', openForDays: 7 },
  });
  const byLink = { at: { code: link.code }, body: await w.sign(ray, toSign) };
  line.isCut = /takes$/;
  expect(await w.ok(ray, call.PAYMENT_SIGN, before)).toMatchObject({ state: 'sending' });
  await say(ray, 'off');
  expect(await w.ok(ray, call.PAYMENT_SIGN, during)).toMatchObject({ state: 'sending' });
  expect(await w.ok(ray, call.LINK_SIGN, byLink)).toMatchObject({ state: 'sending' });
  await say(ray, 'on');
  line.isCut = null;
  for (const one of [before, during]) await w.until('the no to come', () => w.payment(ray, one.at.id), 'to_sign');
  await w.until('the no to come', () => w.link(ray, link.code), 'to_sign');
  await w.rounds(3);
  expect(await w.ok(ray, call.OUTCOME_READ, { at: during.at })).toMatchObject({ answer: 'not_paid' });
  expect([await w.balance(ray), await w.balance(sam), (await purse(ray)).promised]).toEqual([usd(20), 0n, '0']);
  await w.ok(ray, call.PAYMENT_SIGN, during);
  await w.until('it to arrive', () => w.payment(ray, during.at.id), 'arrived');
  await w.rounds(3);
  expect([await w.balance(ray), await w.balance(sam)]).toEqual([usd(13), usd(7)]);
});

// Catches: a no that comes long after the press and that nobody ever hears of, so that a payment that never goes looks as if it were on its way.
it('a no that comes late says why, and nothing goes until they sign again', async () => {
  const [una, vic] = [await w.person('una', { dollars: 100 }), await w.person('vic')];
  const all = await made(una, { to: 'vic', amount: '20' });
  const { link, toSign } = await w.ok(una, call.LINKS_CREATE, {
    body: { id: randomUUID(), claimKey: privateKeyToAccount(generatePrivateKey()).address, amount: '15', note: '', openForDays: 7 },
  });
  const byLink = { at: { code: link.code }, body: await w.sign(una, toSign) };
  // The question never gets there, and before it is asked again they lower their limit.
  line.isCut = /takes$/;
  expect(await w.ok(una, call.PAYMENT_SIGN, all)).toMatchObject({ state: 'sending', waitsFor: 'service' });
  await w.ok(una, call.LINK_SIGN, byLink);
  expect(await w.ok(una, call.OUTCOME_READ, { at: all.at })).toMatchObject({ answer: 'not_certain_yet', refused: null });
  await say(una, 'day', { day: '10' });
  line.isCut = null;
  const no = { answer: 'not_paid', final: false, refused: { code: 'personal_pay.over_day', words: expect.stringContaining('24 hours') } };
  const become = (at: { id: string }) =>
    until('the no', () => w.ok(una, call.OUTCOME_READ, { at }), { good: ({ answer }) => answer === 'not_paid' });
  expect(await become(all.at)).toMatchObject({ what: 'payment', ...no });
  expect(await become({ id: link.id })).toMatchObject({ what: 'link', ...no });
  // Only whoever pays hears it.
  expect(await w.ok(vic, call.OUTCOME_READ, { at: all.at })).toMatchObject({ what: null, refused: null });
  await w.rounds(3);
  expect(await w.balance(vic)).toBe(0n);
  // The same signature is the same payment, and hears the same no at once, or goes.
  expect(await w.no(una, call.PAYMENT_SIGN, all)).toBe('409 personal_pay.over_day');
  await say(una, 'off');
  expect(await w.no(una, call.PAYMENT_SIGN, all)).toBe('409 personal_pay.wallet_off');
  expect(await w.ok(una, call.OUTCOME_READ, { at: all.at })).toMatchObject({ refused: { code: 'personal_pay.wallet_off' } });
  expect(await purse(una)).toMatchObject({ promised: '0' });
});

// Catches: "there isn’t enough" about dollars that are kept for this very payment, a second promise beside the first.
it('what a freeze kept back stays promised once, and "Pay now" can take the whole wallet', async () => {
  const [lea, max] = [await w.person('lea', { dollars: 10 }), await w.person('max')];
  const all = await made(lea, { to: 'max', amount: '10' });
  let asked = 0;
  // svc-money has said yes by then, and it is about to go.
  w.freezeAsked = (id) => void (id === lea.id && ++asked === 2 && w.frozen.add(id));
  await w.ok(lea, call.PAYMENT_SIGN, all);
  await until('it to be kept back', () => w.payment(lea, all.at.id), { good: (p) => p.heldBack === true });
  w.freezeAsked = null;
  w.frozen.clear();
  await w.rounds(3);
  expect([await w.balance(max), (await purse(lea)).promised]).toEqual([0n, '10']);
  // It is theirs, and kept for this one, which says so to them alone.
  expect([(await w.payment(lea, all.at.id)).setAside, 'setAside' in (await w.payment(max, all.at.id).catch(() => ({})))]).toEqual([
    true,
    false,
  ]);
  expect(await shop(lea, '1')).toEqual({ ok: false, code: 'money.not_enough' });
  const { toSign } = await w.ok(lea, call.PAYMENT_WORDS, { at: all.at, body: {} });
  const yes = { at: all.at, body: { ...(await w.sign(lea, toSign)), payNow: true } };
  line.losesAnswer = /takes$/;
  await Promise.all([w.ok(lea, call.PAYMENT_SIGN, yes), w.ok(lea, call.PAYMENT_SIGN, yes)]);
  await w.until('it to arrive', () => w.payment(lea, all.at.id), 'arrived');
  await w.ok(lea, call.PAYMENT_SIGN, yes);
  await w.rounds(3);
  expect(await w.chain.transfers(lea.wallet.address, max.wallet.address)).toEqual([usd(10)]);
  await until('the purse to agree', () => purse(lea), { good: ({ has, promised }) => has === '0' && promised === '0' });
});

// Catches: money that a freeze kept back and that never becomes theirs again, and one that somebody left and whoever has its first signature still takes.
it('what a freeze kept back is theirs to spend again once they leave it, at once or by letting its time pass', async () => {
  const [ida, jon] = [await w.person('ida', { dollars: 10 }), await w.person('jon')];
  const stops = async (id: string) => {
    const { toSign } = await w.ok(ida, call.PAYMENT_STOP_WORDS, { at: { id }, body: {} });
    return { at: { id }, body: await w.sign(ida, toSign) };
  };
  const keptBack = async (amount: string) => {
    const one = await made(ida, { to: 'jon', amount });
    let asked = 0;
    w.freezeAsked = (id) => void (id === ida.id && ++asked === 2 && w.frozen.add(id));
    await w.ok(ida, call.PAYMENT_SIGN, one);
    await until('it to be kept back', () => w.payment(ida, one.at.id), { good: (p) => p.heldBack === true });
    w.freezeAsked = null;
    w.frozen.clear();
    return one;
  };
  const [left, waits] = [await keptBack('3'), await keptBack('2')];
  expect(await free(ida)).toBe('5');
  const leaves = await stops(left.at.id);
  expect(await w.ok(ida, call.PAYMENT_STOP, leaves)).toMatchObject({ state: 'stopping', can: [] });
  // Pressed again, and a late "pay now" from another page: it stays left.
  await w.ok(ida, call.PAYMENT_STOP, leaves);
  expect(await w.no(ida, call.PAYMENT_SIGN, { at: left.at, body: { ...left.body, payNow: true } })).toMatch(/^409 /);
  await until('the first to be free again', () => free(ida), { good: (is) => is === '8' });
  await w.chain.finish();
  const over = await until('it to be over', () => w.payment(ida, left.at.id), { good: (p) => p.final });
  expect([over.state, 'setAside' in over]).toEqual(['stopped', false]);
  // The other one is only left alone.
  expect(await w.payment(ida, waits.at.id)).toMatchObject({ state: 'to_sign', setAside: true });
  await w.wait(3_700n);
  await w.chain.finish();
  await until('the second to be free again', () => free(ida), { good: (is) => is === '10' });
  await until('it to be over', () => w.payment(ida, waits.at.id), { good: (p) => p.state === 'missed' });
  expect([await free(ida), await w.chain.transfers(ida.wallet.address, jon.wallet.address)]).toEqual(['10', []]);
  await w.send(ida, { to: 'jon', amount: '10' });
});

// Catches: a payment that never left and takes up their day for good.
it('one to an address that got stuck holds its place in the day for ten minutes and no longer', async () => {
  const [una, to] = [await w.person('una', { dollars: 50 }), `0x${'a3'.repeat(20)}`];
  await say(una, 'day', { day: '9' });
  await w.chain.automine(false);
  const stuck = await made(una, { to, amount: '8' });
  await w.ok(una, call.PAYMENT_SIGN, stuck);
  await until('it to be on its way', () => w.payment(una, stuck.at.id), { good: (p) => p.state === 'sending' && p.waitsFor === null });
  expect(await shop(una, '8')).toMatchObject({ ok: false, code: 'money.over_day' });
  // What can still leave names where it goes.
  const open = await fetch(`${money.url}/v1/open`, { headers: w.door.says(una.key) });
  expect(await open.json()).toMatchObject({ open: [{ amount: '8', what: { kind: 'person', payee: '0xa3a3…a3a3' } }] });
  await w.wait(601n);
  await w.chain.automine(true);
  await w.chain.finish();
  await w.until('its time to be over', () => w.payment(una, stuck.at.id), 'missed');
  await until('the day to be free again', () => shop(una, '8'), { good: (said) => said.ok, everyMs: 200 });
});
