import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { VenueIntent } from '@intafaced/venue-contracts';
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
  const send = async (intent: VenueIntent) => {
    const prepared = await kit.sim.prepare(kit.account, { role: 'owner', address: kit.owner }, intent);
    return kit.sim.submit(prepared, await kit.sign(prepared, kit.wallet));
  };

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

  // Catches: applyReplace bypassing mergesSameId: false via raw state.orders.get(newId) or placing a second order when replacing an already-canceled order under a fresh nonce (project-state#5640); types, schemas, lint and place_order tests miss replace_order.
  it('refuses a second replace under a fresh nonce with order_final and leaves one replacement order', async () => {
    await kit.onVenue(ethPerp('order:test:replace-orig', { price: parseAmount('1900') }));
    const [orig] = await resting();
    const replace: VenueIntent = {
      kind: 'replace_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: orig!.venueClientOrderId!,
      order: ethPerp('order:test:replace-new', { price: parseAmount('1910') }),
    };
    const first = await send(replace);
    expect(first.definite && first.accepted).toBe(true);
    const second = await send(replace);
    expect(second).toMatchObject({ definite: true, accepted: false, refusal: { code: 'order_final' } });
    const open = await resting();
    expect(open).toHaveLength(1);
    expect(open[0]!.price).toBe(parseAmount('1910'));
  });

  // Catches: applyReplace silently merging via raw state.orders.get(newId) when two live orders are replaced with the same replacement client id under mergesSameId: false (project-state#5640); types, schemas, lint and place_order tests miss replace_order.
  it('places a second replacement when another live order is replaced with an already-used client id', async () => {
    await kit.onVenue(ethPerp('order:test:replace-live-1', { price: parseAmount('1900') }));
    await kit.onVenue(ethPerp('order:test:replace-live-2', { price: parseAmount('1905') }));
    const [first, second] = await resting();
    const r1 = await send({
      kind: 'replace_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: first!.venueClientOrderId!,
      order: ethPerp('order:test:replace-shared', { price: parseAmount('1910') }),
    });
    const r2 = await send({
      kind: 'replace_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: second!.venueClientOrderId!,
      order: ethPerp('order:test:replace-shared', { price: parseAmount('1920') }),
    });
    expect(r1.definite && r1.accepted).toBe(true);
    expect(r2.definite && r2.accepted).toBe(true);
    const open = await resting();
    expect(open).toHaveLength(2);
    expect(new Set(open.map((one) => one.venueOrderId)).size).toBe(2);
    expect(open.map((one) => one.venueClientOrderId)).toEqual([open[0]!.venueClientOrderId, open[0]!.venueClientOrderId]);
  });

  it('gives back the first one where a test asks for an exchange that compares ids', async () => {
    kit.sim.switches.mergesSameId = true;
    await kit.onVenue(ethPerp('order:test:same-id'));
    await kit.onVenue(ethPerp('order:test:same-id'));
    expect(await resting()).toHaveLength(1);
    const [orig] = await resting();
    const replace: VenueIntent = {
      kind: 'replace_order',
      symbol: 'ETH-PERP',
      venueClientOrderId: orig!.venueClientOrderId!,
      order: ethPerp('order:test:same-id-replace', { price: parseAmount('1910') }),
    };
    const first = await send(replace);
    const second = await send(replace);
    expect(first.definite && first.accepted).toBe(true);
    expect(second.definite && second.accepted).toBe(true);
    expect(await resting()).toHaveLength(1);
  });
});
