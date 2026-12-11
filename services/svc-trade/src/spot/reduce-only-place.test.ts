import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { type PlaceOrderInput } from './trade-service.js';
import { bindReduceOnly } from './reduce-only-place.js';
import { carryPlacementBody } from './placement-extras.js';
import { bindBracket, readBracketFromBody } from './bracket-place.js';
import { bindOco, readOcoFromBody } from './oco-place.js';


describe('a request carries its bracket and OCO legs to the order', () => {
  it('a bracket body restores its legs through bindBracket and is not also read as an OCO', () => {
    const body: Record<string, unknown> = {
      bracket: true,
      takeProfit: '110',
      stopLoss: '90',
      clientOrderId: 'brkt-hitch',
      symbol: 'BTC/USDT',
      side: 'buy',
      type: 'limit',
      amount: '1',
      price: '100',
    };
    const carried = carryPlacementBody({ clientOrderId: 'brkt-hitch', side: 'buy', type: 'limit', qty: amt('1') } as PlaceOrderInput, body);
    const bound = bindBracket(carried);
    expect(bound.bracket).toBe(true);
    expect(bound.takeProfit).toEqual({ stopPrice: '110' });
    expect(bound.stopLoss).toEqual({ stopPrice: '90' });
    expect(readOcoFromBody(body)).toBeNull();
    expect(bindOco(carried).oco).toBeUndefined();
  });

  it('refuses IEEE 0.1 on a bracket body instead of placing GTC', () => {
    const body: Record<string, unknown> = { bracket: true, takeProfit: 0.1, stopLoss: '90', clientOrderId: 'brkt-hitch-ieee' };
    expect(() => readBracketFromBody(body)).toThrow(expect.objectContaining({ code: 'trade.ieee_money' }));
    expect(body.bracket).toBe(true);
  });

  it('an OCO body restores its legs through bindOco', () => {
    const body: Record<string, unknown> = { oco: true, takeProfit: '110', stopLoss: '90', clientOrderId: 'oco-hitch' };
    expect(readBracketFromBody(body)).toBeNull();
    const bound = bindOco(
      carryPlacementBody({ clientOrderId: 'oco-hitch', side: 'sell', type: 'limit', qty: amt('1') } as PlaceOrderInput, body),
    );
    expect(bound.oco).toBe(true);
    expect(bound.takeProfit).toEqual({ stopPrice: '110' });
  });

  it('a reduce-only body reaches bindReduceOnly and nothing else does', () => {
    const input = { clientOrderId: 'ro-1', side: 'sell', type: 'limit', qty: amt('1') } as PlaceOrderInput;
    expect(bindReduceOnly(carryPlacementBody(input, { reduceOnly: true, clientOrderId: 'ro-1' })).reduceOnly).toBe(true);
    expect(bindReduceOnly(carryPlacementBody(input, { clientOrderId: 'ro-1' })).reduceOnly).toBeUndefined();
    expect(bindReduceOnly(input).reduceOnly).toBeUndefined();
  });
});





