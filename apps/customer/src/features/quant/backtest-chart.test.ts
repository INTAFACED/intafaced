import { describe, expect, it } from 'vitest';
import { tradesCsv } from './backtest-chart';

const at = (minute: number) => new Date(Date.UTC(2026, 9, 20, 0, minute)).toISOString();
const trade = (minute: number, side: 'buy' | 'sell', price: string) => ({
  ts: at(minute),
  side,
  reason: 'signal' as const,
  qty: '1',
  barPrice: price,
  price,
  fee: '0.1',
  slippage: '0',
});


describe('backtest trades CSV', () => {
  it('writes one row per fill with its side and the strategy it came from, and neutralises a cell a spreadsheet would run', () => {
    const csv = tradesCsv(
      { trades: [trade(1, 'buy', '100'), { ...trade(2, 'sell', '99'), reason: '=HYPERLINK("x")' as 'signal' }] },
      'TEST cross',
    );
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('time_utc,side,reason,quantity,bar_price,fill_price,fee,slippage,strategy');
    expect(lines[1]).toBe(`${at(1)},buy,signal,1,100,100,0.1,0,TEST cross`);
    expect(lines[2]).toBe(`${at(2)},sell,"'=HYPERLINK(""x"")",1,99,99,0.1,0,TEST cross`);
  });

  it("neutralises the person's own strategy name when a spreadsheet would run it, and leaves a gone strategy blank", () => {
    const named = tradesCsv({ trades: [trade(1, 'buy', '100')] }, '=1+1 TEST');
    expect(named.trimEnd().split('\r\n')[1]).toBe(`${at(1)},buy,signal,1,100,100,0.1,0,'=1+1 TEST`);
    const gone = tradesCsv({ trades: [trade(1, 'buy', '100')] }, '');
    expect(gone.trimEnd().split('\r\n')[1]).toBe(`${at(1)},buy,signal,1,100,100,0.1,0,`);
  });
});
