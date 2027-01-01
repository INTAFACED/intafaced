import { randomBytes } from 'node:crypto';
import { toInstant, type Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Service } from './support/world.js';

/** A payment that takes a part out of its person's savings in the same transaction: the wallet keeps free only the rest, and the day counts all of it. */
let s: Service;
beforeAll(async () => {
  s = await Service.start({ env: { MONEY_DAY_MOST: '100' } });
});
afterAll(() => s?.stop());

let made = 0;
const payment = (amount: string, beside?: string): Terms => ({
  key: `spend:${++made}`,
  amount,
  to: `0x${'5e'.repeat(20)}`,
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: toInstant(BigInt(s.network.seconds) + 3_600n),
  what: { kind: 'purchase', title: 'Dinner', payee: 'Warung' },
  refunds: null,
  ...(beside !== undefined && { beside }),
});

it('keeps free only what the wallet itself pays, to the last unit, and counts all of it for the day', async () => {
  const [userId, wallet] = [s.someone(), s.wallet()];
  s.give(wallet, '40');
  const door = s.door('people-pay');
  const take = (terms: Terms) => door.take({ userId, wallet, takes: [terms] });
  expect(await take(payment('65', '24.999999'))).toEqual({ ok: false, code: 'money.not_enough' });
  const dinner = payment('65', '25');
  expect((await take(dinner)).ok).toBe(true);
  expect(await door.purse({ userId, wallet })).toMatchObject({ has: '40', promised: '40', free: '0' });
  expect(await take(payment('0.000001'))).toEqual({ ok: false, code: 'money.not_enough' });
  // Asked again it is the same one, also after a restart, and with another part out of savings it isn't.
  await s.again();
  expect((await take(dinner)).ok).toBe(true);
  expect(await take({ ...dinner, beside: '30' })).toEqual({ ok: false, code: 'money.key_used' });
  const { beside: _, ...without } = dinner;
  expect(await take(without)).toEqual({ ok: false, code: 'money.key_used' });
  // All of it comes out of savings, and the day still has room for only 35 more.
  expect(await take(payment('35.000001', '35.000001'))).toEqual({ ok: false, code: 'money.over_day' });
  expect((await take(payment('35', '35'))).ok).toBe(true);
  expect(await door.purse({ userId, wallet })).toMatchObject({ promised: '40', free: '0' });

  // What comes out of savings arrives in the wallet, and the payment takes all of it.
  s.give(wallet, '25');
  await s.pay(wallet, dinner);
  await s.pass(200);
  await s.look();
  expect(await door.purse({ userId, wallet })).toMatchObject({ has: '0', promised: '0', free: '0' });
  expect(await door.read({ userId, wallet, key: dinner.key })).toMatchObject({ state: 'final', amount: '65', beside: '25' });
});
