import { until } from '@intafaced/feature-test-kit';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { OrderView } from '@intafaced/partner-desk-contract';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Person } from '../support/client.js';
import { World } from '../support/world.js';

/** In practice a leader closes the day so far by hand and reads the exact pay at once. Everywhere else a day only closes by itself. */
let world: World;
afterEach(() => world?.close());

const PRACTICE = { PARTNER_DESK_PRACTICE: 'on' };
beforeAll(() => World.startAhead(PRACTICE));
afterAll(() => World.endAhead());
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const day = (ms: number): string => `?from=${dayOf(ms)}&to=${dayOf(ms + DAY)}`;
/** Tomorrow on the venue's clock, so that every hour of it is still to come. */
const tomorrow = Date.parse(`${dayOf(Date.now() + DAY)}T00:00:00Z`);
const at = (ms: number) => world.set({ clockOffsetMs: ms - Date.now() });
const leadersPart = (orders: OrderView[]): string =>
  formatAmount(orders.flatMap((o) => o.paid.filter((p) => p.role === 'recipient')).reduce((sum, p) => sum + parseAmount(p.amount), 0n));
/** Until a press now is later than every trade that the exchange has made, also one that nobody has the answer to. */
const afterTheTrades = async (leader: Person, deskId: string): Promise<void> => {
  const { fills } = await world.venueState();
  if (fills.length > 1_000_000) await leader.clockIsPast(deskId, Math.max(...fills.map((f) => f.time)));
};
const pressed = async (leader: Person, deskId: string) => {
  await afterTheTrades(leader, deskId);
  return until(
    'the close by hand',
    () => leader.closeToday(deskId),
    (s) => s.state === 'closed',
  );
};
const buy = async (member: Person, key: string, size: string): Promise<OrderView> => {
  const { id } = await member.trade(key, { size });
  return until(
    'the trade and who was paid',
    () => member.order(id),
    (o) => o.paid.length > 0,
  );
};

