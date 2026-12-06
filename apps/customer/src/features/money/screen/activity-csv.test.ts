import { describe, expect, it } from 'vitest';
import { csvFileName, sourceCsv, sourceCsvCount, tradesCsv } from './activity-csv';
import { venueLines } from './activity-sources';
import type { SourceLine } from './activity-sources';
import type { VenueFill } from '../../trade';

const fill: VenueFill = {
  fillId: 'f-1',
  venueClientOrderId: '0xabc',
  symbol: 'BTC-USDC',
  side: 'sell',
  price: '60100.5',
  amount: '0.000500000000000001',
  role: 'maker',
  venueFee: '-0.000000175',
  builderFee: '0.01',
  feeAsset: 'USDC',
  realisedPnl: '-1.25',
  filledAt: '2026-11-30T10:00:00.000Z',
};

const rowsOf = (csv: string) => {
  expect(csv.startsWith('﻿')).toBe(true);
  return csv.slice(1).replace(/\r\n$/, '').split('\r\n');
};

describe('the trades file', () => {
  it('has one line per fill with every figure exactly as the venue sent it, a rebate and a loss keeping their minus', () => {
    const [head, ...lines] = rowsOf(tradesCsv([fill, { ...fill, fillId: '=cmd', realisedPnl: null, side: 'buy' }]));
    expect(head).toBe('Time (UTC),Market,Side,Price,Size,Venue fee,Builder fee,Fee asset,Realised PnL,Role,Fill');
    expect(lines).toEqual([
      '2026-11-30T10:00:00.000Z,BTC-USDC,sell,60100.5,0.000500000000000001,-0.000000175,0.01,USDC,-1.25,maker,f-1',
      // A text cell a spreadsheet would run as a formula is kept as text; no realised PnL reads blank, never 0.
      "2026-11-30T10:00:00.000Z,BTC-USDC,buy,60100.5,0.000500000000000001,-0.000000175,0.01,USDC,,maker,'=cmd",
    ]);
  });

  it('with no fills is the header alone', () => {
    expect(rowsOf(tradesCsv([]))).toEqual(['Time (UTC),Market,Side,Price,Size,Venue fee,Builder fee,Fee asset,Realised PnL,Role,Fill']);
  });

  it('is named for trades and the UTC day', () => {
    expect(csvFileName(new Date('2026-12-01T23:30:00Z'), 'trades')).toBe('intafaced-trades-2026-12-01.csv');
  });
});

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

  it('has one line per row shown, signed only when the money moved or is held, with the row’s own words', () => {
    const [head, ...lines] = rowsOf(
      sourceCsv(
        [line({}), line({ ref: 'tx-2', direction: 'in', state: 'set_aside' }), line({ ref: 'tx-3', state: 'failed' })],
        (l) => `Title ${l.ref}`,
        (l) => l.state,
      ),
    );
    expect(head).toBe(SOURCE_HEAD);
    expect(lines).toEqual([
      '2026-11-30T10:00:00.000Z,Title f-1,"Your venue account, TEST",out,BTC,-0.0005,completed,f-1,,,,,,,,',
      '2026-11-30T10:00:00.000Z,Title tx-2,"Your venue account, TEST",in,BTC,0.0005,set_aside,tx-2,,,,,,,,',
      '2026-11-30T10:00:00.000Z,Title tx-3,"Your venue account, TEST",out,BTC,0.0005,failed,tx-3,,,,,,,,',
    ]);
  });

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
