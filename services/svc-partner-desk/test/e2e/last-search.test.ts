/**
 * An order was called "not placed", and its day is still open: it only closes after one more whole look that began long enough after the
 * order could last arrive. What turns up in that look is taken in, and until it has ended the statement says what it waits for.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const clockAt = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });
const givenUp = (member: Person, id: string) =>
  until(
    'giving up',
    () => member.order(id),
    (o) => o.state === 'not_placed',
  );
/** An order that never arrives and is called "not placed", in the middle of the day that begins at `start`. */
async function neverArrived(start: number, order: Parameters<Person['trade']>[1] = {}) {
  const { leader, desk, member } = await world.desk();
  await clockAt(start + 10 * HOUR);
  const p = await member.prepare('never', order);
  await world.set({ loseOrders: [(JSON.parse(p.actionJson) as { orders: { c: string }[] }).orders[0]!.c] });
  const lost = await member.submit(p.order.id, await member.sign(p));
  await clockAt(Date.parse(lost.expiresAt) + 5_000);
  await givenUp(member, lost.id);
  return { leader, desk, member, lost };
}
async function watch(leader: Person, deskId: string, query: string, ms: number): Promise<FullStatement[]> {
  const seen: FullStatement[] = [];
  for (const end = Date.now() + ms; Date.now() < end; await pause(200)) seen.push(await leader.statement(deskId, query));
  return seen;
}

it.each([
  ['the trades, in the first half', ['orderStatus', 'frontendOpenOrders', 'historicalOrders']],
  ['the history, in the second half', ['orderStatus', 'frontendOpenOrders', 'userFillsByTime', 'userFills']],
])('it turns up after all in %s: it is taken back, the member is told, and the money is right', async (_where, blind) => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const order = await world.filledButGivenUp(member, 'k');
  await clockAt(Date.parse(order.expiresAt) + 10_000);
  await givenUp(member, order.id);
  await world.set({ old: null, blind });
  const back = await until(
    'taking it back',
    () => member.order(order.id),
    (o) => o.state === 'filled',
  );
  expect(back).toMatchObject({
    mayRetryWithNewKey: false,
    notice: expect.stringContaining('We first said this order was not placed. That was wrong'),
  });
  await world.set({ blind: [] });
  const s = await until(
    'the check',
    () => leader.statement(desk.id),
    (x) => x.result === 'adds_up' && x.totals.orders === 1,
  );
  expect(s).toMatchObject({ totals: { earned: '0.25' }, ordersNeverShown: 0, recipients: [{ check: { difference: '0' } }] });
});

it('the last search does not come to an end: the day stays open, says why and since when, and closes after it', async () => {
  world = await World.open({ ORDER_SURE_GONE_MS: String(10 * MINUTE) });
  const start = midnight() + DAY;
  const { leader, desk, member, lost } = await neverArrived(start);
  await world.set({ failing: [`historicalOrders ${member.address}`] });
  // Also long after the 24 hours that a day waits for an order that cannot be ruled out: this one just was not searched for yet.
  await clockAt(start + 2 * DAY + 3 * HOUR);
  const since = new Date(lost.expiresAt).toISOString().slice(0, 16).replace('T', ' ');
  const seen = await watch(leader, desk.id, day(start), 6_000);
  for (const s of seen) {
    expect(s).toMatchObject({ state: 'open', result: 'pending', ordersNeverShown: 1 });
    expect(s.warnings.join(' ')).toContain('stays open until one more full search has ended that began at least 10 minutes after');
    expect(s.warnings.join(' ')).toContain(`It has been waiting since ${since} UTC.`);
  }
  await world.set({ failing: [] });
  const closed = await until(
    'the day to close',
    () => leader.statement(desk.id, day(start)),
    (s) => s.state === 'closed',
  );
  expect(closed).toMatchObject({ ordersNeverShown: 0, warnings: [], totals: { orders: 0 } });
  // The look that let it close began late enough.
  const [row] = await world.sql<
    { apart: string }[]
  >`SELECT absent_ms - expires_after AS apart FROM partner_desk.order_intents WHERE id = ${lost.id}`;
  expect(Number(row!.apart)).toBeGreaterThanOrEqual(10 * MINUTE);
});

