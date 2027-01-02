import { randomBytes } from 'node:crypto';
import { MemoryEventBus, type PayloadOf } from '@intafaced/events';
import { sure } from '@intafaced/feature-kit';
import type { Terms } from '@intafaced/money-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Raises } from '../src/raises.js';
import { Teller } from '../src/tell.js';
import { Service } from './support/world.js';

let s: Service;
const bus = new MemoryEventBus('svc-money');
const heard: PayloadOf<'moneyNotice'>[] = [];
/** svc-notify hears all there is to say. */
const tells = async () => {
  while ((await new Teller(s.running.app, async () => bus).tell()) > 0);
};
beforeAll(async () => {
  s = await Service.start({ copies: 2, env: { MONEY_DAY_MOST: '1000', MONEY_DAY_RAISED_MOST: '5000', NATS_URL: 'nats://127.0.0.1:1' } });
  await bus.subscribe('moneyNotice', async (payload) => void heard.push(payload), { durable: 'test' });
}, 120_000);
afterAll(() => s.stop());

const payment = (amount: string): Terms => ({
  key: `payment:${randomBytes(8).toString('hex')}`,
  amount,
  to: s.wallet(),
  toUser: null,
  nonce: `0x${randomBytes(32).toString('hex')}`,
  validFrom: null,
  diesAt: new Date((Number(s.network.newest.ms) / 1000 + 3_600) * 1000).toISOString().replace(/\.\d+Z$/, '.000Z'),
  what: { kind: 'person', title: 'Rent', payee: 'sam' },
  refunds: null,
});
const rich = () => {
  const [me, wallet] = [s.someone(), s.wallet()];
  s.give(wallet, '100000');
  const pays = async (amount: string) => (await s.door('people-pay').take({ userId: me, wallet, takes: [payment(amount)] })).ok;
  const ward = async () => (await asks.open()).ward;
  const asks = s.payer(me);
  return { me, wallet, pays, asks, ward };
};
/** As if they had asked so many milliseconds ago, and as much later everything else of it. */
const shifts = async (me: string, ms: number) => {
  const { sql } = s.running.app;
  const [by] = await sql<{ much: string }[]>`
    SELECT (clock_timestamp() - ${`${ms} milliseconds`}::interval - next_asked)::text AS much FROM payers WHERE user_id = ${me} AND next_from IS NOT NULL`;
  if (by === undefined) return;
  await sql`
    UPDATE notices n SET at = n.at + ${by.much}::interval, holds_from = date_trunc('milliseconds', n.holds_from + ${by.much}::interval)
    FROM payers p WHERE p.user_id = ${me} AND n.user_id = ${me} AND n.holds_from = p.next_from`;
  await sql`
    UPDATE payers SET next_asked = next_asked + ${by.much}::interval, next_told = next_told + ${by.much}::interval,
      next_from = date_trunc('milliseconds', next_from + ${by.much}::interval) WHERE user_id = ${me}`;
};
const askedAgo = async (me: string, ms: number) => {
  await tells();
  await shifts(me, ms);
};
const DAY = 86_400_000;

it('a rent of $1,500 goes a day after the raise was asked for, and not a cent above $1,000 before', async () => {
  const { me, pays, asks, ward } = rich();
  expect(await pays('1500')).toBe(false);
  const asked = await asks.day('5000');
  expect(asked).toMatchObject({ day: '1000', start: '1000', most: '5000', next: { day: '5000' } });
  const wait = Date.parse(sure(asked.next).from) - Date.now();
  expect(Math.abs(wait - DAY)).toBeLessThan(20_000);
  expect([await pays('1000.01'), await pays('1000'), await pays('0.01')]).toEqual([false, true, false]);
  await askedAgo(me, DAY);
  expect([await pays('1500'), await pays('2500.01'), await pays('2500'), await pays('0.01')]).toEqual([true, false, true, false]);
  expect(await ward()).toMatchObject({ day: '5000', used: '5000', left: '0', next: null });
  expect((await asks.day('90000')).day).toBe('5000');
});

