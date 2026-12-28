/** What the trades without a stop can lose together: never more than the money behind them, counted once where they share it. */
import { describe, expect, it } from 'vitest';
import type { Account, Position, Short } from '../plug.ts';
import { behindEach } from './aside.ts';
import { bareTradesLine, bareTradesOf } from './bare-trades.ts';

const three = (equity: string | null): Short => ({ equity, marginUsed: '0', free: equity });
const account = (equity: string | null, together?: Account['together']): Account => ({
  equity,
  free: equity,
  marginUsed: '0',
  withdrawable: '0',
  openProfit: '0',
  ...(together ? { together } : {}),
});
const trade = (market: string, side: 'long' | 'short' = 'long'): Position => ({
  market,
  side,
  size: '200',
  mark: '100',
  entry: '100',
  value: '20000',
  profit: '0',
  share: '0',
  margin: '2000',
  leverage: '10',
  marginMode: 'cross',
  liquidation: null,
  room: null,
  stop: null,
  target: null,
  guardsRead: 'known',
  paid: null,
  openedAt: null,
});
const open = [trade('BTC-PERP'), trade('xyz:TSLA-PERP', 'short')];
const said = (a: Account | null, trades = open) =>
  bareTradesLine(bareTradesOf(trades, { backingEquity: behindEach(a, trades), apart: !!a?.together }));

describe('trades without a stop on two lists of markets', () => {
  // Catches: the one balance behind both counted once for each list, so that $1,000 could lose $2,000.
  it('lose the one balance they share only once', () => {
    expect(said(account('1000'))).toEqual({
      words: 'BTC and TSLA have no auto-sell or auto-close; a 10% move against each would cost up to $1,000 together.',
      cost: '1000',
    });
  });
  it('lose each its own money where the exchange keeps the lists apart', () => {
    const lists = [
      { list: '', ...three('1000') },
      { list: 'xyz', ...three('500') },
    ];
    expect(said(account('1000', { ...three('1500'), lists }))?.cost).toBe('1500');
  });
  it('have no sum while nobody knows what stands behind one of them', () => {
    const lists = [
      { list: '', ...three('1000') },
      { list: 'xyz', ...three(null) },
    ];
    for (const a of [null, account(null), account('1000', { ...three(null), lists })])
      expect(said(a)).toEqual({
        words: 'BTC and TSLA have no auto-sell or auto-close. What a bad day would cost can’t be read right now.',
        cost: null,
      });
  });
});
