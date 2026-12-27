/** Orders that the exchange never lists, or names with a size that nobody can explain, beside a trade that is not paid. */
import { afterEach, describe, expect, it } from 'vitest';
import { CONDITION, CONDITION_EXCEPT } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const DAY = 86_400_000;
const HOUR = 60 * MINUTE;

describe('2. an order just before midnight is never listed, and nothing is read before the first reading of the next day', () => {
  const first = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  // Catches: money of a trade that the exchange never lists hides a payment that is missing on the next day; no ordinary test has an
  // order that is never listed.
  it.each([
    ['everything is paid', { lost: 0, next: 0 }],
    ['the trade after midnight is not paid', { lost: 0, next: 100 }],
    ['the order that is never listed is not paid', { lost: 100, next: 0 }],
  ])(
    '%s: the next day is never called matched, it names the account, and the days after it match',
    async (_what, unpaid) => {
      world = await World.open({ TOTAL_READ_EVERY_MS: '600000', CLOSE_AFTER_MS: '3600000' });
      const start = first();
      await at(start + 9 * HOUR);
      const { leader, desk, member } = await world.desk();
      const other = await world.member(desk);
      // It waits in the book, so the lists are read every day.
      await other.trade('resting', { tif: 'Gtc', limitPrice: '40000' });
      await at(start + DAY - 15 * MINUTE);
      await leader.statement(desk.id);
      // Some minutes before the next reading is due: on a busy PC the steps up to midnight take a while.
      await at(start + DAY - 9 * MINUTE);
      await world.set({ hideFills: 1, underpayPercent: unpaid.lost });
      const lost = await member.trade('lost');
      await world.set({ hideFills: 0, underpayPercent: 0 });
      await until(
        'its missing trade to be noted',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${lost.id} AND unlisted_since_ms IS NOT NULL`,
        (rows) => rows.length === 1,
      );
      await at(start + DAY + 2 * MINUTE);
      // With one, that money would be in it, and the next day would rightly match.
      const between = await world.sql`
        SELECT 1 FROM partner_desk.accrual_readings r JOIN partner_desk.order_intents o ON o.id = ${lost.id}
        WHERE r.read_started > o.submitted_ms AND r.read_started < ${start + DAY}`;
      expect(between, 'readings between this order and midnight').toEqual([]);
      await world.set({ underpayPercent: unpaid.next });
      const next = await other.trade('after-midnight');
      await world.set({ underpayPercent: 0 });
      await until(
        'the trade after midnight',
        () => other.order(next.id),
        (o) => o.fills.length === 1,
      );
      for (const minutes of [5, 15]) {
        await at(start + DAY + minutes * MINUTE);
        await leader.statement(desk.id);
      }
      const sizes = { orderId: lost.id, coin: 'BTC', venueSize: '0.02', listedSize: '0', at: expect.any(String) };
      const named = [{ account: member.address, orders: 1, since: expect.any(String), named: [sizes] }];
      for (const n of [1, 2, 3]) {
        if (n > 1) {
          await at(start + n * DAY + 12 * HOUR);
          const o = await other.trade(`day-${n}`);
          await until(
            `the trade of day ${n}`,
            () => other.order(o.id),
            (x) => x.fills.length === 1,
          );
        }
        for (const seconds of [0, 10, 20]) {
          await at(start + (n + 1) * DAY + 2 * HOUR + seconds * 1_000);
          await leader.statement(desk.id);
        }
        const s = await until(`day ${n}`, () => leader.statement(desk.id, day(start + n * DAY)), {
          good: (x) => (n === 1 ? x.venue_read_at !== null && Date.parse(x.venue_read_at) > start + 2 * DAY : x.state === 'closed'),
          everyMs: 400,
        });
        if (n === 1) {
          expect(s).toMatchObject({ state: 'open', result: 'pending', unsureOrders: named });
          expect(s.recipients[0]!.check).toMatchObject({ result: 'pending', othersPaid: false });
          expect(s.recipients[0]!.check.reason).toContain('has never listed all trades of an order');
          // The leader reads that it is not closed, and no number yet. Whose order it is stays in the service.
          expect(await leader.statementAsLeader(desk.id, day(start + n * DAY))).toMatchObject({
            state: 'open',
            result: null,
            earned: null,
          });
          const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(start + n * DAY)}&format=csv`);
          expect([csv.includes(member.address), csv.includes(lost.id)]).toEqual([false, false]);
        } else expect(s).toMatchObject({ result: 'matched', unsureOrders: [], warnings: [] });
      }
    },
    200_000,
  );
});

