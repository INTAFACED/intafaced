import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';

/**
 * External: Hyperliquid's own test network, 24 Dec 2026: orders 67747508926 and 67747510601 rested side by side with one client id,
 * because the second was signed afresh. The tests of this folder that send again run on an exchange that does the same.
 */
describe('the test exchange and one client id signed twice', () => {
  let kit: TestVenueDoor;
  beforeEach(async () => {
    kit = await TestVenueDoor.start();
  });
  afterEach(() => kit.stop());
  const resting = async () => (await kit.sim.openOrders(kit.account)).value;

  // Catches: a test exchange that gives back the first order, so that an order our service sends twice stays unseen in every test.
  it('places a second order, and both can be taken off', async () => {
    await kit.onVenue(ethPerp('order:test:same-id'));
    const [first] = await resting();
    await kit.onVenue(ethPerp('order:test:same-id'));
    const both = await resting();
    expect(both.map((one) => one.venueClientOrderId)).toEqual([first!.venueClientOrderId, first!.venueClientOrderId]);
    expect(new Set(both.map((one) => one.venueOrderId)).size).toBe(2);
    await kit.onVenue({
      kind: 'cancel_orders',
      orders: both.map((one) => ({ symbol: one.symbol, venueClientOrderId: one.venueOrderId! })),
    });
    // as on Hyperliquid, the first read after a cancel can still show the order
    await resting();
    expect(await resting()).toEqual([]);
  });

  it('gives back the first one where a test asks for an exchange that compares ids', async () => {
    kit.sim.switches.mergesSameId = true;
    await kit.onVenue(ethPerp('order:test:same-id'));
    await kit.onVenue(ethPerp('order:test:same-id'));
    expect(await resting()).toHaveLength(1);
  });
});
