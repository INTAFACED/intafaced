/** What makes a statement uncertain, as numbers beside the sentences. That both always agree is held against every statement of every test. */
import { afterEach, expect, it } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());

const MINUTE = 60_000;
const DAY = 86_400_000;
const midnight = () => Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
const day = (from: number) => `?from=${new Date(from).toISOString().slice(0, 10)}&to=${new Date(from + DAY).toISOString().slice(0, 10)}`;

it('an order that never arrived is counted until it is certain that it is gone', async () => {
  world = await World.open({ ORDER_SURE_GONE_MS: String(10 * MINUTE) });
  const { leader, desk, member } = await world.desk();
  expect(await leader.statement(desk.id)).toMatchObject({ ordersMissingTrades: 0, ordersNeverShown: 0, warnings: [] });
  await world.set({ answer: 'lost_before_handling', answerFor: 1_000_000 });
  const order = await member.trade('never');
  await world.set({ clockOffsetMs: 2 * MINUTE });
  await until(
    'giving up',
    () => member.order(order.id),
    (o) => o.state === 'not_placed',
  );
  expect(await leader.statement(desk.id)).toMatchObject({
    result: 'pending',
    ordersMissingTrades: 0,
    ordersNeverShown: 1,
    warnings: [expect.stringContaining('Hyperliquid has never shown them')],
  });
  await world.set({ clockOffsetMs: 20 * MINUTE });
  await until(
    'certainty',
    () => leader.statement(desk.id),
    (s) => s.ordersNeverShown === 0 && s.warnings.length === 0,
  );
});

it('a version that was closed before these numbers existed says that it does not know them', async () => {
  world = await World.open();
  const { leader, desk, member } = await world.desk();
  const start = midnight();
  await member.trade('one');
  await world.set({ clockOffsetMs: start + DAY + 2 * 60 * MINUTE - Date.now() });
  const closed = await until(
    'the closed day',
    () => leader.statement(desk.id, day(start)),
    (s) => s.state === 'closed',
  );
  expect(closed).toMatchObject({ result: 'matched', ordersMissingTrades: 0, ordersNeverShown: 0 });
  // As an older service would have stored it. Without this, the database lets nobody change a closed statement.
  await world.sql.begin(async (tx) => {
    await tx`ALTER TABLE partner_desk.statements DISABLE TRIGGER USER`;
    await tx`UPDATE partner_desk.statements SET body = body - 'ordersMissingTrades' - 'ordersNeverShown' WHERE state = 'closed'`;
    await tx`ALTER TABLE partner_desk.statements ENABLE TRIGGER USER`;
  });
  expect(await leader.statement(desk.id, day(start))).toMatchObject({
    result: 'matched',
    ordersMissingTrades: null,
    ordersNeverShown: null,
  });
});

it.each(['approve', 'withdraw'] as const)(
  'the answer to a fee approval (%s) gets lost, and one of the venue’s servers is behind: it is not known yet, and never refused',
  async (kind) => {
    world = await World.open();
    const { desk } = await world.desk();
    const member = await world.person();
    await member.approveAgent(world.venueUrl);
    let approval = (await member.join(desk.id, desk.inviteCode)).approval!;
    if (kind === 'withdraw') {
      await member.approve(desk.id, approval);
      approval = (await member.leave(desk.id)).approval!;
    }
    // The venue takes it, and an old server answers three times. The second time the venue has seen it before.
    await world.set({ oldMaximums: 3 });
    expect(await member.approve(desk.id, approval)).toMatchObject({ state: 'unknown' });
    await world.set({ oldMaximums: 3 });
    const again = await member.approve(desk.id, approval);
    expect(again).toMatchObject({ state: 'unknown', detail: expect.stringMatching(/seen this approval before/) });
    expect(await member.approve(desk.id, approval)).toMatchObject({ state: 'confirmed' });
  },
);

it('an approval that the venue has seen before, and that it does not show long after: then it did not take effect', async () => {
  world = await World.open();
  const { desk } = await world.desk();
  const member = await world.person();
  const approval = (await member.join(desk.id, desk.inviteCode)).approval!;
  await world.set({ oldMaximums: 3 });
  await member.approve(desk.id, approval);
  // Somebody took it back at the venue itself. By now no answer can be from before the approval any more.
  await world.set({ approve: { user: member.address, builder: world.builder, max: 0 }, clockOffsetMs: 60_000 });
  expect(await member.approve(desk.id, approval)).toMatchObject({ state: 'rejected' });
});
