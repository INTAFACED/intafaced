// What each box is for, in the few words that stand under its name where you add one.
import type { Kind } from './kinds';

export const WHY: Record<string, string> = {
  chart: 'Candles, indicators',
  book: 'Bids and asks',
  trades: 'Latest trades',
  ticket: 'Buy, sell',
  watchlist: 'Your markets',
  account: 'Your money',
  positions: 'Open now',
  orders: 'Not filled yet',
  history: 'Fills, closed trades',
  funding: 'Holding cost',
  exposure: 'Liquidation and stops',
  scanner: 'Strength and flows',
  depth: 'Bid and ask totals',
  flow: 'Buys vs sells · up to 5m',
  blocks: 'By value · up to 5m',
  profile: 'By level · up to 5m',
  pulse: '1m, 15m, 4h indicators',
  turnover: '24 closed hours',
  relative: 'Returns · up to 24h',
  alerts: 'Prices, indicators, lines',
  strip: 'Price, 24h, volume',
} satisfies Record<Kind, string>;
