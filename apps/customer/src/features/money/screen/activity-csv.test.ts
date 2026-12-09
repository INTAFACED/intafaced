import { describe, expect, it } from 'vitest';
import { sourceCsv, sourceCsvCount } from './activity-csv';
import { venueLines } from './activity-sources';
import type { SourceLine } from './activity-sources';

const rowsOf = (csv: string) => {
  expect(csv.startsWith('﻿')).toBe(true);
  return csv.slice(1).replace(/\r\n$/, '').split('\r\n');
};

const SOURCE_HEAD =
  'Date (UTC),Activity,Source,Direction,Asset,Amount,Status,Reference,Market,Side,Price,Size,Venue fee,Builder fee,Fee asset,Realised PnL';

describe('the launch model activity file', () => {
  const line = (over: Partial<SourceLine>): SourceLine =>
    ({
      id: 'venue:f-1',
      source: 'venue',
      sourceName: 'Your venue account, TEST',
      kind: 'trade',
      direction: 'out',
      asset: 'BTC',
      amount: '0.0005',
      at: '2026-11-30T10:00:00.000Z',
      ref: 'f-1',
      state: 'completed',
      detail: null,
      ...over,
    }) as SourceLine;

  // J-portfolio-03 #5: a trader hands the year's file to an accountant, so a trade row carries the trade itself.
  it('writes each trade as one line per fill with its market, side, price, size, fees and realised result', () => {
    const read = (id: string, at: string, over: object = {}) => ({
      fillId: id,
      venueClientOrderId: '0xorder',
      symbol: 'BTC-USDC',
      side: 'sell' as const,
      price: '60100.5',
      amount: '0.0005',
      venueFee: '-0.000000175',
      builderFee: '0.01',
      feeAsset: 'USDC',
      realisedPnl: '-1.25',
      filledAt: at,
      ...over,
    });
    const lines = venueLines(
      [
        read('f-1', '2026-11-30T10:00:00.000Z'),
        read('f-2', '2026-11-30T10:00:01.000Z', { price: '60101', realisedPnl: null }),
        read('f-3', '2026-11-29T09:00:00.000Z', { venueClientOrderId: null, side: 'buy', symbol: 'ETH-PERP', price: '3000' }),
      ],
      [],
      'TEST venue',
      [],
      [],
      { includeOrders: true },
    );
    expect(lines).toHaveLength(2);
    expect(sourceCsvCount(lines)).toBe(3);
    const csv = sourceCsv(
      lines,
      (l) => `Title ${l.ref}`,
      () => 'Done',
    );
    expect(rowsOf(csv)).toEqual(
      expect.arrayContaining([
        SOURCE_HEAD,
        '2026-11-30T10:00:01.000Z,Title 0xorder,TEST venue,out,BTC,-0.0005,Done,f-2,BTC-USDC,sell,60101,0.0005,-0.000000175,0.01,USDC,',
        '2026-11-30T10:00:00.000Z,Title 0xorder,TEST venue,out,BTC,-0.0005,Done,f-1,BTC-USDC,sell,60100.5,0.0005,-0.000000175,0.01,USDC,-1.25',
        '2026-11-29T09:00:00.000Z,Title f-3,TEST venue,in,ETH,0.0005,Done,f-3,ETH-PERP,buy,3000,0.0005,-0.000000175,0.01,USDC,-1.25',
      ]),
    );
    expect(rowsOf(csv)).toHaveLength(4);
  });
});
