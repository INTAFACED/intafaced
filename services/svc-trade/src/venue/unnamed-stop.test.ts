/** A stop that follows the price, on an exchange that gives it a number and no name of ours: through our service, over the line, as on Hyperliquid. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { UserVenueDoor } from './user-venue-door.js';

const a = parseAmount;
let kit: TestVenueDoor;
let door: UserVenueDoor;
beforeEach(async () => {
  kit = await TestVenueDoor.start();
  kit.sim.declareTrailsStopsUnnamed(true);
  kit.sim.setMark('ETH-PERP', a('3000'));
  await kit.onVenue(ethPerp('order:unnamed:entry', { type: 'market', timeInForce: 'IOC', amount: a('1'), price: a('3100') }));
  door = kit.door();
});
afterEach(() => {
  vi.restoreAllMocks();
  return kit.stop();
});
const follows = (key: string) =>
  ethPerp(key, {
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    amount: a('1'),
    price: a('2646'),
    reduceOnly: true,
    trigger: { price: a('2940'), source: 'mark', role: 'stop_loss', trail: { by: 'percent', retracement: a('2') } },
  });
const standing = async () =>
  (await kit.sim.openOrders(kit.account)).value.map((o) => [o.venueClientOrderId, o.trigger && formatAmount(o.trigger.price)]);

// Catches: a stop whose answer was lost and that is sent a second time, or given up while it stands; and one that can't be taken off.
it('is found by what it is after a lost answer, moves with the price, and is taken off by its number', async () => {
  kit.wire = 'answer lost';
  const { actionKey, prepared } = await kit.prepare(door, follows('stop:unnamed:one'), { as: kit.wallet });
  const signature = await kit.sign(prepared, kit.wallet);
  expect((await door.submit(kit.principal, actionKey, signature)).outcome.definite).toBe(false);
  kit.wire = 'through';
  expect(await door.settleUnanswered(kit.principal, actionKey)).toEqual({ state: 'accepted', detail: null });
  await door.submit(kit.principal, actionKey, signature);
  expect([kit.sends, await standing()]).toEqual([1, [[null, '2940']]]);

  kit.sim.setMark('ETH-PERP', a('3100'));
  kit.sim.setMark('ETH-PERP', a('3050'));
  expect(await standing()).toEqual([[null, '3038']]);

  const [stop] = (await kit.sim.openOrders(kit.account)).value;
  const off = { kind: 'cancel_orders' as const, orders: [{ symbol: 'ETH-PERP', venueClientOrderId: stop!.venueOrderId! }] };
  const signer = { role: 'agent' as const, address: kit.agent.address.toLowerCase() };
  const taken = await door.prepare(kit.principal, {
    owner: kit.owner,
    signer,
    intent: off,
    actionKey: 'cancel:unnamed:one',
    removesStop: true,
  });
  expect((await door.submit(kit.principal, taken.actionKey, await kit.sign(taken.prepared))).outcome).toMatchObject({ accepted: true });
  expect(await standing()).toEqual([]);
});