// Catches: a second too early anywhere, in any part of the app and at any copy of the service.
it('at any time around the 24 hours every part of the app goes by the same limit', async () => {
  const at = [-DAY, -3_600_000, -60_000, -20_000, 0, 1, 1_000, 60_000, 3_600_000, 30 * DAY];
  const random = Array.from({ length: 14 }, () => Math.round((Math.random() - 0.5) * 2 * DAY)).filter((ms) => Math.abs(ms) > 20_000);
  await Promise.all(
    [...at, ...random].map(async (off, i) => {
      const { me, wallet, pays, asks } = rich();
      await asks.day('5000');
      await askedAgo(me, DAY + off);
      const ask = [
        () => pays('1500'),
        async () =>
          (
            await s.leaves().ask({
              userId: me,
              send: {
                from: 'wallet',
                coin: { chainId: 84532, token: '0x000000000000000000000000000000000000d011' },
                wallet,
                nonce: 0,
                to: s.wallet(),
                amount: '1500',
              },
            })
          ).no === null,
        async () => {
          await new Raises(sure(s.others[0]).running.app).look();
          const said = await s
            .spending()
            .take({ userId: me, key: `card:${me}`, asset: 'USDC', amount: '1500', counts: 'day', happened: false });
          return said.ok;
        },
      ][i % 3];
      expect([off, await sure(ask)()]).toEqual([off, off >= 0]);
    }),
  );
});

it('two browsers at once: one raise waits, its day begins once, and asking again or for another never shortens it', async () => {
  for (let round = 0; round < 6; round++) {
    const { me, asks, ward } = rich();
    const both = await Promise.all([asks.day('5000'), asks.day('5000')]);
    expect(both[0].next).toEqual(both[1].next);
    await askedAgo(me, DAY - 60_000);
    const waits = sure((await ward()).next);
    expect((await asks.day('5000')).next).toEqual(waits);
    const [higher, lower] = await Promise.all([asks.day('4000'), asks.day('1000')]);
    // Whichever came last. If it is the raise, its whole day is still ahead.
    const { next } = await ward();
    expect([higher.day, lower.day]).toEqual(['1000', '1000']);
    if (next !== null) expect(Date.parse(next.from) - Date.now()).toBeGreaterThan(DAY - 20_000);
    expect((await asks.day('1000')).next).toBeNull();
    const again = await asks.day('5000');
    expect(Date.parse(sure(again.next).from) - Date.now()).toBeGreaterThan(DAY - 20_000);
  }
  const [told] = await s.running.app.sql<
    { most: number }[]
  >`SELECT max(n)::int AS most FROM (SELECT count(*) AS n FROM notices WHERE kind = 'higher_limit' GROUP BY user_id, holds_from) its`;
  expect(told?.most).toBe(1);
});

it('a raise whose day is over is lowered at once, and raised again it waits a whole day', async () => {
  const { me, pays, asks, ward } = rich();
  await asks.day('5000');
  await askedAgo(me, DAY);
  expect(await pays('1200')).toBe(true);
  expect(await asks.day('1000')).toMatchObject({ day: '1000', left: '0', next: null });
  expect(await pays('1')).toBe(false);
  await asks.day('5000');
  expect([await pays('1'), (await ward()).day]).toEqual([false, '1000']);
});

it('a freeze ends a raise that waits, also one that was over before anybody looked, and a frozen account asks for nothing more', async () => {
  const { me, pays, asks, ward } = rich();
  await asks.day('5000');
  s.freeze(me, true);
  expect((await ward()).next).toBeNull();
  await expect(asks.day('5000')).rejects.toThrow('money.frozen');
  // Less is never refused.
  expect((await asks.day('700')).day).toBe('700');
  s.freeze(me, false);
  // A minute of it, that nobody of us saw.
  const other = rich();
  await other.asks.day('5000');
  s.freeze(other.me, true);
  s.freeze(other.me, false);
  const { sql } = s.running.app;
  // Its day is over, and the freeze lay within it.
  await sql`UPDATE payers SET next_from = clock_timestamp(), next_asked = NULL WHERE user_id = ${other.me}`;
  expect(await other.pays('1500')).toBe(false);
  expect(await other.ward()).toMatchObject({ day: '1000', next: null });
  expect(await pays('700.01')).toBe(false);
});

