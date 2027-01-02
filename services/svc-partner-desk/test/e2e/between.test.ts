/**
 * A trade that is stored while a statement is being worked out. The statement has it everywhere or nowhere.
 *
 * The test holds the table of readings. A statement that is being worked out has read its trades by then and stops at the readings.
 * Then the service itself stores the late trade, a reading that holds it is added, and the statement goes on.
 *
 * And two things that are written to the same orders at once: neither waits for the other for ever.
 */
import { afterEach, expect, it } from 'vitest';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { notePositions, storePage } from '../../src/domain/settle.js';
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
const clockAt = (moment: number) => world.set({ clockOffsetMs: moment - Date.now() });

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

// Catches: a statement put together from several moments, so a trade is in its sum and not in its list; no ordinary test stores a trade
// while a statement is worked out.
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

// Catches: a day that closes for good without a trade that came while it was worked out; no ordinary test stores a trade in that moment.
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

it('trades and positions of the same two orders are written down at once, whichever order each begins with', async () => {
  world = await World.open();
  const { member } = await world.desk();
  const two = [await member.trade('one'), await member.trade('two')];
  await world.stop();
  const { sql } = world;
  const orders = await sql<{ id: string; account: string; cloid: string; coin: string; prepared_ms: string }[]>`
    UPDATE partner_desk.order_intents SET state = 'unconfirmed', settled = false, positions_seen = '[]'
    WHERE id = ANY (${two.map((o) => o.id)}::uuid[]) RETURNING id, account, cloid, coin, prepared_ms`;
  const [first, second] = [...orders].sort((a, b) => (a.id < b.id ? -1 : 1));
  const { account } = first!;
  // Their trades are listed the other way round. They carry a number that isn't the order's, so nothing of them is kept.
  const fill = ({ cloid, coin }: { cloid: string; coin: string }, tid: string) => ({
    time: 1,
    tid,
    oid: 'another',
    cloid,
    coin,
    side: 'buy' as const,
    price: 1n,
    size: 1n,
    fee: 0n,
    builderFee: 0n,
    feeToken: 'USDC',
    startPosition: 0n,
    closesPosition: false,
  });
  const held = { at: Number(second!.prepared_ms) + 60_000, of: () => 0n };
  const standing = (most: number) =>
    until(
      `${most} to wait for an order`,
      () => sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND datname = current_database()`,
      (rows) => rows.length >= most,
    );
  let both!: Promise<unknown>;
  await sql.begin(async (tx) => {
    await tx`SELECT 1 FROM partner_desk.order_intents WHERE id = ${first!.id} FOR UPDATE`;
    const positions = notePositions({ sql }, account, held);
    await standing(1);
    const nobody = { stopPoint: async () => undefined, venue: undefined as never };
    const trades = storePage({ sql, ...nobody }, { account, page: [fill(second!, '1'), fill(first!, '2')], seenMs: 1 });
    both = Promise.all([positions, trades]);
    both.catch(() => undefined);
    await standing(2);
  });
  await expect(both).resolves.toBeDefined();
  const seen = await sql<{ n: number }[]>`
    SELECT jsonb_array_length(positions_seen) AS n FROM partner_desk.order_intents WHERE account = ${account}`;
  expect(seen.map((row) => row.n)).toEqual([1, 1]);
});