describe('closing today by hand, in practice', () => {
  // Catches: a leader who sees $0.00 after their member bought, a trade that is counted twice or not at all, and a second close of one day.
  it('the exact pay and the members stand there at once; what is traded after it is counted exactly once, when the day closes', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + 9 * HOUR + 60_000);
    expect(await leader.desk(desk.id)).toMatchObject({ closeToday: { state: 'ready', upTo: null }, earned: { total: '0' } });
    const first = await buy(member, 'first', '0.0211');
    const statement = await pressed(leader, desk.id);
    expect(leadersPart([first])).toBe('0.26375');
    expect(statement).toMatchObject({
      from: `${dayOf(tomorrow)}T00:00:00.000Z`,
      result: 'matched',
      earned: '0.26375',
      recipients: [{ address: leader.address, earned: '0.26375', credited: '0.26375', difference: '0' }],
    });
    const view = await leader.desk(desk.id);
    expect(view).toMatchObject({
      closeToday: { state: 'closed', upTo: statement.to },
      earned: { total: '0.26375', closedDays: 1, lastClosedDay: dayOf(tomorrow) },
      members: [{ member: 1, here: true, feeSigned: true, trades: true, broughtAbout: '0.26' }],
      group: { members: 1, feeSigned: 1, trading: 1 },
    });
    expect(await leader.statementAsLeader(desk.id, day(tomorrow))).toEqual(statement);
    // Nobody's wallet, trade or order in it, and nothing they traded.
    // The invitation's code is drawn by chance, and one in 2,300 has "btc" in it.
    const told = JSON.stringify([statement, { ...view, inviteCode: '' }]).toLowerCase();
    for (const theirs of [
      member.address.slice(2, 12),
      member.address.slice(-10),
      first.id,
      first.cloid.slice(2),
      first.fills[0]!.tradeId,
      'btc',
    ])
      expect(told).not.toContain(theirs.toLowerCase());

    const second = await buy(member, 'second', '0.0333');
    expect(await leader.closeToday(desk.id), 'the day is closed once, however often somebody asks').toEqual(statement);
    expect(await leader.desk(desk.id), 'and a trade after it moves nothing the leader reads').toEqual(view);

    await at(tomorrow + DAY + 65_000);
    const both = leadersPart([first, second]);
    const whole = await until(
      'the whole day to close by itself',
      () => leader.statementAsLeader(desk.id, day(tomorrow)),
      (s) => s.to === `${dayOf(tomorrow + DAY)}T00:00:00.000Z` && s.state === 'closed',
    );
    expect(whole).toMatchObject({ result: 'matched', earned: both, recipients: [{ credited: both, difference: '0' }] });
    expect(await leader.desk(desk.id)).toMatchObject({
      earned: { total: both, closedDays: 1 },
      members: [{ member: 1, trades: true, broughtAbout: '0.68' }],
      closeToday: { state: 'ready', upTo: null },
    });
  });

  // Catches: a trade in the very millisecond of the press that is paid twice, or never.
  it('a trade of exactly the closing millisecond is counted once, in the whole day; one of the millisecond before is in the close too', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    const second = await leader.createDesk('Second desk', [{ address: leader.address, share: 50_000 }]);
    const other = await world.member(second);
    await at(tomorrow + 9 * HOUR + 60_000);
    const [same, before] = [await buy(member, 'same', '0.02'), await buy(other, 'before', '0.04')];
    // Nobody can press at a millisecond of their choice. So this is what a press writes down first, and the leader's press goes on with it.
    const pressedAt = async (deskId: string, toMs: number) => {
      const period = `${new Date(tomorrow).toISOString()}/${new Date(toMs).toISOString()}`;
      await world.sql.begin(async (tx) => {
        await tx`INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state, by_hand)
                 VALUES (${deskId}, ${period}, ${tomorrow}, ${toMs}, 'closing', true)`;
        await tx`INSERT INTO partner_desk.statement_checks (desk_id, period, from_ms, to_ms) VALUES (${deskId}, ${period}, ${tomorrow}, ${toMs})`;
      });
      const closed = await pressed(leader, deskId);
      expect(closed.to).toBe(new Date(toMs).toISOString());
      return closed;
    };
    const traded = (order: OrderView) => Date.parse(order.fills[0]!.at);
    expect(await pressedAt(desk.id, traded(same))).toMatchObject({ earned: '0', result: 'matched', recipients: [{ difference: '0' }] });
    expect(await pressedAt(second.id, traded(before) + 1)).toMatchObject({
      earned: '0.5',
      result: 'matched',
      recipients: [{ difference: '0' }],
    });
    await at(tomorrow + DAY + 65_000);
    for (const [group, order, earned] of [
      [desk, same, '0.25'],
      [second, before, '0.5'],
    ] as const) {
      expect(leadersPart([order])).toBe(earned);
      const whole = await until(
        'the whole day to close by itself',
        () => leader.statementAsLeader(group.id, day(tomorrow)),
        (s) => s.to === `${dayOf(tomorrow + DAY)}T00:00:00.000Z` && s.state === 'closed',
      );
      expect(whole).toMatchObject({ earned, result: 'matched', recipients: [{ difference: '0' }] });
      expect((await leader.desk(group.id)).earned).toMatchObject({ total: earned, closedDays: 1 });
    }
  });

  // Catches: these tests failing now and then, because the service's clock had not reached the trade yet when they pressed.
  it('a press after the clock has passed the trade has it, however far the trade was ahead of that clock', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + 9 * HOUR + 60_000);
    await world.set({ fillsStampedEarlyMs: -1_500 });
    await buy(member, 'ahead', '0.02');
    expect(await pressed(leader, desk.id)).toMatchObject({ earned: '0.25', result: 'matched' });
  });

  // Catches: a day that is told twice, once as closed and once by its hours, and a leader who reads from the next hour what came after the press.
  it('once today is closed by hand, its hours say nothing more until the whole day is counted', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    const members = [member];
    while (members.length < 5) members.push(await world.member(desk));
    const told = async () => (await leader.desk(desk.id)).earned;
    await at(tomorrow + 9 * HOUR + 60_000);
    for (const [n, one] of members.entries()) await buy(one, `first-${n}`, '0.02');
    await at(tomorrow + 10 * HOUR + 60_000);
    expect((await told()).today, 'five have traded, so the hour says about how much').toMatchObject({ about: '1.2' });
    expect(await pressed(leader, desk.id)).toMatchObject({ earned: '1.25', result: 'matched' });
    const closed = await told();
    expect(closed).toMatchObject({ total: '1.25', closedDays: 1, today: { about: null, until: null } });
    await buy(member, 'late', '0.2');
    await at(tomorrow + 11 * HOUR + 60_000);
    expect(await told(), 'also when the next hour is over').toEqual(closed);
  });

  // Catches: made-up people as cover. Whoever let them in knows what they traded, and takes it away from the rounded sum: what is left is somebody's.
  it('made-up people don’t count towards the five that today’s number needs', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    const members = [member];
    while (members.length < 5) members.push(await world.member(desk));
    await world.sql`UPDATE partner_desk.members SET made_up = 1 WHERE account = ${member.address}`;
    await at(tomorrow + 9 * HOUR + 60_000);
    for (const [n, one] of members.entries()) await buy(one, `first-${n}`, '0.02');
    await at(tomorrow + 10 * HOUR + 60_000);
    expect((await leader.desk(desk.id)).earned.today).toMatchObject({ about: null, until: null });
    const closed = await pressed(leader, desk.id);
    expect(closed).toMatchObject({ earned: '1.25', result: 'matched', recipients: [{ earned: '1.25', madeUp: '0.25' }] });
    expect((await leader.desk(desk.id)).earned).toMatchObject({ total: '1.25', madeUp: '0.25' });
  });

  // Catches: a leader who presses again and again to cut the day around one trade, and one who learns from the answer when somebody traded.
  it('twenty presses at once are one, also with nothing in it, and the answer never says whether somebody traded', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + 9 * HOUR + 60_000);
    const answers = await Promise.all(Array.from({ length: 20 }, () => leader.closeToday(desk.id)));
    const closed = await pressed(leader, desk.id);
    expect(closed).toMatchObject({ earned: '0', result: 'matched' });
    for (const answer of answers) expect(answer.from).toBe(closed.from);
    await buy(member, 'late', '0.02');
    expect(await leader.closeToday(desk.id)).toEqual(closed);
    const rows = await world.sql`SELECT to_ms FROM partner_desk.statements WHERE desk_id = ${desk.id}`;
    expect(rows).toHaveLength(1);
    // Also when another copy of the service, or a fault in this one, tried it.
    await expect(
      world.sql`INSERT INTO partner_desk.statements (desk_id, period, from_ms, to_ms, state, by_hand)
                VALUES (${desk.id}, 'another', ${tomorrow}, ${tomorrow + HOUR}, 'closing', true)`,
    ).rejects.toMatchObject({ constraint_name: 'statements_one_by_hand' });
  });

  // Catches: somebody who buys at five to midnight UTC, presses at five past, and reads nothing.
  it('a day that is over and still waits for its hour comes first, and leaves today’s own close for later', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + DAY - 60_000);
    await buy(member, 'before-midnight', '0.02');
    const { leader: other, desk: empty } = await world.desk();
    expect((await leader.desk(desk.id)).closeToday).toEqual({ state: 'ready', upTo: null, waitsUntil: null, next: dayOf(tomorrow) });
    await at(tomorrow + DAY + 20_000);
    expect((await leader.desk(desk.id)).closeToday, 'and the leader is told that it is this day').toMatchObject({ next: dayOf(tomorrow) });
    expect((await other.desk(empty.id)).closeToday, 'a day without a trade holds nothing up').toMatchObject({
      next: dayOf(tomorrow + DAY),
    });
    expect(await pressed(leader, desk.id)).toMatchObject({
      from: `${dayOf(tomorrow)}T00:00:00.000Z`,
      to: `${dayOf(tomorrow + DAY)}T00:00:00.000Z`,
      earned: '0.25',
    });
    expect(await leader.desk(desk.id)).toMatchObject({
      closeToday: { state: 'ready', next: dayOf(tomorrow + DAY) },
      earned: { total: '0.25', closedDays: 1 },
    });
    await buy(member, 'after-midnight', '0.04');
    expect(await pressed(leader, desk.id)).toMatchObject({ from: `${dayOf(tomorrow + DAY)}T00:00:00.000Z`, earned: '0.5' });
    expect((await leader.desk(desk.id)).earned).toMatchObject({ total: '0.75', closedDays: 2 });
  });

  // Catches: a close that is quick because it leaves out a trade that nobody has the answer to yet.
  it('a trade whose answer got lost is waited for, and it is in the sum', async () => {
    world = await World.open(PRACTICE);
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + 9 * HOUR + 60_000);
    await world.set({
      answer: 'dropped',
      answerFor: 1,
      blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'],
    });
    expect((await member.trade('lost', { size: '0.02' })).state).toBe('sent');
    await afterTheTrades(leader, desk.id);
    expect(await leader.closeToday(desk.id)).toMatchObject({ state: 'open', earned: null, recipients: [] });
    expect((await leader.desk(desk.id)).closeToday?.state).toBe('closing');
    await world.set({ blind: [] });
    expect(await pressed(leader, desk.id)).toMatchObject({ earned: '0.25', result: 'matched' });
  });
});

