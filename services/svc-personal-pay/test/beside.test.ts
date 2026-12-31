import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import * as call from '@intafaced/personal-pay-contract';
import { freePort } from '@intafaced/feature-test-kit';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Money } from './support/money.js';
import { until, usd, World, type Human } from './support/world.js';

/** People-pay and another part of the app that pays from the same wallets, with svc-money between them, whose answers get lost and which goes away. */
let w: World;
let money: Money;
let line: Server;
/** Of these calls the next answer gets lost, after the work was done. */
let loses: RegExp | null = null;
beforeAll(async () => {
  w = await World.create();
  money = await w.withMoney();
  line = createServer((req, res) => {
    const on = request(`${money.url}${req.url}`, { method: req.method, headers: req.headers }, (answer) => {
      if (loses?.test(req.url ?? '')) {
        loses = null;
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
  w.env.PERSONAL_PAY_MONEY_URL = `http://127.0.0.1:${port}`;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.closeAllConnections();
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

// Catches: a payment that can never be signed again, or that goes twice, because the yes to it got lost on the way.
it('a yes that got lost costs nothing: the same press again sends it, once', async () => {
  const [dan, eve] = [await w.person('dan', { dollars: 10 }), await w.person('eve')];
  const all = await made(dan, { to: 'eve', amount: '10' });
  loses = /takes/;
  expect(await w.no(dan, call.PAYMENT_SIGN, all)).toBe('503 personal_pay.network_unseen');
  expect(loses).toBeNull();
  expect((await purse(dan)).promised).toBe('10');
  // Its own promise doesn't stand in its way: not when its words are asked for again, and not when it is signed.
  await until('it to be told again', () => w.ask(dan, call.PAYMENT_WORDS, { at: all.at }).then(({ status }) => status), {
    good: (status) => status === 200,
  });
  await Promise.all([w.ok(dan, call.PAYMENT_SIGN, all), w.ok(dan, call.PAYMENT_SIGN, all)]);
  await w.until('it to arrive', () => w.payment(dan, all.at.id), 'arrived');
  await w.rounds(3);
  expect([await w.balance(dan), await w.balance(eve)]).toEqual([0n, usd(10)]);
});

// Catches: money that stays promised to a payment which was dropped, and the promise of the new one under the same id let go in place of the old.
it('what was dropped before anybody signed it is free again, also when the same id is used for something else at once', async () => {
  const fay = await w.person('fay', { dollars: 10 });
  await w.person('gus');
  const old = await made(fay, { to: 'gus', amount: '7' });
  loses = /takes/;
  await w.no(fay, call.PAYMENT_SIGN, old);
  expect((await purse(fay)).promised).toBe('7');
  await w.ok(fay, call.REVIEW_LEAVE, { at: old.at });
  // The very same id, for more, and signed before anybody was told that the old one is gone.
  const { id } = old.at;
  await until(
    'it to answer again',
    () => w.ask(fay, call.SENDS_CREATE, { body: { id, to: 'gus', amount: '9', note: '' } }).then(({ status }) => status),
    {
      good: (status) => status === 200,
    },
  );
  const { toSign } = await w.ok(fay, call.PAYMENT_WORDS, { at: { id } });
  await w.ok(fay, call.PAYMENT_SIGN, { at: { id }, body: await w.sign(fay, toSign) });
  await w.rounds(3);
  await w.until('it to arrive', () => w.payment(fay, id), 'arrived');
  expect(await w.balance(fay)).toBe(usd(1));
  // And one that nobody makes anew.
  const gone = await made(fay, { to: 'gus', amount: '1' });
  loses = /takes/;
  await w.no(fay, call.PAYMENT_SIGN, gone);
  await w.ok(fay, call.REVIEW_LEAVE, { at: gone.at });
  await until('it to be let go', async () => (await purse(fay)).free, { good: (left) => left === '1' });
});

// Catches: a payment that stands still, or is signed and never sent, while svc-money is away.
it('while svc-money is away nothing new is signed, what is on its way arrives, and nothing has to be started again', async () => {
  const [hal, ida] = [await w.person('hal', { dollars: 10 }), await w.person('ida')];
  await w.chain.automine(false);
  const going = await w.send(hal, { to: 'ida', amount: '3' });
  const next = await made(hal, { to: 'ida', amount: '4' });
  await money.kill();
  expect(await w.no(hal, call.PAYMENT_SIGN, next)).toBe('503 personal_pay.network_unseen');
  expect(await free(hal)).toBeNull();
  expect((await w.payment(hal, next.at.id)).state).toBe('to_sign');
  await w.chain.automine(true);
  await w.chain.mine(1);
  await w.until('it to arrive', () => w.payment(hal, going), 'arrived');
  expect(await w.balance(ida)).toBe(usd(3));
  await money.start();
  await until('it to take a signature', () => w.ask(hal, call.PAYMENT_SIGN, next).then(({ status }) => status), {
    good: (status) => status === 200,
  });
  await w.until('it to arrive', () => w.payment(hal, next.at.id), 'arrived');
  expect([await w.balance(hal), await w.balance(ida), await free(hal)]).toEqual([usd(3), usd(7), '3']);
});

// Catches: a limit or an "off" that holds in one part of the app and not for a friend, and a no that nobody can read.
it('what somebody said about their wallet holds for a friend as well, and the no says which it was', async () => {
  const [joe, kim] = [await w.person('joe', { dollars: 100 }), await w.person('kim')];
  const say = async (what: 'off' | 'on' | 'day', body: object = {}) => {
    const headers = { ...w.door.says(joe.key), 'content-type': 'application/json' };
    const answer = await fetch(`${money.url}/v1/${what}`, { method: 'POST', headers, body: JSON.stringify(body) });
    expect(answer.status).toBe(200);
  };
  await say('day', { day: '30' });
  expect(await shop(joe, '20')).toMatchObject({ ok: true });
  expect(await w.no(joe, call.PAYMENT_SIGN, await made(joe, { to: 'kim', amount: '10.000001' }))).toBe('409 personal_pay.over_day');
  const fits = await made(joe, { to: 'kim', amount: '10' });
  await say('off');
  expect(await w.no(joe, call.PAYMENT_SIGN, fits)).toBe('409 personal_pay.wallet_off');
  expect(await w.balance(kim)).toBe(0n);
  await say('on');
  await w.ok(joe, call.PAYMENT_SIGN, fits);
  await w.until('it to arrive', () => w.payment(joe, fits.at.id), 'arrived');
  expect(await w.balance(kim)).toBe(usd(10));
});