describe('2b. a reduce-only order whose size nobody can explain, and a trade of the same size that is not paid', () => {
  const start = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
  const at = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
  const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

  // Catches: a day called matched without a word about an order whose size nobody knows; no ordinary test has a reduce-only order of
  // unknown size beside an unpaid trade.
  it.each([
    ['in this desk', 'here'],
    ['in another desk of the same leader', 'same leader'],
    ['in a desk of somebody else that pays the same address', 'somebody else'],
  ])(
    '%s: the day matches with the exception and names the order, the day after matches without it',
    async (_what, where) => {
      world = await World.open({ TOTAL_READ_EVERY_MS: '1000', CLOSE_AFTER_MS: '3600000' });
      const first = start();
      await at(first + 9 * HOUR);
      const { leader, desk, member } = await world.desk();
      const share = [{ address: leader.address, share: 50_000 }];
      const theirs =
        where === 'here' ? desk : await (where === 'same leader' ? leader : await world.person('0')).createDesk('Another desk', share);
      const closer = await world.member(theirs);
      await closer.trade('open');
      await member.trade('resting', { tif: 'Gtc', limitPrice: '40000' });
      await world.sawMoney(leader, desk.id, '0.25');
      await at(first + 12 * HOUR);
      await world.set({ hideFills: 1 });
      const close = await closer.trade('close', { side: 'sell', reduceOnly: true });
      expect(close).toMatchObject({ state: 'filled', fills: [] });
      await world.set({ hideFills: 0, underpayPercent: 100 });
      await member.trade('unpaid');
      await world.set({ underpayPercent: 0 });
      await at(first + 15 * HOUR);
      await until(
        'being unsure',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${close.id} AND size_unsure`,
        (rows) => rows.length === 1,
      );
      const known = where !== 'somebody else';
      const sizes = { coin: 'BTC', venueSize: '0.02', listedSize: '0', at: expect.any(String) };
      const own =
        where === 'here'
          ? [{ account: closer.address, orders: 1, since: expect.any(String), named: [{ orderId: close.id, ...sizes }] }]
          : [];
      const others =
        where === 'here'
          ? []
          : [{ address: leader.address, account: known ? closer.address : null, orderId: known ? close.id : null, ...sizes }];
      await at(first + DAY + 2 * HOUR);
      const closed = await until(
        'the day',
        () => leader.statement(desk.id, day(first)),
        (s) => s.state === 'closed',
      );
      // The sums do agree. What that proves is said with the exception, in the statement and beside the address, on the page and in the file.
      expect(closed).toMatchObject({ result: 'matched', unsureOrders: own, unsureOrdersOfOtherDesks: others });
      expect(closed.meaning).toBe(`The exchange credited exactly what the trades add up to. ${CONDITION_EXCEPT}`);
      expect(closed.recipients[0]!.check).toMatchObject({ result: 'matched', difference: '0', othersPaid: false });
      expect(closed.recipients[0]!.check.reason).toContain(CONDITION_EXCEPT);
      const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(first)}&format=csv`);
      // The leader's file says that there is an exception. Whose order it is stays in the service.
      expect(csv).toContain('One exception: we could not rule out that something was traded');
      expect([csv.includes(closer.address), csv.includes(close.id)]).toEqual([false, false]);

      await at(first + DAY + 12 * HOUR);
      const next = await member.trade('next-day');
      await until(
        'the trade of the next day',
        () => member.order(next.id),
        (o) => o.fills.length === 1,
      );
      await until(
        'a reading of the total after it',
        () => world.sql`SELECT 1 FROM partner_desk.accrual_readings WHERE begun_no > (SELECT max(seen_no) FROM partner_desk.fills)`,
        (rows) => rows.length > 0,
      );
      await at(first + 2 * DAY + 2 * HOUR);
      const after = await until(
        'the day after',
        () => leader.statement(desk.id, day(first + DAY)),
        (s) => s.state === 'closed',
      );
      expect(after).toMatchObject({ result: 'matched', unsureOrders: [], unsureOrdersOfOtherDesks: [] });
      expect(after.meaning).toBe(`The exchange credited exactly what the trades add up to. ${CONDITION}`);
      expect(after.recipients[0]!.check.reason).not.toContain('except');
    },
    200_000,
  );
});

describe('3 and 5. what we know of an approval', () => {
  // Catches: a trade came without our fee, and the next orders go out without it as well; no ordinary test has a trade that arrives
  // without the fee that was agreed.
  it('a trade that arrives without the fee has the approval read again before the next order', async () => {
    world = await World.open();
    const { leader, desk, member } = await world.desk();
    await member.trade('paid');
    await world.set({ withoutFee: true, approve: { user: member.address, builder: world.builder, max: 0 } });
    const free = await member.trade('free');
    expect(free).toMatchObject({ state: 'filled', appFee: '0', feeAsAgreed: false });
    await expect(member.trade('next')).rejects.toMatchObject({ code: 'approval.too_low' });
    const { ordersWithoutAgreedFee } = await leader.statement(desk.id);
    expect(ordersWithoutAgreedFee).toMatchObject([{ orderId: free.id, account: member.address, agreedFee: '0.5', chargedFee: '0' }]);
  });
});
