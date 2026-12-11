import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { TradeService, type PlaceOrderInput } from '../spot/trade-service.js';
import { StubPerks, principalFor } from '../spot/testing.js';
import { SYSTEM_OVERLOAD } from './overload.js';

/*
 * The order-door overload switch, as a property (the defect class daily-limit-bypass): whatever door an order comes
 * through (a direct place, a copy mirror, a grid level), whatever its market, side, type, size and price, while
 * TRADE_ORDER_OVERLOAD is exactly "true" an order that adds risk is refused with trade.system_overload before the
 * service touches its database, ledger or matching engine; a reduce-only or close-position order, or any order with
 * the switch off, is never refused for the overload.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const PAST_DOOR = 'past the overload door: a dependency was touched';

/** A dependency that records any touch and stops the place there. */
function recording(touched: string[], name: string): never {
  const fail = (path: string) => {
    touched.push(path);
    throw new Error(PAST_DOOR);
  };
  return new Proxy(function () {}, {
    apply: () => fail(name),
    get: (_t, key) => (key === 'then' ? undefined : (..._args: unknown[]) => fail(`${name}.${String(key)}`)),
  }) as never;
}

const DOORS = ['a direct place', 'a copy mirror', 'a grid level'] as const;
type Door = (typeof DOORS)[number];

const order = fc.record({
  door: fc.constantFrom(...DOORS),
  symbol: fc.constantFrom('BTC/USDT', 'ETH/USDT', 'SOL/USDC', 'BTC-PERP'),
  side: fc.constantFrom('buy' as const, 'sell' as const),
  type: fc.constantFrom('limit' as const, 'market' as const),
  qty: fc.integer({ min: 1, max: 1_000_000 }),
  price: fc.integer({ min: 1, max: 10_000_000 }),
  reduceOnly: fc.constantFrom(undefined, false, true),
  closePosition: fc.constantFrom(undefined, false, true),
  followOrBot: fc.string({ minLength: 1, maxLength: 12 }),
  switchValue: fc.oneof(
    { weight: 3, arbitrary: fc.constant('true') },
    { weight: 1, arbitrary: fc.constantFrom(undefined, '', 'false', '1', 'TRUE', ' true', 'yes') },
  ),
});

describe('the overload switch, on every order door', () => {
  // Catches: a new order door (a copy mirror, a grid level, a future bot kind) that calls the inner place directly and
  // so skips a refusal wired only around the public place: types and lint pass, and an example test that places through
  // the public door alone stays green while mirrors and grid levels add new risk with the switch on.
  it('refuses new risk through any door while the switch is on, before anything is touched, and never refuses a reduce or close', async () => {
    const prev = process.env.TRADE_ORDER_OVERLOAD;
    const principal = principalFor(USER);
    try {
      await fc.assert(
        fc.asyncProperty(order, async (o) => {
          const touched: string[] = [];
          const trade = new TradeService(
            recording(touched, 'sql'),
            recording(touched, 'ledger'),
            recording(touched, 'matching'),
            new StubPerks(),
            new MemoryEventBus('svc-trade'),
          );
          if (o.switchValue === undefined) delete process.env.TRADE_ORDER_OVERLOAD;
          else process.env.TRADE_ORDER_OVERLOAD = o.switchValue;
          const input = {
            symbol: o.symbol,
            side: o.side,
            type: o.type,
            qty: parseAmount(String(o.qty)),
            ...(o.type === 'limit' ? { price: parseAmount(String(o.price)) } : {}),
            ...(o.reduceOnly === undefined ? {} : { reduceOnly: o.reduceOnly }),
            ...(o.closePosition === undefined ? {} : { closePosition: o.closePosition }),
          } as PlaceOrderInput;
          const place: Record<Door, () => Promise<unknown>> = {
            'a direct place': () => trade.placeOrder(principal, input),
            'a copy mirror': () => trade.placeCopyMirror(principal, input, o.followOrBot),
            'a grid level': () => trade.placeGridLevel(principal, input, o.followOrBot),
          };
          const refusal = await place[o.door]().then(
            () => null,
            (e: unknown) => e as { code?: unknown; message?: unknown },
          );
          const newRisk = o.reduceOnly !== true && o.closePosition !== true;
          if (o.switchValue === 'true' && newRisk) {
            expect(refusal?.code, `${o.door} with the switch on`).toBe(SYSTEM_OVERLOAD);
            expect(touched, `${o.door} touched a dependency before the overload refusal`).toEqual([]);
          } else {
            expect(refusal?.code, `${o.door} refused for the overload`).not.toBe(SYSTEM_OVERLOAD);
          }
        }),
        { numRuns: 200, includeErrorInReport: true },
      );
    } finally {
      if (prev === undefined) delete process.env.TRADE_ORDER_OVERLOAD;
      else process.env.TRADE_ORDER_OVERLOAD = prev;
    }
  });
});
