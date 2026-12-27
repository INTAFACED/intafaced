/**
 * What the fifth fresh agent found on 24 December 2026, each as the situation that showed it. The numbers are those of its report. The
 * rule that it broke is held against every answer in every test: see `mustNotContradictItself`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const REAL = { VENUE_LAG_MS: '300000', TOTAL_READ_EVERY_MS: '600000', CLOSE_AFTER_MS: '3600000' };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const clockAt = async (moment: number): Promise<void> => {
  await world.set({ clockOffsetMs: moment - Date.now() });
  await pause(1_100);
};
const closing = (leader: Person, deskId: string, start: number): Promise<FullStatement> =>
  until(
    'the day to close',
    () => leader.statement(deskId, day(start)),
    (s) => s.state === 'closed',
  );
/** An order that is not paid, and whose trade carries a time this much too early. */
async function unpaid(member: Person, key: string, earlyMs: number): Promise<string> {
  await world.set({ underpayPercent: 100, fillsStampedEarlyMs: earlyMs });
  const order = await member.trade(key);
  await world.set({ underpayPercent: 0, fillsStampedEarlyMs: 0 });
  await until(
    'its trade',
    () => member.order(order.id),
    (o) => o.fills.length === 1,
  );
  return order.id;
}

describe('1. a trade right after midnight that is not paid and stamped into the day before', () => {
  it('the day it belongs to names it, with the money that is missing', async () => {
    world = await World.open(REAL);
    const start = midnight() + DAY;
    await clockAt(start - 10 * MINUTE);
    const { leader, desk, member } = await world.desk();
    await clockAt(start + 5_000);
    await member.trade('paid');
    await leader.statement(desk.id);
    await clockAt(start + 15_000);
    const early = await unpaid(member, 'early', 30_000);
    for (const later of [20_000, 17 * MINUTE]) {
      await clockAt(start + later);
      await leader.statement(desk.id);
    }
    await clockAt(start + 12 * HOUR);
    await member.trade('noon');
    await clockAt(start + DAY + 2 * HOUR);
    const closed = await closing(leader, desk.id, start);
    expect(closed.result).toBe('mismatch');
    const { check } = closed.recipients[0]!;
    expect(check.difference).toBe('-0.25');
    expect(check.differences).toMatchObject([{ kind: 'less', amount: '0.25' }]);
    expect(check.differences[0]!.trades.map((t) => t.orderId)).toContain(early);
  });

  it('on the first day of a desk there is no day before: the open page and the closed day both say it', async () => {
    world = await World.open(REAL);
    const start = midnight() + DAY;
    await clockAt(start + 10_000);
    const { leader, desk, member } = await world.desk();
    await clockAt(start + 15_000);
    await member.trade('paid');
    await leader.statement(desk.id);
    await clockAt(start + 25_000);
    await unpaid(member, 'early', 35_000);
    await leader.statement(desk.id);
    await clockAt(start + 17 * MINUTE);
    const open = await until(
      'the difference',
      () => leader.statement(desk.id),
      (s) => s.result === 'mismatch',
    );
    expect(open).toMatchObject({ totals: { orders: 2, earned: '0.5' } });
    expect(open.recipients[0]!.check).toMatchObject({ difference: '-0.25', differences: [{ kind: 'less', amount: '0.25' }] });
    // It says what to do, and until when a late trade can still explain it.
    expect(open.recipients[0]!.check.next).toMatch(/^Wait until \d\d:\d\d UTC: a trade that Hyperliquid lists late can still explain it\./);
    await clockAt(start + DAY + 2 * HOUR);
    const closed = await closing(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'mismatch', recipients: [{ check: { difference: '-0.25' } }] });
    expect(closed.recipients[0]!.check.next).toBe('Look at the trades named here, then download the statement and send it to us.');
  });
});

