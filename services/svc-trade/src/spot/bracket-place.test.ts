import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { type PlaceOrderInput } from './trade-service.js';
import { carryPlacementBody } from './placement-extras.js';
import { bindBracket, readBracketFromBody } from './bracket-place.js';
import { TradeError } from './types.js';


function thrownTrade(fn: () => void): TradeError {
  try {
    fn();
  } catch (err) {
    if (err instanceof TradeError) return err;
    throw err;
  }
  throw new Error('expected TradeError');
}

describe('bracket place helpers', () => {

  it('refuses a JSON number stopPrice — IEEE 0.1 is not a decimal string', () => {
    const err = thrownTrade(() => readBracketFromBody({ bracket: true, takeProfit: 0.1, stopLoss: '90', clientOrderId: 'brkt-ieee' }));
    expect(err.code).toBe('trade.ieee_money');
    expect(err.message).toMatch(/JSON number/);
  });

  it('refuses a JSON number nested stopPrice', () => {
    const err = thrownTrade(() =>
      readBracketFromBody({
        bracket: true,
        takeProfit: { stopPrice: 0.1 },
        stopLoss: { stopPrice: '90' },
        clientOrderId: 'brkt-ieee-nested',
      }),
    );
    expect(err.code).toBe('trade.ieee_money');
  });

  it('refuses bracket when clientOrderId is missing — does not strip-and-place', () => {
    const rec: Record<string, unknown> = { bracket: true, takeProfit: '110', stopLoss: '90' };
    const err = thrownTrade(() => readBracketFromBody(rec));
    expect(err.code).toBe('trade.client_order_id_required');
    expect(rec.bracket).toBe(true);
    expect(rec.takeProfit).toBe('110');
    expect(rec.stopLoss).toBe('90');
  });

  it('carries a decimal-string 0.1 and bindBracket restores it', () => {
    const bound = bindBracket(
      carryPlacementBody({ clientOrderId: 'brkt-str-01', side: 'buy', type: 'limit', qty: amt('1') } as PlaceOrderInput, {
        bracket: true,
        takeProfit: '0.1',
        stopLoss: '90',
        clientOrderId: 'brkt-str-01',
      }),
    );
    expect(bound.bracket).toBe(true);
    expect(bound.takeProfit).toEqual({ stopPrice: '0.1' });
    expect(bound.stopLoss).toEqual({ stopPrice: '90' });
  });


});





