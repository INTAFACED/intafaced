import { randomBytes } from 'node:crypto';
import { sure } from '@intafaced/feature-kit';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import type { Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Teller } from '../src/tell.js';
import { Service } from './support/world.js';

let s: Service;
beforeAll(async () => {
  s = await Service.start({ env: { MONEY_DAY_MOST: '1000' } });
}, 120_000);
afterAll(() => s.stop());

const payment = (amount: string, more: Partial<Terms> = {}): Terms => ({
  key: `payment:${randomBytes(8).toString('hex')}`,
  amount,
  to: s.wallet(),
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: new Date((Number(s.network.newest.ms) / 1000 + 3_600) * 1000).toISOString().replace(/\.\d+Z$/, '.000Z'),
  what: { kind: 'person', title: 'Dinner', payee: 'sam' },
  refunds: null,
  ...more,
});
/** What svc-notify would hear, by whom it is for. `down`: so many times the events can't be reached first. */
async function heard(down = 0) {
  const bus = new MemoryEventBus('svc-money');
  const got: PayloadOf<'moneyNotice'>[] = [];
  await bus.subscribe('moneyNotice', async (payload) => void got.push(payload), { durable: 'test' });
  let left = down;
  const teller = new Teller(s.running.app, () => (left-- > 0 ? Promise.reject(new Error('no events')) : Promise.resolve(bus)));
  return { got, tell: () => teller.tell(), of: (user: string) => got.filter(({ userId }) => userId === user) };
}

// Catches: somebody told of money that is taken back a minute later, told twice, or never because the events were away at that moment.
it('whoever is paid hears it once, when nobody can take it back, and whoever paid hears of what came back', async () => {
  const [me, them, mine, theirs] = [s.someone(), s.someone(), s.wallet(), s.wallet()];
  s.give(mine, '100');
  const door = s.door('get-paid');
  const paid = payment('24.5', { to: theirs, toUser: them });
  expect((await door.take({ userId: me, wallet: mine, takes: [paid] })).ok).toBe(true);
  await s.pay(mine, paid);
  await s.look();
  const before = await heard();
  await before.tell();
  expect(before.of(them)).toEqual([]);
  await s.pass(200);
  await s.look();
  const after = await heard(1);
  await expect(after.tell()).rejects.toThrow('no events');
  while ((await after.tell()) > 0);
  expect(after.of(them)).toMatchObject([{ kind: 'got', amount: '24.5', holdsFrom: null }]);
  expect(after.of(me)).toEqual([]);
  // Neither who paid nor what for leaves this service with it.
  expect(JSON.stringify(after.got)).not.toMatch(/Dinner|sam/);
  const back = payment('4.5', { to: mine, toUser: me, refunds: paid.key, what: { kind: 'refund', title: '', payee: null } });
  expect((await door.take({ userId: them, wallet: theirs, takes: [back] })).ok).toBe(true);
  await s.pay(theirs, back);
  await s.pass(200);
  await s.look();
  await after.tell();
  await after.tell();
  expect(after.of(me)).toMatchObject([{ kind: 'came_back', amount: '4.5' }]);
  expect(after.of(them)).toHaveLength(1);
});

// Catches: a thief with the phone who raises the limit or lets payments go again, and an owner who hears nothing of it for a day.
it('the owner hears it when a limit is raised or payments go again, and nothing of what makes it safer', async () => {
  const me = s.someone();
  const asks = s.payer(me);
  const now = await heard();
  const kinds = async () => {
    while ((await now.tell()) > 0);
    return now.of(me).map(({ kind, amount }) => [kind, amount]);
  };
  await asks.on();
  await asks.day('250');
  await asks.off();
  await asks.off();
  expect(await kinds()).toEqual([]);
  await asks.on();
  await asks.on();
  expect(await kinds()).toEqual([['payments_on', null]]);
  const { next } = await asks.day('500');
  await asks.day('500');
  expect(await kinds()).toEqual([
    ['payments_on', null],
    ['higher_limit', '500'],
  ]);
  expect(now.of(me)[1]?.holdsFrom).toBe(sure(next).from);
  // None of their own any more: then it is the app's.
  await asks.day(null);
  expect((await kinds())[2]).toEqual(['higher_limit', '1000']);
});

// Catches: a question at a till that its card's owner hears twice, or that any other part of the app could put on somebody's phone.
it('the owner of a shared card hears once that a payment waits for their yes', async () => {
  const me = s.someone();
  const now = await heard();
  const question = { userId: me, key: 'spend:one:0', amount: '50' };
  await s.door('people-pay').cardAsks(question);
  await s.door('people-pay').cardAsks(question);
  await expect(s.door('get-paid').cardAsks({ ...question, key: 'spend:two:0' })).rejects.toThrow();
  while ((await now.tell()) > 0);
  expect(now.of(me)).toMatchObject([{ kind: 'card_asks', amount: '50', holdsFrom: null }]);
});
