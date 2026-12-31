/**
 * A member trades on INTAFACED's own desk, which signs the desk's split into the order and sends it itself. This service only hears of it
 * from svc-trade, follows it at the exchange, and never sends it.
 */
import { afterEach, expect, it } from 'vitest';
import { until } from '@intafaced/feature-test-kit';
import { PARTNER_DESK_TERMS_OF_ACCOUNT, type DeskView, type OrdersPlacedElsewhere } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { call, type ApiError, type Person } from '../support/client.js';
import { SECRET, asService, sendElsewhere, tell as tellOf } from '../support/elsewhere.js';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());
/**
 * A leader, their desk and a member, a minute after the desk began. Right after a start the service knows the time of its first reading of
 * the exchange's total only as well as an answer can be old, and says so when an order from elsewhere falls into that.
 */
const open = async ({ tradesHere = false } = {}) => {
  world = await World.open({ INTERNAL_SERVICE_SECRET: SECRET });
  const people = await world.desk();
  if (tradesHere) await people.member.trade('here');
  await world.set({ clockOffsetMs: 60_000 });
  return people;
};

const termsOf = (account: string, at?: string) =>
  asService<{ terms: { version: number; agreedMaxTenthsBp: number; recipients: unknown[] } | null }>(
    world,
    PARTNER_DESK_TERMS_OF_ACCOUNT.path,
    {
      account,
      ...(at ? { at } : {}),
    },
  );
const tell = (orders: OrdersPlacedElsewhere) => tellOf(world, orders);

const statement = (leader: Person, desk: DeskView, good: (view: FullStatement) => boolean): Promise<FullStatement> =>
  until('the statement', () => leader.statement(desk.id), good);

// Catches: a leader who reads that something is wrong with their money each time a member uses the better desk.
it('an order placed elsewhere and told here adds up with one placed here; told again, nothing changes and nothing is sent', async () => {
  const { leader, desk, member } = await open({ tradesHere: true });
  const told = await sendElsewhere(world, { member, desk, leader });
  const sent = (await world.venueState()).orderMessages;
  expect(await tell(told)).toEqual({ recorded: 1, known: 0 });
  expect(await tell(told)).toEqual({ recorded: 0, known: 1 });
  const view = await statement(leader, desk, (s) => s.totals.orders === 2 && s.result !== 'pending');
  // 0.02 at 50000 is 1000 dollars, 0.05% of it is 0.5, and half of that is the leader's.
  expect(view).toMatchObject({ result: 'adds_up', totals: { orders: 2, feeCharged: '1', earned: '0.5' } });
  await world.restart();
  await statement(leader, desk, (s) => s.result === 'adds_up');
  expect((await world.venueState()).orderMessages).toBe(sent);
});

// Catches: money that was read before the trade was told of, and then stays somebody else's for good.
it('without a word about it the statement says that there is more than the trades explain, and told late it adds up again', async () => {
  const { leader, desk, member } = await open({ tradesHere: true });
  const told = await sendElsewhere(world, { member, desk, leader });
  const view = await statement(leader, desk, (s) => s.result === 'mismatch');
  expect(view.totals.orders).toBe(1);
  await tell(told);
  const right = await statement(leader, desk, (s) => s.result === 'adds_up');
  expect(right.totals).toMatchObject({ orders: 2, earned: '0.5' });
});

it('two orders under one signature, a lower fee than the desk has, and one whose answer never came: all of it adds up', async () => {
  const { leader, desk, member } = await open();
  const told = await sendElsewhere(world, { member, desk, leader }, { fee: 20, count: 2 });
  const [first, second] = told.orders;
  await tell({ ...told, orders: [first!, { ...second!, venueOrderId: null, outcome: 'unknown' }] });
  const view = await statement(leader, desk, (s) => s.totals.orders === 2 && s.result !== 'pending');
  expect(view).toMatchObject({ result: 'adds_up', totals: { feeCharged: '0.4', earned: '0.2' } });
});

it('an order that never reached the exchange ends as not placed and is never sent from here', async () => {
  const { leader, desk, member } = await open({ tradesHere: true });
  const before = (await world.venueState()).orderMessages;
  const told = await sendElsewhere(world, { member, desk, leader });
  const lost = `0x${'f'.repeat(32)}`;
  await tell({ ...told, orders: [...told.orders, { ...told.orders[0]!, cloid: lost, venueOrderId: null, outcome: 'unknown' }] });
  // Its deadline is a minute away, and the service looks less and less often while nothing happens. So the exchange's clock goes past it.
  await world.set({ clockOffsetMs: Date.parse(told.expiresAt) + 10_000 - Date.now() });
  await until(
    'the end of the lost order',
    () => world.sql<{ state: string }[]>`SELECT state FROM partner_desk.order_intents WHERE cloid = ${lost}`,
    (rows) => rows[0]?.state === 'not_placed',
  );
  expect((await world.venueState()).orderMessages).toBe(before + 1);
  await expect(world.sql`UPDATE partner_desk.order_intents SET state = 'signed', signed_body = '{}' WHERE cloid = ${lost}`).rejects.toThrow(
    /elsewhere/,
  );
});

it('it says who is a member, now and then, and only to the service that asks for it', async () => {
  const { leader, desk, member } = await open();
  expect((await termsOf(member.address)).terms).toEqual({
    deskId: desk.id,
    version: 1,
    builder: world.builder,
    agreedMaxTenthsBp: 50,
    recipients: [{ address: leader.address, share: 50_000 }],
  });
  expect((await termsOf(leader.address)).terms).toBeNull();
  const during = new Date().toISOString();
  await member.leave(desk.id);
  expect((await termsOf(member.address)).terms).toBeNull();
  expect((await termsOf(member.address, during)).terms).toMatchObject({ version: 1 });
  expect((await termsOf(member.address, new Date(Date.now() - 86_400_000).toISOString())).terms).toBeNull();

  const refused = (ask: Promise<unknown>) =>
    ask.then(
      () => 'answered',
      (error: ApiError) => `${error.status} ${error.code}`,
    );
  const body = { account: member.address };
  const path = PARTNER_DESK_TERMS_OF_ACCOUNT.path;
  expect(await refused(call(world.serviceUrl, 'POST', path, body))).toBe('401 service.required');
  expect(await refused(asService(world, path, body, { secret: `${SECRET}x` }))).toBe('401 service.required');
  expect(await refused(asService(world, path, body, { service: 'svc-pay' }))).toBe('403 service.not_allowed');
  expect(await refused(member.get('/v1/me').then(() => member.post(path, body)))).toBe('401 service.required');
  const told = await sendElsewhere(world, { member, desk, leader });
  expect(await refused(tell({ ...told, termsVersion: 7 }))).toMatch(/order\.terms_unknown$/);
  expect(await refused(tell({ ...told, member: leader.address }))).toMatch(/order\.terms_unknown$/);
});
