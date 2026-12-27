/**
 * An order whose size nobody could explain when its day closed is named in that day. Once it is explained, the day says so in a new version.
 */
import { afterEach, expect, it } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;

// Catches: a closed day goes on naming a member's order as an exception after it was cleared up (project-state#5738); no ordinary test
// clears one up after its day has closed.
it('an unsure order that is cleared up without a new trade: the closed day gets a new version that no longer names the account', async () => {
  // Its trades are all here, but whether they are all of them takes the position to say, and that cannot be read for a while.
  world = await World.open({ ORDER_LOOK_GAP_MS: '600000', TOTAL_READ_EVERY_MS: '1000' });
  const { leader, desk, member } = await world.desk();
  await member.trade('open');
  await world.set({ answer: 'dropped', answerFor: 1 });
  const order = await member.trade('close', { side: 'sell', size: '0.05', reduceOnly: true });
  await world.set({ failing: ['clearinghouseState'] });
  await until(
    'its trade',
    () => member.order(order.id),
    (o) => o.fills.length === 1,
  );
  const start = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  const DAY = 24 * 60 * MINUTE;
  const day = `?from=${new Date(start).toISOString().slice(0, 10)}&to=${new Date(start + DAY).toISOString().slice(0, 10)}`;
  await world.set({ clockOffsetMs: start + DAY + 180 * MINUTE - Date.now() });
  const first = await until(
    'the day to close',
    () => leader.statement(desk.id, day),
    (s) => s.state === 'closed',
  );
  const named = [{ account: member.address, orders: 1, since: expect.any(String), named: [expect.any(Object)] }];
  expect(first).toMatchObject({ version: 1, result: 'matched', totals: { orders: 2, earned: '0.5' }, unsureOrders: named });
  await world.set({ failing: [] });
  // Two looks at the position, `ORDER_LOOK_GAP_MS` apart, prove that nothing is missing.
  await until(
    'the first look',
    () => world.sql`SELECT 1 FROM partner_desk.order_intents WHERE id = ${order.id} AND (joined_ms IS NOT NULL OR settled)`,
    (rows) => rows.length === 1,
  );
  await world.set({ clockOffsetMs: start + DAY + 195 * MINUTE - Date.now() });
  const second = await until(
    'the new version',
    () => leader.statement(desk.id, day),
    (s) => s.version === 2,
  );
  expect(second).toMatchObject({ result: 'matched', totals: { orders: 2, earned: '0.5' }, unsureOrders: [], warnings: [] });
  expect(await leader.statement(desk.id, `${day}&version=1`)).toMatchObject({ unsureOrders: named });
}, 200_000);