/** The waits that a real service has: an order that nobody knows of takes them more than ten minutes, and a test must not pass because they are short. */
const REAL_WAITS = {
  ORDER_TTL_MS: '60000',
  ORDER_GONE_MARGIN_MS: '15000',
  ORDER_SURE_GONE_MS: '600000',
  VENUE_LAG_MS: '300000',
  DEEP_READ_MS: '300000',
  LOOK_AGAIN_MS: '60000',
};
describe('a close by hand only waits for what can still be a trade of that time', () => {
  const soon = async (leader: Person, deskId: string) => {
    await afterTheTrades(leader, deskId);
    return until('the close', () => leader.closeToday(deskId), { good: (s) => s.state === 'closed', seconds: 40 });
  };

  // Catches: a member who opens an order and never sends it, and a leader who then reads for six minutes that a trade is on its way, in every group.
  it('an order that was prepared and never sent holds up no group; sent after the press, it counts once, at night', async () => {
    world = await World.open({ ...PRACTICE, ...REAL_WAITS });
    const { leader, desk, member } = await world.desk();
    const second = await leader.createDesk('Second desk', [{ address: leader.address, share: 50_000 }]);
    const other = await world.member(second);
    await at(tomorrow + 9 * HOUR + 60_000);
    const [first, elsewhere] = [await buy(member, 'first', '0.02'), await buy(other, 'elsewhere', '0.04')];
    const prepared = await member.prepare('later', { size: '0.06' });
    for (const [group, earned] of [
      [desk, '0.25'],
      [second, '0.5'],
    ] as const) {
      const closed = await soon(leader, group.id);
      expect(closed).toMatchObject({ earned, result: 'matched', waitsUntil: null });
      expect((await leader.desk(group.id)).closeToday).toMatchObject({ state: 'closed', waitsUntil: null });
    }
    const { id } = await member.submit(prepared.order.id, await member.sign(prepared));
    const later = await until(
      'the late trade',
      () => member.order(id),
      (o) => o.paid.length > 0,
    );
    expect(leadersPart([later])).toBe('0.75');
    expect(await leader.statementAsLeader(desk.id, day(tomorrow)), 'it belongs to the time after the press').toMatchObject({
      earned: '0.25',
      version: 1,
    });
    await at(tomorrow + DAY + HOUR + 900_000);
    const whole = (deskId: string) =>
      until('the whole day', () => leader.statementAsLeader(deskId, day(tomorrow)), {
        good: (s) => s.state === 'closed' && s.to === `${dayOf(tomorrow + DAY)}T00:00:00.000Z`,
        seconds: 120,
      });
    expect(await whole(desk.id)).toMatchObject({ earned: leadersPart([first, later]), result: 'matched' });
    expect(await whole(second.id)).toMatchObject({ earned: leadersPart([elsewhere]), result: 'matched' });
  });

  // Catches: "a trade is on its way" without a word of how long, and a time that is made from the order and gives its minute away.
  it('for an order without an answer it says by when that is certain, and the time comes from the press', async () => {
    world = await World.open({ ...PRACTICE, ...REAL_WAITS });
    const { leader, desk, member } = await world.desk();
    await at(tomorrow + 9 * HOUR + 60_000);
    await world.set({
      answer: 'dropped',
      answerFor: 1,
      blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'],
    });
    expect((await member.trade('lost', { size: '0.02' })).state).toBe('sent');
    await afterTheTrades(leader, desk.id);
    const waiting = await leader.closeToday(desk.id);
    const { closeToday } = await leader.desk(desk.id);
    expect(waiting).toMatchObject({ state: 'open', earned: null, waitsUntil: closeToday?.waitsUntil });
    expect(waiting.words).toMatch(/^An order has no answer from the exchange yet\./);
    expect(closeToday?.state).toBe('closing');
    expect(Date.parse(closeToday!.waitsUntil!) - Date.parse(closeToday!.upTo!)).toBe(900_000);
    await world.set({ blind: [] });
    expect(await soon(leader, desk.id)).toMatchObject({ earned: '0.25', result: 'matched' });
  });
});

// Catches: the shortcut reaching a real exchange, where a day needs its hour.
it('outside practice the service itself refuses it, and nothing is begun', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  await buy(member, 'first', '0.02');
  await expect(leader.closeToday(desk.id)).rejects.toMatchObject({ status: 412, code: 'statement.closes_by_itself' });
  expect((await leader.desk(desk.id)).closeToday).toBeNull();
  expect(await world.sql`SELECT 1 FROM partner_desk.statements WHERE by_hand`).toHaveLength(0);
});
