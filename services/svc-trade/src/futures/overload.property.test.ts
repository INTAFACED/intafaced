import { afterEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { TradeService, type PlaceOrderInput } from '../spot/trade-service.js';
import { StubPerks, principalFor } from '../spot/testing.js';
import { SYSTEM_OVERLOAD } from './overload.js';

/*
 * The operator's overload switch, as a property (the defect class daily-limit-bypass): while TRADE_ORDER_OVERLOAD is
 * exactly "true", every way an order reaches the book (a direct place, a copy mirror, a grid level) refuses new risk
 * with trade.system_overload before any dependency is read or held, and a reduce-only or close-position order still
 * passes the switch. With the switch off or set to anything else, the switch refuses nothing.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const PAST_DOOR = 'past the overload door: a dependency was touched';

/** A dependency that records each touch and throws, so a refusal is shown to come before anything is read or held. */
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

type Path = 'direct' | 'copy' | 'grid';

const place = (trade: TradeService, path: Path, input: PlaceOrderInput): Promise<unknown> => {
  const principal = principalFor(USER);
  if (path === 'copy') return trade.placeCopyMirror(principal, input, 'follow-1');
  if (path === 'grid') return trade.placeGridLevel(principal, input, 'bot-1');
  return trade.placeOrder(principal, input);
};

const outcome = async (run: () => Promise<unknown>): Promise<{ readonly code?: unknown; readonly message?: unknown }> => {
  try {
    await run();
    return {};
  } catch (error) {
    return error as { code?: unknown; message?: unknown };
  }
};

const order = fc.record({
  symbol: fc.constantFrom('BTC/USDT', 'ETH/USDT', 'SOL/USDT'),
  side: fc.constantFrom('buy' as const, 'sell' as const),
  type: fc.constantFrom('limit' as const, 'market' as const),
  qty: fc.integer({ min: 1, max: 1_000_000 }),
  price: fc.integer({ min: 1, max: 1_000_000 }),
});

/** How the order stands on risk: new risk (each flag absent or false), reduce-only, or close-position. */
const risk = fc.constantFrom(
  { reduceOnly: undefined, closePosition: undefined },
  { reduceOnly: false, closePosition: undefined },
  { reduceOnly: undefined, closePosition: false },
  { reduceOnly: false, closePosition: false },
  { reduceOnly: true, closePosition: undefined },
  { reduceOnly: undefined, closePosition: true },
);

const switchValue = fc.constantFrom('true', 'true', 'true', undefined, 'false', '1', 'TRUE', ' true', '');

describe('the overload switch binds every order path (daily-limit-bypass, #8845)', () => {
  const prev = process.env.TRADE_ORDER_OVERLOAD;
  afterEach(() => {
    if (prev === undefined) delete process.env.TRADE_ORDER_OVERLOAD;
    else process.env.TRADE_ORDER_OVERLOAD = prev;
  });

  // Catches: a cap enforced on the public placeOrder only, so the other order paths (copy mirror, grid level) that
  // reach the inner place directly skip it. An example test of a direct place passes; only drawing the path, the switch
  // value and the order's risk flags together shows that every path refuses new risk and admits a closing order.
  it('with the switch exactly "true", new risk is refused on every path before any dependency is touched; a reducing order passes (daily-limit-bypass, #8845)', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<Path>('direct', 'copy', 'grid'), order, risk, switchValue, async (path, o, flags, value) => {
        if (value === undefined) delete process.env.TRADE_ORDER_OVERLOAD;
        else process.env.TRADE_ORDER_OVERLOAD = value;
        const touched: string[] = [];
        const trade = new TradeService(
          recording(touched, 'sql'),
          recording(touched, 'ledger'),
          recording(touched, 'matching'),
          new StubPerks(),
          new MemoryEventBus('svc-trade'),
        );
        const input = {
          symbol: o.symbol,
          side: o.side,
          type: o.type,
          qty: parseAmount(String(o.qty)),
          ...(o.type === 'limit' ? { price: parseAmount(String(o.price)) } : {}),
          ...(flags.reduceOnly === undefined ? {} : { reduceOnly: flags.reduceOnly }),
          ...(flags.closePosition === undefined ? {} : { closePosition: flags.closePosition }),
        } as PlaceOrderInput;
        const result = await outcome(() => place(trade, path, input));
        const reducing = flags.reduceOnly === true || flags.closePosition === true;
        if (value === 'true' && !reducing) {
          expect(result.code).toBe(SYSTEM_OVERLOAD);
          expect(touched).toEqual([]);
        } else {
          expect(result.code).not.toBe(SYSTEM_OVERLOAD);
        }
      }),
      { numRuns: 150, includeErrorInReport: true },
    );
  });
});