describe('more trades in one millisecond than the venue hands out, and the order can be among them', () => {
  const HIDDEN = 'filled without Hyperliquid showing it';
  const start = midnight() + DAY;
  /** When the day stops waiting: 24 hours after it is over. */
  const END = start + 2 * DAY;
  /** It never arrived. One that could wait in the book could have traded at any time since. */
  async function cannotBeRuledOut() {
    world = await World.open({ ORDER_SURE_GONE_MS: String(10 * MINUTE), HL_FILLS_PAGE: '3' });
    const found = await neverArrived(start, { tif: 'Gtc', limitPrice: '49000' });
    await world.set({ pieces: 5, fillsPage: 3 });
    await found.member.trade('five-at-once');
    await world.set({ pieces: 1 });
    return found;
  }
  const closing = (leader: Person, deskId: string) =>
    until(
      'the day to close',
      () => leader.statement(deskId, day(start)),
      (s) => s.state === 'closed',
    );

  it('the day says what it waits for, since when and until when; then it closes as matched, and names the order as an exception', async () => {
    const { leader, desk, member, lost } = await cannotBeRuledOut();
    // The total is read late that evening too. So the next day is compared from then on, and not from before the order.
    await clockAt(start + DAY - HOUR);
    await watch(leader, desk.id, '', 1_500);
    await clockAt(END - 5 * MINUTE);
    const seen = await watch(leader, desk.id, day(start), 6_000);
    for (const s of seen) expect(s).toMatchObject({ state: 'open', result: 'pending', ordersNeverShown: 1, ordersNotRuledOut: [] });
    const waits = seen.at(-1)!.warnings.join(' ');
    expect(waits).toContain(`We could not rule out that 1 order(s) were ${HIDDEN}`);
    expect(waits).toMatch(/has been waiting for them since \d{4}-\d\d-\d\d 10:0\d UTC/);
    expect(waits).toContain(`it stops waiting at ${new Date(END).toISOString().slice(0, 16).replace('T', ' ')} UTC and names them.`);
    await clockAt(END + MINUTE);
    const closed = await closing(leader, desk.id);
    expect(closed).toMatchObject({
      result: 'matched',
      ordersNeverShown: 0,
      ordersNotRuledOut: [{ orderId: lost.id, account: member.address, coin: 'BTC', size: '0.02' }],
      warnings: [expect.stringContaining(`We could not rule out that 1 order(s), named here, were ${HIDDEN}`)],
      recipients: [{ check: { difference: '0' } }],
    });
    expect(closed.meaning).toContain('except for the orders named here');
    const csv = await leader.get<string>(`/v1/desks/${desk.id}/statement${day(start)}&format=csv`);
    // The leader reads that there is an exception. Whose order it is stays in the service.
    expect(csv).toContain('One exception: we could not rule out that something was traded');
    expect([csv.includes(lost.id), csv.includes(member.address)]).toEqual([false, false]);
    expect(closed.recipients[0]!.check.reason).toContain('except for the orders named here');
    // The day after it is not held up by it any more, and its trades cannot be from then.
    await clockAt(END + 3 * HOUR);
    const next = await until(
      'the next day to close',
      () => leader.statement(desk.id, day(start + DAY)),
      (s) => s.state === 'closed',
    );
    expect(next).toMatchObject({ result: 'matched', ordersNotRuledOut: [], warnings: [] });
  });

  it('money came that no known trade explains: it closes as the mismatch it is, with the order as a possible reason', async () => {
    const { leader, desk, lost } = await cannotBeRuledOut();
    await world.addRewards(leader.address, '0.25');
    await clockAt(END - 5 * MINUTE);
    for (const s of await watch(leader, desk.id, day(start), 4_000)) expect(s).toMatchObject({ state: 'open', result: 'pending' });
    await clockAt(END + MINUTE);
    const closed = await closing(leader, desk.id);
    expect(closed).toMatchObject({ result: 'mismatch', ordersNotRuledOut: [{ orderId: lost.id }] });
    const { check } = closed.recipients[0]!;
    expect(check).toMatchObject({ difference: '0.25', differences: [{ kind: 'more', amount: '0.25' }] });
    expect(check.reason).toContain(`One possible reason: we could not rule out that an order named here was ${HIDDEN}`);
  });

  it('its trade turns up after the day has closed: there is a new version, and the order counts', async () => {
    world = await World.open({ ORDER_SURE_GONE_MS: String(10 * MINUTE), HL_FILLS_PAGE: '3' });
    const { leader, desk, member } = await world.desk();
    await clockAt(start + 10 * HOUR);
    const p = await member.prepare('hidden', { tif: 'Gtc' });
    // It filled, its answer got lost, and nothing shows it.
    await world.set({ blind: ['orderStatus', 'frontendOpenOrders', 'historicalOrders'], hideFills: 1, answer: 'dropped', answerFor: 1 });
    await member.submit(p.order.id, await member.sign(p));
    await world.set({ pieces: 5, fillsPage: 3 });
    await member.trade('five-at-once');
    await clockAt(Date.parse(p.order.expiresAt) + 11 * MINUTE);
    await until(
      'a whole look that is late enough',
      () =>
        world.sql`SELECT 1 FROM partner_desk.order_intents WHERE contradiction = 'hole' AND contradicted_at_ms >= expires_after + 600000`,
      (rows) => rows.length === 1,
    );
    await clockAt(END + MINUTE);
    const first = await closing(leader, desk.id);
    expect(first).toMatchObject({ version: 1, result: 'mismatch', totals: { orders: 1 }, ordersNotRuledOut: [{ orderId: p.order.id }] });
    await world.set({ blind: [], fillsPage: 2_000 });
    await until(
      'the order',
      () => member.order(p.order.id),
      (o) => o.state === 'filled',
    );
    // A trade that the venue lists at last.
    await world.set({ showHidden: true });
    // The first new version can come before the total was read again, and says that. It is worked out again ten minutes later.
    const second = await until(
      'the new version',
      async () => {
        // By then the total has been read again.
        await world.sql`UPDATE partner_desk.statement_checks SET next_at = now() WHERE next_at > now()
          AND (SELECT max(begun_no) FROM partner_desk.accrual_readings) > (SELECT max(seen_no) FROM partner_desk.fills)`;
        return leader.statement(desk.id, day(start));
      },
      (s) => s.version >= 2 && s.result === 'matched',
    );
    expect(second).toMatchObject({
      result: 'matched',
      totals: { orders: 2 },
      ordersNotRuledOut: [],
      recipients: [{ check: { difference: '0' } }],
    });
    expect(await leader.statement(desk.id, `${day(start)}&version=1`)).toMatchObject({
      result: 'mismatch',
      ordersNotRuledOut: [{ orderId: p.order.id }],
    });
  });
});

