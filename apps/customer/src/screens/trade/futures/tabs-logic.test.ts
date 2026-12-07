import { describe, expect, it } from 'vitest';
import type { Position } from '@intafaced/exchange-contract/schemas';
import { csvCell, historyCsv, historyRows, liquidatedRows } from './tabs-logic';

// TEST data only: illustrative rows, not market figures.
const row = (over: Partial<Position>): Position => ({
  id: 'p1',
  symbol: 'BTC/USDT:USDT',
  timestamp: 1_000,
  datetime: '2026-01-01T00:00:00.000Z',
  side: 'long',
  status: 'closed',
  contracts: '1.5',
  contractSize: '1',
  entryPrice: '100',
  markPrice: '110',
  notional: '150',
  leverage: '5',
  collateral: '30',
  initialMargin: '30',
  maintenanceMargin: '5',
  unrealizedPnl: null,
  realizedPnl: '15',
  liquidationPrice: null,
  marginMode: 'isolated',
  percentage: null,
  ...over,
});

describe('csvCell', () => {
  it('prefixes formula starters with an apostrophe', () => {
    for (const c of ['=SUM(A1)', '+1', '-5x', '@x']) expect(csvCell(c)).toBe(`'${c}`);
  });
});

describe('historyRows and historyCsv', () => {
  const rows = [
    row({ id: 'a', timestamp: 1 }),
    row({ id: 'b', timestamp: 3, status: 'liquidated', realizedPnl: '-30' }),
    row({ id: 'c', timestamp: 2, status: 'open' }),
  ];
  it('keeps closed and liquidated, newest first', () => {
    expect(historyRows(rows).map((p) => p.id)).toEqual(['b', 'a']);
    expect(liquidatedRows(rows).map((p) => p.id)).toEqual(['b']);
  });
  it('builds the csv with a header, protected negative cells and blanks for unknowns', () => {
    const csv = historyCsv([row({ realizedPnl: '-30', markPrice: null }), row({ realizedPnl: '7', fees: '0.4' })]);
    const [head, line, paid] = csv.split('\r\n');
    expect(head).toBe('Contract,Side,Size,Entry,Exit,Realised PnL,Fees,Status,Opened at');
    expect(line).toBe('BTC/USDT:USDT,long,1.5,100,,-30,,closed,2026-01-01T00:00:00.000Z');
    expect(paid).toBe('BTC/USDT:USDT,long,1.5,100,110,7,0.4,closed,2026-01-01T00:00:00.000Z');
  });
});
