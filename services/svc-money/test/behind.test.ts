import { randomBytes } from 'node:crypto';
import type { Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Service } from './support/world.js';

/** A promise is over by our clock while the newest block that anybody knows is older than its end: it can still stand in a block between the two. */
let s: Service;
beforeAll(async () => {
  s = await Service.start({ behind: 900, env: { MONEY_DAY_MOST: '1000' } });
});
afterAll(() => s?.stop());

let made = 0;
/** `seconds`: so long after the newest block the token still takes it. */
const payment = (amount: string, seconds = 3_600): Terms => ({
  key: `payment:${++made}`,
  amount,
  to: `0x${'5e'.repeat(20)}`,
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: new Date((Math.floor(Number(s.network.newest.ms) / 1000) + seconds) * 1000).toISOString(),
  what: { kind: 'person', title: 'Dinner', payee: 'sam' },
  refunds: null,
});
const no = { ok: false, code: 'money.over_day' };
/** $850 that count, and a promise of $150 that is over in ten seconds of the network, which is long ago by our clock. */
const full = async () => {
  const [me, wallet] = [s.someone(), s.wallet()];
  s.give(wallet, '100000');
  const take = (terms: Terms) => s.door('people-pay').take({ userId: me, wallet, takes: [terms] });
  const used = async () => (await s.payer(me).open()).ward.used;
  const held = { userId: me, key: `card:${++made}`, asset: 'USDC' as const, amount: '850' };
  expect((await s.spending().take({ ...held, counts: 'day', happened: false })).ok).toBe(true);
  const first = payment('150', 10);
  expect((await take(first)).ok).toBe(true);
  const ends = Date.parse(first.diesAt);
  expect(ends).toBeLessThan(Date.now());
  expect(ends).toBeGreaterThan(s.network.newest.ms);
  return { wallet, take, used, first, ends };
};

// Holds: our clock and the newest block free nothing. Only a final block does.
it('a promise counts until a final block after its end shows that nothing came', async () => {
  const { take, used, ends } = await full();
  const refused = async () => {
    expect(await used()).toBe('1000');
    // Two in the same moment, and the smallest amount there is.
    expect(await Promise.all(['150', '150', '0.000001'].map((amount) => take(payment(amount))))).toEqual([no, no, no]);
  };
  await refused();
  await s.look();
  await refused();
  await s.again();
  await refused();
  // The newest block is past its end, and can still be taken back.
  await s.network.pass(14);
  expect(s.network.newest.ms).toBeGreaterThan(ends);
  expect(s.network.final.ms).toBeLessThan(ends);
  await s.look();
  await refused();
  await s.pass(200);
  await s.look();
  expect(await used()).toBe('850');
  const both = await Promise.all(['150', '150'].map((amount) => take(payment(amount))));
  expect(both.filter(({ ok }) => ok)).toHaveLength(1);
  expect(await used()).toBe('1000');
});

it('one that still arrives in a block before its end fills the day it was counted for', async () => {
  const { wallet, take, used, first, ends } = await full();
  expect(await take(payment('150'))).toEqual(no);
  await s.pay(wallet, first);
  expect(s.network.newest.ms).toBeLessThan(ends);
  await s.pass(200);
  await s.look();
  expect(s.usdc.units(wallet as `0x${string}`)).toBe(99_850_000_000n);
  expect(await used()).toBe('1000');
  expect(await take(payment('0.000001'))).toEqual(no);
});
