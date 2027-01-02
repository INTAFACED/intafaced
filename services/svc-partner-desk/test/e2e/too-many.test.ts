/**
 * An order in doubt whose account has traded so much since that no search for it can ever end. Waiting makes nothing about it any clearer. Its day
 * waits for it for 24 hours and then names it. Every later day of the desk closes only after that, so it must not wait for good.
 */
import { afterEach, expect, it } from 'vitest';
import { throughout, until } from '@intafaced/feature-test-kit';
import { ApiError } from '../support/api-error.js';
import type { Person } from '../support/client.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const start = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`) + DAY;
/** 24 hours after the day of the order is over. */
const END = start + 2 * DAY;
const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const clockAt = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });

/** A trade that everybody knows of, and right after it an order that never arrives. */
async function lostOrder() {
  const { leader, desk, member } = await world.desk();
  await clockAt(start + 10 * HOUR);
  const known = await member.trade('known');
  await until(
    'the trade before it',
    () => member.order(known.id),
    (o) => o.fills.length === 1,
  );
  const p = await member.prepare('lost');
  await world.set({ loseOrders: [(JSON.parse(p.actionJson) as { orders: { c: string }[] }).orders[0]!.c] });
  const lost = await member.submit(p.order.id, await member.sign(p));
  return { leader, desk, member, lost };
}
/** The account trades on elsewhere: so often, one trade in each millisecond. */
const tradesOn = async (member: Person, trades: number) =>
  world.set({ busyElsewhere: { users: [member.address], trades, from: await world.venueTime() } });

async function closesAfterItsDay({ leader, desk, member, lost }: Awaited<ReturnType<typeof lostOrder>>) {
  const read = (from: number) => leader.statement(desk.id, day(from)).catch(() => null);
  const closed = (from: number, what: string) => until(what, () => read(from), { good: (s) => s?.state === 'closed', seconds: 90 });
  await clockAt(END - 5 * MINUTE);
  for (const s of await throughout(5_000, () => read(start), 1_000))
    if (s) expect(s).toMatchObject({ state: 'open', ordersNotRuledOut: [] });
  await clockAt(END + 3 * HOUR);
  await closed(start + DAY, 'the day after it to close');
  expect(await closed(start, 'its own day to close')).toMatchObject({
    result: 'matched',
    ordersNotRuledOut: [{ orderId: lost.id, account: member.address }],
  });
}

// Catches: a desk whose days never close again; the ordinary tests have no account whose list of trades is longer than a share has room for.
it('more trades than this service may ask for at once: the order stays in doubt, and the days close 24 hours after its own', async () => {
  world = await World.open({
    ORDER_SURE_GONE_MS: String(10 * MINUTE),
    SYNC_EVERY_MS: '1000',
    DEEP_READ_MS: '60000',
    TOTAL_READ_EVERY_MS: '20000',
    STATEMENT_READ_GAP_MS: '30000',
  });
  const all = await lostOrder();
  // This service is down for an hour, and the account goes on trading. The share is the one that we recommend.
  await world.service.kill();
  await tradesOn(all.member, 6_000);
  await clockAt(start + 11 * HOUR);
  world.settings.VENUE_WEIGHT_PER_MINUTE = '700';
  await world.start();
  await closesAfterItsDay(all);
  expect(await all.member.order(all.lost.id)).toMatchObject({ state: 'unconfirmed', inDoubt: true, mayRetryWithNewKey: false });
});

// Catches (#19679): a quiet order that never arrived waits a day as well, only because an earlier one of its account can never be settled.
it.each([
  ['once that is known of the first one', true],
  ['before anybody could look for the first one', false],
])(
  'a later order is lost %s: the first stays in doubt, and the later one is "not placed"',
  async (_when, known) => {
    world = await World.open({
      SYNC_EVERY_MS: '1000',
      DEEP_READ_MS: '60000',
      TOTAL_READ_EVERY_MS: '20000',
      STATEMENT_READ_GAP_MS: '30000',
    });
    const { member, lost } = await lostOrder();
    await world.service.kill();
    await tradesOn(member, 6_000);
    await clockAt(start + 11 * HOUR);
    world.settings.VENUE_WEIGHT_PER_MINUTE = '700';
    await world.start();
    const stateOfFirst = () => world.sql`SELECT state, contradiction FROM partner_desk.order_intents WHERE id = ${lost.id}`;
    if (known) await until('the first one to be given up', stateOfFirst, { good: ([o]) => o?.contradiction === 'hole', seconds: 180 });

    // The looks for the first one can use up a minute's room, before it is prepared or before it is sent. Then nothing was sent, and it is tried anew.
    let tries = 0;
    const loseLater = async () => {
      const p = await member.prepare(`later-${(tries += 1)}`);
      await world.set({ loseOrders: [(JSON.parse(p.actionJson) as { orders: { c: string }[] }).orders[0]!.c] });
      return member.submit(p.order.id, await member.sign(p));
    };
    const later = await until(
      'room for a later order',
      () =>
        loseLater().catch((error: unknown) => {
          if (error instanceof ApiError && error.code === 'venue.unavailable') return null;
          throw error;
        }),
      { good: (o) => o !== null, seconds: 150, everyMs: 2_000 },
    );
    if (later === null) throw new Error('never sent');
    await clockAt(Date.parse(later.expiresAt) + 10_000);
    const end = await until('the later one', () => member.order(later.id), { good: (o) => o.state === 'not_placed', seconds: 240 });
    expect(end.mayRetryWithNewKey).toBe(true);
    await until('the first one', stateOfFirst, { good: ([o]) => o?.contradiction === 'hole', seconds: 60 });
    expect(await member.order(lost.id)).toMatchObject({ state: 'unconfirmed', mayRetryWithNewKey: false });
  },
  600_000,
);
