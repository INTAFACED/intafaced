import { afterEach, beforeEach, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type UserVenue, type VenueIntent } from '@intafaced/venue-contracts';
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

// Catches: a press on Close right after fast orders, declined because charts and lists had used up what the exchange answers in a minute, with words
// that say nothing of it. Nor may the app wait and send by itself what was pressed up to a minute before (#23141).
it('a close still goes out after charts and lists have used up the minute, and another order hears when to try again', async () => {
  await inOrderLane(() => kit.send(door, ethPerp('order:minute:in', { type: 'market', timeInForce: 'IOC', price: a('3010') })));
  const venue = await kit.connect();
  kit.sim.switches.weightBudgetPerMinute = 2_000;
  const history = async () => {
    for (let i = 0; i < 200; i += 1) await venue.candles?.('ETH-PERP', '1m', 1);
  };
  const said = /^The exchange answers no more requests from here this minute\. Try again in \d+ s\.$/;
  const refusal = await history().catch((err: unknown) => (err instanceof VenueRefusalError ? err.refusal : err));
  expect(refusal).toMatchObject({ code: 'venue_down', detail: expect.stringMatching(said) });
  expect(refusal).not.toHaveProperty('retryAfterSeconds');
  const close = { type: 'market', timeInForce: 'IOC', side: 'sell', reduceOnly: true, price: a('2990') } as const;
  await kit.send(door, ethPerp('close:minute:out', close));
  expect(await kit.positions()).toEqual([]);
});

// Catches: who may act asked some twenty times per order, which used up the exchange's minute (#23141), and a permission still shown after it was taken back.
it('asks once who may act for several orders, and again once that changed, for a press that needs it now and for our own jobs', async () => {
  let asks = 0;
  const venue = await kit.connect((path) => void (asks += path === '/agents' ? 1 : 0));
  const agents = async (now?: boolean) => (await venue.agents(kit.account, now)).value.length;
  const asksFor = async (act: () => Promise<unknown>) => {
    const before = asks;
    await act();
    return asks - before;
  };
  const send = async (intent: VenueIntent, as: 'agent' | 'owner') => {
    const signer = { role: as, address: as === 'agent' ? kit.agent.address.toLowerCase() : kit.owner } as const;
    const prepared = await venue.prepare(kit.account, signer, intent);
    const sent = await venue.submit(prepared, await kit.sign(prepared, as === 'agent' ? kit.agent : kit.wallet));
    expect(sent).toMatchObject({ definite: true, accepted: true });
  };
  await inOrderLane(async () => {
    expect(await asksFor(() => agents())).toBe(1);
    await send(ethPerp('order:who:in'), 'agent');
    expect(await asksFor(() => agents())).toBe(0);
    expect(await asksFor(() => agents(true))).toBe(1);
    expect(await agents()).toBe(1);
    await send({ kind: 'revoke_agent', agentAddress: kit.agent.address.toLowerCase() }, 'owner');
    expect(await agents()).toBe(0);
  });
  expect(await asksFor(() => agents())).toBe(1);
  kit.setClock(kit.clock + 10_000);
  expect(await asksFor(() => inOrderLane(() => agents()))).toBe(1);
});