it('while nobody can say whether an account is frozen, the lower limit goes on and the raise isn’t lost', async () => {
  const { me, pays, asks, ward } = rich();
  await asks.day('3000');
  await askedAgo(me, DAY + 5_000);
  s.identity(false);
  try {
    await expect(rich().asks.day('3000')).rejects.toThrow('money.unseen');
    expect(await ward()).toMatchObject({ day: '1000', next: { day: '3000' } });
    expect((await s.spending().read({ userId: me, asset: 'USDC' })).day.left).toBe('1000');
  } finally {
    s.identity(true);
  }
  expect(await pays('3000')).toBe(true);
});

// Catches: a page that got no answer, asks again, and so begins the day anew or tells the owner twice.
it('an answer that got lost and the service ending in the middle change nothing of the day', async () => {
  const { asks, ward } = rich();
  await asks.day('5000').catch(() => undefined);
  const first = sure((await ward()).next);
  await s.again();
  expect((await asks.day('5000')).next).toEqual(first);
});

it('says how far somebody can raise it, and from when one counts', async () => {
  const { me, asks } = rich();
  const read = async () => (await s.spending().read({ userId: me, asset: 'USDC' })).day;
  expect((await read()).raise).toEqual({ to: '5000', next: null });
  const { next } = await asks.day('2000');
  expect((await read()).raise).toEqual({ to: '5000', next });
});

// Catches: whoever has the phone takes the laptop and the mail address away first, and nobody hears of the raise.
it('waits two days where a device or an address of theirs went just before, and as long where nobody can say', async () => {
  const waits = async (asks: ReturnType<typeof rich>['asks']) => Date.parse(sure((await asks.day('5000')).next).from) - Date.now();
  const two = (ms: number) => expect(Math.abs(ms - 2 * DAY)).toBeLessThan(20_000);
  const [one, old, unknown] = [rich(), rich(), rich()];
  s.ways.went(one.me, Date.now() - DAY + 60_000);
  s.ways.went(old.me, Date.now() - DAY - 60_000);
  two(await waits(one.asks));
  expect(Math.abs((await waits(old.asks)) - DAY)).toBeLessThan(20_000);
  s.ways.answers(false);
  two(await waits(unknown.asks));
  s.ways.answers(true);
  await askedAgo(one.me, 2 * DAY - 30_000);
  expect(await one.pays('1500')).toBe(false);
  await askedAgo(one.me, 2 * DAY);
  expect(await one.pays('1500')).toBe(true);
});
// Catches: the same a second after asking, while the notice is still on its way to that device.
it('waits its second day also where one went right after it was asked for, and not for one that went later', async () => {
  const [soon, later, unknown] = [rich(), rich(), rich()];
  await Promise.all([soon, later, unknown].map(({ asks }) => asks.day('5000')));
  const at = Date.now();
  await Promise.all([soon, later, unknown].map(({ me }) => askedAgo(me, DAY)));
  s.ways.went(soon.me, at - DAY + 2_000);
  s.ways.went(later.me, at - DAY + 2 * 3_600_000);
  expect([await soon.pays('1500'), await later.pays('1500')]).toEqual([false, true]);
  const { from } = sure((await soon.ward()).next);
  expect(Math.abs(Date.parse(from) - Date.now() - DAY)).toBeLessThan(20_000);
  const told = await s.running.app.sql<{ holds_from: Date }[]>`
    SELECT holds_from FROM notices WHERE user_id = ${soon.me} AND kind = 'higher_limit' ORDER BY at`;
  expect([told.length, told.at(-1)?.holds_from.toISOString()]).toEqual([2, from]);
  s.ways.answers(false);
  expect(await unknown.pays('1500')).toBe(false);
  expect(await unknown.ward()).toMatchObject({ day: '1000', next: { day: '5000' } });
  s.ways.answers(true);
  expect(await unknown.pays('1500')).toBe(true);
  // The second day runs from when it was set, which is a moment after the first one was over.
  await askedAgo(soon.me, 2 * DAY + 5_000);
  expect(await soon.pays('1500')).toBe(true);
});
// Catches: a freeze within the second day that ends nothing, because the day it was asked on was reckoned from the end.
it('a freeze at any time since it was asked for ends the longer wait too', async () => {
  const { me, asks, ward } = rich();
  s.ways.went(me, Date.now());
  await asks.day('5000');
  s.freeze(me, true);
  s.freeze(me, false);
  expect((await ward()).next).toBeNull();
});

