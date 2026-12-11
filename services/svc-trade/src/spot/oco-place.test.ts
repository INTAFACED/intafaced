import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { type PlaceOrderInput } from './trade-service.js';
import { bindOco, readOcoFromBody } from './oco-place.js';
import { carryPlacementBody } from './placement-extras.js';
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

describe('oco stash — IEEE and clientOrderId', () => {
  it('refuses a JSON number stopPrice — IEEE 0.1 is not a decimal string', () => {
    const err = thrownTrade(() => readOcoFromBody({ oco: true, takeProfit: 0.1, stopLoss: '90', clientOrderId: 'oco-ieee' }));
    expect(err.code).toBe('trade.ieee_money');
    expect(err.message).toMatch(/JSON number/);
  });

  it('refuses a JSON number nested stopPrice', () => {
    const err = thrownTrade(() =>
      readOcoFromBody({
        oco: true,
        takeProfit: { stopPrice: 0.1 },
        stopLoss: { stopPrice: '90' },
        clientOrderId: 'oco-ieee-nested',
      }),
    );
    expect(err.code).toBe('trade.ieee_money');
  });

  it('refuses OCO when clientOrderId is missing — does not strip-and-place', () => {
    const rec: Record<string, unknown> = { oco: true, takeProfit: '110', stopLoss: '90' };
    const err = thrownTrade(() => readOcoFromBody(rec));
    expect(err.code).toBe('trade.client_order_id_required');
    expect(rec.oco).toBe(true);
    expect(rec.takeProfit).toBe('110');
    expect(rec.stopLoss).toBe('90');
  });

  it('carries a decimal-string 0.1 and bindOco restores it', () => {
    const bound = bindOco(
      carryPlacementBody({ clientOrderId: 'oco-str-01', side: 'sell', type: 'limit', qty: amt('1') } as PlaceOrderInput, {
        oco: true,
        takeProfit: '0.1',
        stopLoss: '90',
        clientOrderId: 'oco-str-01',
      }),
    );
    expect(bound.oco).toBe(true);
    expect(bound.takeProfit).toEqual({ stopPrice: '0.1' });
    expect(bound.stopLoss).toEqual({ stopPrice: '90' });
  });
});




