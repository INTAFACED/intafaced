/**
 * A trade that is stored while a statement is being worked out. The statement has it everywhere or nowhere.
 *
 * The test holds the table of readings. A statement that is being worked out has read its trades by then and stops at the readings.
 * Then the service itself stores the late trade, a reading that holds it is added, and the statement goes on.
 */
import { afterEach, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import type { Person } from '../support/client.js';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const DAY = 86_400_000;
const HOUR = 3_600_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number): string =>
  `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;
const clockAt = async (moment: number): Promise<void> => {
  await world.set({ clockOffsetMs: moment - Date.now() });
  await pause(1_100);
};

/** While `work` stands at the readings, `meanwhile` happens, and then a reading with this total is there. */
async function between<T>(leader: Person, total: string, work: () => Promise<T>, meanwhile: () => Promise<void>): Promise<T> {
  let running!: Promise<T>;
  await world.sql.begin(async (tx) => {
    await tx`LOCK TABLE partner_desk.accrual_readings IN ACCESS EXCLUSIVE MODE`;
    running = work();
    await until(
      'the statement to stand at the readings',
      () => world.sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE '%builder_rewards FROM%ORDER BY read_at%'
                      AND query NOT LIKE '%pg_stat_activity%' AND datname = current_database()`,
      (rows) => rows.length > 0,
    );
    await meanwhile();
    const { time } = await fetch(`${world.venueUrl}/info`, { method: 'POST', body: '{"type":"exchangeStatus"}' }).then(
      (r) => r.json() as Promise<{ time: number }>,
    );
    await tx`INSERT INTO partner_desk.accrual_readings (recipient, read_at, read_started, begun_no, builder_rewards)
             VALUES (${leader.address}, ${time}, ${time - 1}, nextval('partner_desk.look_no'), ${total})`;
  });
  return running;
}
/**
 * A list without a trade must not say that every trade up to a later time is in it. Unless the trade has been missing for more than a
 * day: then its account is named instead, and the statement is not certain.
 */
function holdsTogether(s: FullStatement, tradeAt: number): void {
  if (s.result === 'matched') expect({ state: s.state, trades: s.fills.length }).toEqual({ state: s.state, trades: 1 });
  if (s.fills.length === 0 && s.unsureOrders!.length > 0) expect(s).toMatchObject({ state: 'open', result: 'pending' });
  else if (s.fills.length === 0) expect(Date.parse(s.venue_read_at!)).toBeLessThan(tradeAt);
  expect(s.totals.orders).toBe(s.fills.length);
  for (const { earned, check } of s.recipients) if (check.result === 'matched') expect(earned).toBe(check.creditedByVenue);
}

// Catches: a statement put together from several moments, so a trade is in its sum and not in its list (project-state#5738); no ordinary
// test stores a trade while a statement is worked out.
it('an open statement: the list and the time up to which it goes are from the same moment', async () => {
  world = await World.open({ STATEMENT_READ_GAP_MS: '600000' });
  const { leader, desk, member } = await world.desk();
  await world.set({ blind: ['userFillsByTime', 'userFills'] });
  const order = await member.trade('late');
  const tradeAt = (await world.venueState()).books[0]!.at;
  await leader.statement(desk.id);
  await clockAt(Date.now() + HOUR);
  const s = await between(
    leader,
    '0.25',
    () => leader.statement(desk.id),
    async () => {
      await world.set({ blind: [] });
      await until(
        'the late trade',
        () => member.order(order.id),
        (o) => o.fills.length === 1,
      );
      await until(
        'its order to be complete',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE settled`,
        (rows) => rows.length === 1,
      );
    },
  );
  holdsTogether(s, tradeAt);
});

// Catches: a day that closes for good without a trade that came while it was worked out (project-state#5738); no ordinary test stores a
// trade in that moment.
it('closing: a day is never closed without a trade that came while it was worked out', async () => {
  world = await World.open({ STATEMENT_READ_GAP_MS: '600000' });
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await world.set({ blind: ['userFillsByTime', 'userFills'] });
  const order = await member.trade('late');
  const tradeAt = (await world.venueState()).books[0]!.at;
  await leader.statement(desk.id);
  await clockAt(start + DAY + 3 * HOUR);
  const first = await between(
    leader,
    '0.25',
    () => leader.statement(desk.id, day(start)),
    async () => {
      await world.set({ blind: [] });
      await until(
        'the late trade',
        () => member.order(order.id),
        (o) => o.fills.length === 1,
      );
      await until(
        'its order to be complete',
        () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE settled`,
        (rows) => rows.length === 1,
      );
    },
  );
  holdsTogether(first, tradeAt);
  const closed = await until(
    'the day to close with it',
    () => leader.statement(desk.id, day(start)),
    (s) => s.state === 'closed' && s.fills.length === 1,
  );
  expect(closed).toMatchObject({ result: 'matched', totals: { orders: 1, earned: '0.25' } });
  for (const { version } of closed.versions) holdsTogether(await leader.statement(desk.id, `${day(start)}&version=${version}`), tradeAt);
});
