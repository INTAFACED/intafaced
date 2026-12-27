/**
 * The venue has many servers. One can lag by seconds or stand still for minutes, so an older answer can come after a newer one.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { throughout, until } from '@intafaced/feature-test-kit';
import { World } from '../support/world.js';

let world: World;
afterEach(() => world?.close());
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders', 'userFillsByTime', 'userFills'];

describe('3. an order is never called gone, or open again, because of an old answer', () => {
  // Catches: an old answer of the exchange opens a finished order again; the ordinary tests never have a server that answers from before
  // the end of an order.
  it('a status from before the end does not open a finished order again', async () => {
    world = await World.open();
    const { member } = await world.desk();
    const resting = await member.trade('resting', { tif: 'Gtc', limitPrice: '49000' });
    const before = await world.venueTime();
    await until('a later moment at the exchange', world.venueTime, (now) => now > before);
    // Its trades stay out of sight, so it is asked about again and again.
    await world.set({ old: { types: ['userFillsByTime', 'userFills'], standsAt: before } });
    await world.fill(resting.venueOrderId, '0.02');
    await until(
      'the end of it',
      () => member.order(resting.id),
      (o) => o.state === 'filled',
    );
    await world.set({ old: { types: LISTS, standsAt: before } });
    const seen = await throughout(1_500, () => member.order(resting.id));
    expect(new Set(seen.map((o) => o.state))).toEqual(new Set(['filled']));
  });
});