// Catches: a raise that counts before its owner was told of it.
it('counts only once its owner was told, and told late it waits its whole day from then on', async () => {
  const { me, pays, asks, ward } = rich();
  await asks.day('5000');
  await shifts(me, 3 * DAY);
  await new Raises(s.running.app).look();
  expect([await pays('1500'), (await ward()).day]).toEqual([false, '1000']);
  await Promise.all([tells(), tells()]);
  const { from } = sure((await ward()).next);
  expect(Math.abs(Date.parse(from) - Date.now() - DAY)).toBeLessThan(20_000);
  const mine = heard.filter(({ userId }) => userId === me);
  expect(new Set(mine.map(({ noticeKey, holdsFrom }) => `${noticeKey} ${holdsFrom}`))).toEqual(new Set([`limit:${me}:${from} ${from}`]));
  expect(await pays('1500')).toBe(false);
  // Its day is over as it was told, three days after it was asked for.
  await s.running.app
    .sql`UPDATE payers SET next_from = clock_timestamp(), next_told = clock_timestamp() - interval '1 day' WHERE user_id = ${me}`;
  expect(await pays('1500')).toBe(true);
});
// Catches: a later day that its owner isn't told of.
it('tells of the second day too, however long the events were away, and it counts a day after that', async () => {
  const { me, pays, asks, ward } = rich();
  await asks.day('5000');
  const at = Date.now();
  await askedAgo(me, DAY);
  s.ways.went(me, at - DAY + 2_000);
  expect(await pays('1500')).toBe(false);
  const told = () => heard.filter(({ userId }) => userId === me).length;
  expect(told()).toBe(1);
  await shifts(me, 4 * DAY);
  expect(await pays('1500')).toBe(false);
  await tells();
  expect(told()).toBe(2);
  const { from } = sure((await ward()).next);
  expect(Math.abs(Date.parse(from) - Date.now() - DAY)).toBeLessThan(20_000);
  await s.running.app.sql`UPDATE payers SET next_from = clock_timestamp() WHERE user_id = ${me}`;
  expect(await pays('1500')).toBe(true);
});
// Catches: another raise that counts because its owner was told of the one before.
it('is told anew when another one takes its place, and asking for the same again changes nothing of it', async () => {
  const { me, pays, asks } = rich();
  await asks.day('3000');
  await tells();
  await asks.day('3000');
  await asks.day('5000');
  await shifts(me, DAY);
  expect(await pays('1500')).toBe(false);
  await asks.day('1000');
  await asks.day('3000');
  await tells();
  await asks.day('3000');
  await shifts(me, DAY);
  expect(await pays('1500')).toBe(true);
});

// Catches: a raise that counts seconds after its owner hears of it, because what tells them was away all day; and one that nobody was ever told of.
it('its day runs from when its owner could hear of it, on the second day too', async () => {
  const [late, never, soon] = [rich(), rich(), rich()];
  await Promise.all([late, never, soon].map(({ asks }) => asks.day('5000')));
  await Promise.all([late, never, soon].map(({ me }) => askedAgo(me, DAY)));
  const since = Date.now() - 19 * 3_600_000;
  s.ways.hears(late.me, since);
  s.ways.hears(never.me, null);
  s.ways.hears(soon.me, Date.now() - DAY + 30_000);
  expect([await late.pays('1500'), await never.pays('1500'), await soon.pays('1500')]).toEqual([false, false, true]);
  const from = async (one: typeof late) => Date.parse(sure((await one.ward()).next).from);
  expect(await from(late)).toBe(since + DAY);
  expect(Math.abs((await from(never)) - Date.now() - DAY)).toBeLessThan(20_000);
  // Both are told the later time, and neither counts before that.
  await tells();
  for (const one of [late, never])
    expect(heard.filter(({ userId }) => userId === one.me).at(-1)?.holdsFrom).toBe(new Date(await from(one)).toISOString());
  await shifts(never.me, 2 * DAY + 30_000);
  expect(await never.pays('1500')).toBe(false);
  await tells();
  s.ways.hears(never.me, Date.now());
  s.ways.hears(late.me, Date.now());
  for (const { me } of [late, never]) await s.running.app.sql`UPDATE payers SET next_from = clock_timestamp() WHERE user_id = ${me}`;
  expect([await late.pays('1500'), await never.pays('1500')]).toEqual([true, true]);
});