describe('an order that stays in doubt for good for another reason', () => {
  const start = midnight() + DAY;
  const END = start + 2 * DAY;
  type Desk = Awaited<ReturnType<World['desk']>>;
  const CLOSE = { side: 'sell', size: '0.02', limitPrice: '40000', reduceOnly: true } as const;
  it.each<[string, (desk: Desk) => Promise<string>]>([
    [
      'nobody knew what the account held before it',
      async ({ member }) => {
        await world.set({ failing: [`clearinghouseState ${member.address}`], answer: 'lost_before_handling', answerFor: 1_000_000 });
        const { id } = await member.trade('lost', CLOSE);
        await world.set({ failing: [] });
        return id;
      },
    ],
    [
      'its API wallet belongs to another account by now',
      async ({ member, desk }) => {
        const other = new Person(member.base, (await world.person()).wallet, member.agent);
        await other.signIn();
        await other.approveAgent(world.venueUrl);
        await other.joinAndApprove(desk);
        await world.set({ answer: 'dropped', answerFor: 1 });
        return (await member.trade('lost', { limitPrice: '50000' })).id;
      },
    ],
  ])('%s: the day waits 24 hours, then it closes and names it, and it is hardly looked for any more', async (_why, lose) => {
    world = await World.open({ ORDER_SURE_GONE_MS: String(10 * MINUTE) });
    const all = await world.desk();
    const { leader, desk, member } = all;
    await clockAt(start + 10 * HOUR);
    await member.trade('one');
    const id = await lose(all);
    await clockAt(END - 5 * MINUTE);
    await until(
      'the look that leaves it in doubt',
      () => member.order(id),
      (o) => o.contradiction !== null,
    );
    const [lost] = await world.sql<{ at: string }[]>`SELECT prepared_ms AS at FROM partner_desk.order_intents WHERE id = ${id}`;
    const seen = await watch(leader, desk.id, day(start), 6_000);
    for (const s of seen) expect(s).toMatchObject({ state: 'open', result: 'pending', ordersNotRuledOut: [] });
    // Its trade can be missing, so nobody may read that every trade after it is there.
    for (const s of seen) expect(Date.parse(s.venue_read_at!)).toBeLessThan(Number(lost!.at));
    expect(seen.at(-1)!.warnings.join(' ')).toContain(
      `it stops waiting at ${new Date(END).toISOString().slice(0, 16).replace('T', ' ')} UTC`,
    );
    await clockAt(END + MINUTE);
    const closed = await until(
      'the day to close',
      () => leader.statement(desk.id, day(start)),
      (s) => s.state === 'closed',
    );
    expect(closed.ordersNotRuledOut).toMatchObject([{ orderId: id, account: member.address }]);
    expect(Date.parse(closed.venue_read_at!)).toBeGreaterThanOrEqual(start + DAY);
    // It is still in doubt for the member: closing the day says nothing about that.
    expect(await member.order(id)).toMatchObject({ state: 'unconfirmed', inDoubt: true, mayRetryWithNewKey: false });
    await clockAt(END + 2 * HOUR);
    await watch(leader, desk.id, day(start), 3_000);
    const from = Date.now();
    await watch(leader, desk.id, day(start), 10_000);
    const looks = (await world.venueState()).requests.filter((r) => r.type === 'webData2' && r.user === member.address && r.at >= from);
    expect(looks.length).toBeLessThanOrEqual(1);
  });
});
