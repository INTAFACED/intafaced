/**
 * A day is over. What "matched" says then, what it does not say, and that an ordinary day ends that way. "Matched" compares two sums:
 * money from elsewhere can cover a trade that was not paid. When a reading falls between the two, both are reported.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const HOUR = 3_600_000;
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
/**
 * Sets the venue's clock to a moment of the day that follows today, so that it only ever goes forward. The service asks for the time
 * once a second, and between two answers it counts on by itself. So it needs a second to see the jump.
 */
const clockAt = async (moment: number): Promise<number> => {
  const clockOffsetMs = moment - Date.now();
  await world.set({ clockOffsetMs });
  return clockOffsetMs;
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** The day after it is over, and after everything about it had time to come in. */
const theDay = async (leader: Person, deskId: string, start: number): Promise<FullStatement> => {
  await clockAt(start + DAY + 90_000);
  await pause(1_500);
  return until(
    'the day to close',
    () => leader.statement(deskId, day(start)),
    (s) => s.state === 'closed',
  );
};

describe('money from elsewhere, and exactly the same amount that is then not paid', () => {
  const CONDITION = 'This proves each trade as long as only INTAFACED pays this address.';

  it('1. desk 5006: both within seconds, while the servers stand still: the sum is right, and the condition stands next to it', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + 10 * HOUR);
    await member.trade('before', { size: '0.01' });
    await pause(1_000);
    await leader.statement(desk.id);
    const offset = await clockAt(start + 10 * HOUR + 300_000);
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    await leader.statement(desk.id);
    await pause(300);
    // From here on every answer about the account is from before the money and before the trade.
    await world.set({
      old: {
        types: ['clearinghouseState', 'webData2', 'orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'],
        standsAt: Date.now() + offset,
      },
    });
    await pause(100);
    await world.addRewards(leader.address, '0.25');
    await leader.statement(desk.id);
    await clockAt(start + 10 * HOUR + 317_000);
    await world.set({ underpayPercent: 100, fillsStampedEarlyMs: 43_000 });
    await world.fill(resting.venueOrderId, '0.02');
    await world.set({ underpayPercent: 0, fillsStampedEarlyMs: 0, old: null });
    await until(
      'the trade',
      () => member.order(resting.id),
      (o) => o.state === 'filled' && o.fills.length === 1,
    );
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.375' } });
    // In the answer, and in the file.
    expect(closed.meaning).toBe(`The exchange credited exactly what the trades add up to. ${CONDITION}`);
    expect(closed.recipients[0]!.check.reason).toContain(CONDITION);
    const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(start)}&format=csv`);
    expect(csv.split('\r\n').filter((line) => line.includes(CONDITION))).toHaveLength(2);
  });

  it.each([false, true])('2. the money comes at hour 2, the unpaid trade at hour 10, and somebody looks in between: %s', async (looks) => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '60000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + 2 * HOUR);
    await world.addRewards(leader.address, '0.25');
    if (looks)
      for (const hour of [3, 4]) {
        await clockAt(start + hour * HOUR);
        await leader.statement(desk.id);
      }
    await clockAt(start + 10 * HOUR);
    await world.set({ underpayPercent: 100 });
    await member.trade('unpaid');
    await world.set({ underpayPercent: 0 });
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: looks ? 'mismatch' : 'matched', totals: { orders: 1, earned: '0.25' } });
    const { differences } = closed.recipients[0]!.check;
    expect(differences.map((d) => [d.kind, d.amount])).toEqual(
      looks
        ? [
            ['more', '0.25'],
            ['less', '0.25'],
          ]
        : [],
    );
    if (looks) {
      expect(Date.parse(differences[0]!.by) - start).toBeLessThan(5 * HOUR);
      expect(Date.parse(differences[1]!.after) - start).toBeGreaterThanOrEqual(4 * HOUR);
    }
  });
});

describe('an ordinary day still ends as "matched"', () => {
  it('orders all day long, one resting for hours, and nobody asks in between', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + HOUR);
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    for (let hour = 2; hour < 6; hour += 1) {
      await clockAt(start + hour * HOUR);
      await pause(1_200);
      await member.trade(`trade-${hour}`, { size: '0.01' });
      await pause(1_200);
    }
    await world.fill(resting.venueOrderId, '0.02');
    await until(
      'the resting order',
      () => member.order(resting.id),
      (o) => o.state === 'filled' && o.fills.length === 1,
    );
    await pause(1_500);
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 5, earned: '0.75' } });
  });

  it('a trade that is shown ten minutes late, while newer ones of the same market are already listed', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + 10 * HOUR);
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    const knownUpTo = async () => Date.parse((await leader.statement(desk.id)).venue_read_at!);
    await world.set({ fillsShownAfterMs: 600_000 });
    await world.fill(resting.venueOrderId, '0.02');
    await world.set({ fillsShownAfterMs: 0 });
    const hidden = (await world.venueState()).books[0]!.at;
    await member.trade('later', { size: '0.01' });
    await pause(4_000);
    // The list does not show the first one, so nothing may be called read beyond it, however often the lists agree.
    await clockAt(start + 10 * HOUR + 400_000);
    await pause(4_500);
    expect(await knownUpTo()).toBeLessThanOrEqual(hidden);
    await clockAt(start + 10 * HOUR + 700_000);
    await until(
      'the late trade',
      () => member.order(resting.id),
      (o) => o.state === 'filled' && o.fills.length === 1,
    );
    await until('reading on', knownUpTo, (ms) => ms > hidden);
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.375' } });
  });

  it('a position that is opened and closed again, and both trades are shown ten minutes late', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + 10 * HOUR);
    await world.set({ fillsShownAfterMs: 600_000 });
    const open = await member.trade('open');
    await pause(1_500);
    const close = await member.trade('close', { side: 'sell' });
    // In between the position is the same as before, and no list shows a trade. That does not mean that there was none.
    await pause(3_000);
    await world.set({ fillsShownAfterMs: 0 });
    await clockAt(start + 10 * HOUR + 700_000);
    for (const { id } of [open, close])
      await until(
        'the late trades',
        () => member.order(id),
        (o) => o.state === 'filled' && o.fills.length === 1,
      );
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.5' } });
  });

  it('a program that trades at once after each quiet hour, over a line as slow as a real one', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '60000', SYNC_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await world.set({ answersAfterMs: 120 });
    for (let hour = 2; hour < 12; hour += 1) {
      await clockAt(start + hour * HOUR);
      await member.trade(`trade-${hour}`, { size: '0.01' });
      // The next pass reads the total. In the test that has to happen before the clock jumps on.
      await clockAt(start + hour * HOUR + 65_000);
      await pause(3_000);
    }
    await world.set({ answersAfterMs: 0 });
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 10, earned: '1.25' } });
  });

  it('an order goes out at once, also when no total can be read, and the day matches all the same', async () => {
    world = await World.open({ TOTAL_READ_EVERY_MS: '1000' });
    const { leader, desk, member } = await world.desk();
    const start = midnight() + DAY;
    await clockAt(start + 10 * HOUR);
    await world.set({ failing: [`referral ${leader.address}`] });
    expect((await member.trade('at-once')).state).toBe('filled');
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    expect(resting.state).toBe('open');
    await member.leave(desk.id);
    await clockAt(start + 10 * HOUR + 400_000);
    await pause(500);
    await world.set({ failing: [] });
    const closed = await theDay(leader, desk.id, start);
    expect(closed).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' } });
  });
});