describe('2. a period that is over, before it is closed', () => {
  it.each(['money from elsewhere', 'a trade that is not paid'])(
    '%s after its end is none of its business, from the first minute on',
    async (what) => {
      world = await World.open(REAL);
      const start = midnight() + DAY;
      await clockAt(start + HOUR);
      const { leader, desk, member } = await world.desk();
      await member.trade('paid');
      await clockAt(start + DAY + MINUTE);
      await leader.statement(desk.id);
      await clockAt(start + DAY + 5 * MINUTE);
      if (what === 'money from elsewhere') await world.addRewards(leader.address, '2');
      else await unpaid(member, 'next-day', 0);
      for (const later of [6, 18, 30]) {
        await clockAt(start + DAY + later * MINUTE);
        await leader.statement(desk.id);
        expect((await leader.statement(desk.id, day(start))).result).toBe('adds_up');
      }
      const s = await leader.statement(desk.id, day(start));
      expect(s.state).toBe('open');
      expect(s.recipients[0]!.check).toMatchObject({ difference: '0', earned: '0.25', creditedByVenue: '0.25' });
      expect(s.result).toBe('adds_up');
      expect((await leader.statement(desk.id)).result).toBe('mismatch');
    },
  );
});

describe('3. right after a start, the venue’s clock comes from a server that is behind', () => {
  it('a reading that already holds a trade is not taken for one from before it, and the page of a new desk works', async () => {
    world = await World.open(REAL);
    const { leader, desk, member } = await world.desk();
    await world.set({ blind: ['userFillsByTime', 'userFills'] });
    const order = await member.trade('paid');
    const { at } = (await world.venueState()).books[0]!;
    // A minute behind, also behind the moment in which the desk was made.
    await world.set({ old: { types: ['exchangeStatus'], standsAt: Date.now() - MINUTE } });
    await world.restart();
    const s = await leader.statement(desk.id);
    expect(['pending', 'mismatch']).toContain(s.result);
    const [read] = await world.sql<{ read_at: string; ended_no: string; total: string }[]>`
      SELECT read_at, ended_no, trim_scale(builder_rewards)::text AS total FROM partner_desk.accrual_readings ORDER BY begun_no DESC LIMIT 1`;
    expect(read!.total).toBe('0.25');
    // The latest that it can be from is not before the trade it holds, and its number is after the order's.
    expect(Number(read!.read_at)).toBeGreaterThanOrEqual(at);
    const [row] = await world.sql<{ no: string }[]>`SELECT prepared_no AS no FROM partner_desk.order_intents WHERE id = ${order.id}`;
    expect(Number(read!.ended_no)).toBeGreaterThan(Number(row!.no));
    await world.set({ old: null, blind: [] });
    await until(
      'the trade',
      () => member.order(order.id),
      (o) => o.fills.length === 1,
    );
    expect(
      await until(
        'the sum',
        () => leader.statement(desk.id),
        (x) => x.result === 'adds_up',
      ),
    ).toMatchObject({ totals: { orders: 1, earned: '0.25' } });
  });
});

it('5. while the statement is not certain yet, no address says that it matches', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await member.trade('paid');
  await world.set({ blind: ['userFillsByTime', 'userFills'], underpayPercent: 100 });
  // The venue says that it traded, and shows neither the trade nor the money.
  await member.trade('hidden');
  await world.set({ underpayPercent: 0 });
  await clockAt(start + DAY + 2 * HOUR);
  const seen: FullStatement[] = [];
  for (const end = Date.now() + 5_000; Date.now() < end; await pause(200)) seen.push(await leader.statement(desk.id, day(start)));
  expect(new Set(seen.map((s) => `${s.state} ${s.result}`))).toEqual(new Set(['open pending']));
  // Which of these it says depends on whether the total was read again after the hidden order, and on whether that is more than a day ago:
  // it is when this runs between midnight and two o'clock UTC.
  const reason = expect.stringMatching(
    /trades of this time can still be missing|an order that pays this address is not accounted for yet|has never listed all trades of an order/,
  );
  expect(seen.at(-1)!.recipients[0]!.check).toMatchObject({ result: 'pending', reason });
  await world.set({ blind: [] });
  expect(await closing(leader, desk.id, start)).toMatchObject({ result: 'mismatch', totals: { orders: 2 } });
});
