import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { PlaceUserOrderIntent, UserVenue, VenueIntent } from '@intafaced/venue-contracts';
import { ethPerp, TestVenueDoor } from './test-venue-door.testkit.js';
import type { UserVenueDoor } from './user-venue-door.js';
import { inOrderLane, requestLane } from './venue-lane.js';

const a = parseAmount;
let kit: TestVenueDoor;
let door: UserVenueDoor;
const asked = new Set<string>();
beforeEach(async () => {
  asked.clear();
  kit = await TestVenueDoor.start();
  kit.sim.setMark('ETH-PERP', a('3000'));
  const connect = async (): Promise<UserVenue> =>
    new Proxy(await kit.connect(), {
      get: (target, prop) => {
        const value: unknown = Reflect.get(target, prop);
        if (typeof value !== 'function') return value;
        return (...args: unknown[]) => {
          if (['prepare', 'submit', 'positions', 'openOrders', 'orderByClientId'].includes(String(prop))) asked.add(String(requestLane()));
          return Reflect.apply(value, target, args) as unknown;
        };
      },
    });
  door = kit.door({ connect });
});
afterEach(() => kit.stop());

// Catches: somebody who wants out and waits behind everybody who wants in, because the exchange's limit for a minute is counted for both alike.
it('a close, a stop and a cancel ask the exchange in the room kept for them, and an order that opens something does not', async () => {
  const lanesOf = async (intent: VenueIntent) => {
    asked.clear();
    await inOrderLane(() => kit.send(door, intent));
    return [...asked];
  };
  const market = (key: string, over: Partial<PlaceUserOrderIntent>) =>
    ethPerp(key, { type: 'market', timeInForce: 'IOC', price: a('3010'), ...over });
  const out = { side: 'sell', reduceOnly: true, price: a('2990') } as const;
  const stop = { ...out, price: a('2565'), trigger: { price: a('2850'), source: 'mark', role: 'stop_loss' } } as const;
  expect(await lanesOf(market('order:lane:in', {}))).toEqual(['order']);
  expect(await lanesOf(ethPerp('order:lane:rests'))).toEqual(['order']);
  expect(await lanesOf(market('stop:lane:guard', stop))).toEqual(['exit']);
  expect(await lanesOf({ kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'order:lane:rests' })).toEqual(['exit']);
  expect(await lanesOf(market('close:lane:out', out))).toEqual(['exit']);
  expect(await kit.positions()).toEqual([]);
});
