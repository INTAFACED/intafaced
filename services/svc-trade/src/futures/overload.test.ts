import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { partial } from '@intafaced/service-kit/testing';
import { TradeService, type PlaceOrderInput } from '../spot/trade-service.js';
import type { MatchingClient } from '../spot/matching-client.js';
import { StubPerks, principalFor } from '../spot/testing.js';
import type { Sql } from 'postgres';
import { PositionService } from '../controls/test-admission.js';
import { MatchedFuturesOrders, type MatchedOrdersDeps } from './matched-orders.js';
import { createReverseService } from './reverse.js';
import { SYSTEM_OVERLOAD, openOrderDoor, riskPass, type RiskPass } from './overload.js';
import type { TradeLedger } from '../trade-ledger.js';

const USER = '11111111-1111-4111-8111-111111111111';
const PAST_DOOR = 'past the overload door: a dependency was touched';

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

describe('TRD-0324 overload binds every order kind', () => {
  let touched: string[];
  let trade: TradeService;
  const prev = process.env.TRADE_ORDER_OVERLOAD;
  const principal = principalFor(USER);
  const increasing = {
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    qty: parseAmount('1'),
    price: parseAmount('100'),
  } as PlaceOrderInput;

  beforeEach(() => {
    touched = [];
    trade = new TradeService(
      recording(touched, 'sql'),
      recording(touched, 'ledger') as TradeLedger,
      recording(touched, 'matching') as MatchingClient,
      new StubPerks(),
      new MemoryEventBus('svc-trade'),
    );
  });
  afterEach(() => {
    if (prev === undefined) delete process.env.TRADE_ORDER_OVERLOAD;
    else process.env.TRADE_ORDER_OVERLOAD = prev;
  });

  const kinds: ReadonlyArray<[string, (input: PlaceOrderInput) => Promise<unknown>]> = [
    ['a direct place', (input) => trade.placeOrder(principal, input)],
    ['a copy mirror', (input) => trade.placeCopyMirror(principal, input, 'follow-1')],
    ['a grid level', (input) => trade.placeGridLevel(principal, input, 'bot-1')],
  ];

  for (const [name, place] of kinds) {
    it(`${name} is refused with trade.system_overload while the switch is on, before anything is read or held`, async () => {
      process.env.TRADE_ORDER_OVERLOAD = 'true';
      await expect(place(increasing)).rejects.toMatchObject({ code: SYSTEM_OVERLOAD });
      expect(touched).toEqual([]);
    });

    it(`${name} that is reduce-only or close-position passes the overload door`, async () => {
      process.env.TRADE_ORDER_OVERLOAD = 'true';
      await expect(place({ ...increasing, side: 'sell', reduceOnly: true } as PlaceOrderInput)).rejects.toThrow(PAST_DOOR);
      await expect(place({ ...increasing, closePosition: true } as PlaceOrderInput)).rejects.toThrow(PAST_DOOR);
      expect(touched.length).toBeGreaterThan(0);
    });

    it(`${name} passes the overload door with the switch unset`, async () => {
      delete process.env.TRADE_ORDER_OVERLOAD;
      await expect(place(increasing)).rejects.toThrow(PAST_DOOR);
    });
  }

  // Catches: a futures open that never asked the overload switch, so it added risk while the desk said new orders are paused.
  describe('a futures open', () => {
    const market = {
      id: 'm1',
      symbol: 'BTC-PERP',
      kind: 'futures',
      status: 'active',
      base_asset: 'BTC',
      lot_size: null,
      quote_asset: 'USDT',
      futures_contract_style: 'perpetual',
      futures_expiry_at: null,
      futures_settlement_fixing: null,
    };
    const position = { id: 'p1', market_id: 'm1', side: 'long', size: '1', leverage: '2', status: 'open' };
    const rows: unknown = async (strings: TemplateStringsArray) => {
      const text = strings.join('');
      if (text.includes('FROM trade.markets')) return [market];
      return text.includes('FROM trade.positions') ? [position] : [];
    };
    const sql = rows as Sql;
    const order = { userId: USER, symbol: 'BTC-PERP', leverage: parseAmount('2') };
    const opens: ReadonlyArray<[string, () => Promise<unknown>]> = [
      [
        'through the matching engine',
        () =>
          new MatchedFuturesOrders(partial<MatchedOrdersDeps>({ sql, enabled: true, emailProof: recording(touched, 'email') })).place(
            principal,
            {
              ...order,
              side: 'buy',
              type: 'limit',
              qty: parseAmount('1'),
              limitPrice: parseAmount('100'),
              clientOrderId: 'overload-1',
            },
          ),
      ],
      [
        'at the mark',
        () =>
          new PositionService(
            sql,
            recording(touched, 'ledger') as never,
            { profitSource: recording(touched, 'profit'), emailProof: recording(touched, 'email') } as never,
          ).open({ ...order, side: 'long', size: parseAmount('1'), clientOpenId: 'overload-2' }),
      ],
    ];
    it.each(opens)('%s is refused while the switch is on, and goes on to its next check with it off', async (_name, open) => {
      process.env.TRADE_ORDER_OVERLOAD = 'true';
      await expect(open()).rejects.toMatchObject({ code: SYSTEM_OVERLOAD, status: 400 });
      expect(touched).toEqual([]);
      delete process.env.TRADE_ORDER_OVERLOAD;
      await expect(open()).rejects.toThrow(PAST_DOOR);
    });

    it('a reduce-only futures order passes the door, and a reverse is refused before its closing leg is sent', async () => {
      process.env.TRADE_ORDER_OVERLOAD = 'true';
      const book = new MatchedFuturesOrders(partial<MatchedOrdersDeps>({ sql, enabled: true, priceBand: null, now: () => new Date() }));
      await expect(
        book.place(principal, {
          ...order,
          side: 'sell',
          type: 'market',
          qty: parseAmount('1'),
          reduceOnly: true,
          clientOrderId: 'overload-3',
        }),
      ).rejects.toMatchObject({ code: 'trade.futures_price_band_unset' });
      const reverse = createReverseService({ sql, place: recording(touched, 'place') });
      await expect(reverse.reverse(principal, { positionId: 'p1', clientRequestId: 'overload-4' })).rejects.toMatchObject({
        code: SYSTEM_OVERLOAD,
        status: 400,
      });
      expect(touched).toEqual([]);
    });
  });

  it('a path that skipped the door or the order limits has no pass to be admitted with', () => {
    const door = openOrderDoor({}, undefined, {});
    // @ts-expect-error a pass names the checks behind it
    const forged: RiskPass = { kind: 'order.place' };
    // @ts-expect-error an order that adds risk names the limits it was checked against
    const unchecked = riskPass('order.place', { door });
    expect([forged.kind, unchecked.kind]).toEqual(['order.place', 'order.place']);
  });

  it('only the exact value "true" turns the switch on', () => {
    expect(() => openOrderDoor({}, undefined, { TRADE_ORDER_OVERLOAD: '1' })).not.toThrow();
    expect(() => openOrderDoor({}, undefined, { TRADE_ORDER_OVERLOAD: 'TRUE' })).not.toThrow();
    expect(() => openOrderDoor({}, undefined, { TRADE_ORDER_OVERLOAD: 'true' })).toThrow(
      expect.objectContaining({ code: SYSTEM_OVERLOAD }),
    );
  });
});
