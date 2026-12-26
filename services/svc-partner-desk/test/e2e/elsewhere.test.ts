/**
 * A member trades on INTAFACED's own desk, which signs the desk's split into the order and sends it itself. This service only hears of it
 * from svc-trade, follows it at the exchange, and never sends it.
 */
import { afterEach, expect, it } from 'vitest';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { until } from '@intafaced/feature-test-kit';
import {
  PARTNER_DESK_PLACED_ELSEWHERE,
  PARTNER_DESK_TERMS_OF_ACCOUNT,
  type DeskView,
  type OrdersPlacedElsewhere,
} from '@intafaced/partner-desk-contract';
import { actionHash, l1TypedData, splitSignature, type MsgpackValue } from '@intafaced/venue-hyperliquid';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { call, signTyped, type ApiError, type Person } from '../support/client.js';
import { World } from '../support/world.js';

const SECRET = 'TEST-only-secret-of-the-partner-desk-e2e-0123456789';
let world: World;
afterEach(() => world?.close());
const open = async () => (world = await World.open({ INTERNAL_SERVICE_SECRET: SECRET }));

/** As svc-trade asks, or whoever else says that they are a service. */
function asService<T>(path: string, body: unknown, service = 'svc-trade', secret = SECRET): Promise<T> {
  return call<T>(world.serviceUrl, 'POST', path, body, serviceAuthHeadersForBody(service as 'svc-trade', secret, JSON.stringify(body)));
}
const termsOf = (account: string, at?: string) =>
  asService<{ terms: { version: number; agreedMaxTenthsBp: number; recipients: unknown[] } | null }>(PARTNER_DESK_TERMS_OF_ACCOUNT.path, {
    account,
    ...(at ? { at } : {}),
  });
const tell = (orders: OrdersPlacedElsewhere) => asService<{ recorded: number; known: number }>(PARTNER_DESK_PLACED_ELSEWHERE.path, orders);

let cloids = 0;
/** Straight to the exchange, with the split in it: what INTAFACED's own desk does. Several orders share one signature and one number. */
async function sendElsewhere(member: Person, desk: DeskView, leader: Person, { fee = 50, count = 1 } = {}): Promise<OrdersPlacedElsewhere> {
  const nonce = await world.venueTime();
  const made = Array.from({ length: count }, () => `0x${(cloids += 1).toString(16).padStart(32, '0')}`);
  const told: OrdersPlacedElsewhere['orders'] = [];
  for (const [n, cloid] of made.entries()) {
    const action: Record<string, MsgpackValue> = {
      type: 'order',
      orders: [{ a: 1, b: true, p: '50000', s: '0.02', r: false, t: { limit: { tif: 'Ioc' } }, c: cloid }],
      grouping: 'na',
      builder: { b: world.builder, f: fee, s: [{ b: leader.address, s: 50_000 }] },
    };
    const typed = l1TypedData(actionHash(action, null, BigInt(nonce + n), null));
    const answer = await call<{ response: { data: { statuses: { filled?: { oid: number } }[] } } }>(world.venueUrl, 'POST', '/exchange', {
      action,
      nonce: nonce + n,
      signature: splitSignature(await signTyped(member.wallet, typed)),
    });
    const oid = answer.response.data.statuses[0]?.filled?.oid;
    if (oid === undefined) throw new Error(`sent elsewhere: ${JSON.stringify(answer)}`);
    told.push({
      cloid,
      venueOrderId: String(oid),
      coin: 'BTC',
      side: 'buy',
      size: '0.02',
      limitPrice: '50000',
      tif: 'Ioc',
      reduceOnly: false,
      outcome: 'accepted',
    });
  }
  return {
    network: 'hyperliquid-testnet',
    member: member.address,
    account: member.address,
    deskId: desk.id,
    termsVersion: 1,
    feeTenthsBp: fee,
    nonce: String(nonce),
    preparedAt: new Date(nonce).toISOString(),
    expiresAt: new Date(nonce + 60_000).toISOString(),
    orders: told,
  };
}
const statement = (leader: Person, desk: DeskView, good: (view: FullStatement) => boolean): Promise<FullStatement> =>
  until('the statement', () => leader.statement(desk.id), good);

// Catches: a leader who reads that something is wrong with their money each time a member uses the better desk.
it('an order placed elsewhere and told here adds up with one placed here; told again, nothing changes and nothing is sent', async () => {
  await open();
  const { leader, desk, member } = await world.desk();
  await member.trade('here');
  const told = await sendElsewhere(member, desk, leader);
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

it('without a word about it the statement says that there is more than the trades explain', async () => {
  await open();
  const { leader, desk, member } = await world.desk();
  await member.trade('here');
  await sendElsewhere(member, desk, leader);
  const view = await statement(leader, desk, (s) => s.result === 'mismatch');
  expect(view.totals.orders).toBe(1);
});

it('two orders under one signature, a lower fee than the desk has, and one whose answer never came: all of it adds up', async () => {
  await open();
  const { leader, desk, member } = await world.desk();
  const told = await sendElsewhere(member, desk, leader, { fee: 20, count: 2 });
  const [first, second] = told.orders;
  await tell({ ...told, orders: [first!, { ...second!, venueOrderId: null, outcome: 'unknown' }] });
  const view = await statement(leader, desk, (s) => s.totals.orders === 2 && s.result !== 'pending');
  expect(view).toMatchObject({ result: 'adds_up', totals: { feeCharged: '0.4', earned: '0.2' } });
});

it('an order that never reached the exchange ends as not placed and is never sent from here', async () => {
  await open();
  const { leader, desk, member } = await world.desk();
  await member.trade('here');
  const before = (await world.venueState()).orderMessages;
  const told = await sendElsewhere(member, desk, leader);
  const lost = `0x${'f'.repeat(32)}`;
  await tell({ ...told, orders: [...told.orders, { ...told.orders[0]!, cloid: lost, venueOrderId: null, outcome: 'unknown' }] });
  await until(
    'the end of the lost order',
    () => world.sql<{ state: string }[]>`SELECT state FROM partner_desk.order_intents WHERE cloid = ${lost}`,
    (rows) => rows[0]?.state === 'not_placed',
  );
  expect((await world.venueState()).orderMessages).toBe(before + 1);
  await expect(world.sql`UPDATE partner_desk.order_intents SET state = 'signed' WHERE cloid = ${lost}`).rejects.toThrow(/elsewhere/);
});

it('it says who is a member, now and then, and only to the service that asks for it', async () => {
  await open();
  const { leader, desk, member } = await world.desk();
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
  expect(await refused(asService(path, body, 'svc-trade', `${SECRET}x`))).toBe('401 service.required');
  expect(await refused(asService(path, body, 'svc-pay'))).toBe('403 service.not_allowed');
  expect(await refused(member.get('/v1/me').then(() => member.post(path, body)))).toBe('401 service.required');
  const told = await sendElsewhere(member, desk, leader);
  expect(await refused(tell({ ...told, termsVersion: 7 }))).toMatch(/order\.terms_unknown$/);
  expect(await refused(tell({ ...told, member: leader.address }))).toMatch(/order\.terms_unknown$/);
});
