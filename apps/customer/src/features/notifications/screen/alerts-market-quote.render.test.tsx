import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarketQuoteView } from './MarketQuote';
import { tradableAlertMarkets } from './use-alerts';
import type { Loadable, TickerRow } from '../../../data';

// Choosing a market in the price alert form shows its last price and best bid and ask beside the Price box,
// and the market list holds only markets that can be traded.
const ticker = (patch: Partial<TickerRow> = {}): TickerRow => ({
  symbol: 'BTC/USDT',
  last: '65010.5',
  bid: '65000.25',
  ask: '65020.75',
  open24h: null,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
  ...patch,
});
const view = (read: Loadable<TickerRow>) => renderToString(<MarketQuoteView read={read} quote="USDT" tickSize="0.01" />);

describe('the market quote beside the Price box', () => {
  it('shows the last price, best bid and best ask at the market tick', () => {
    const page = view({ status: 'ready', data: ticker(), asOf: 0 });
    expect(page).toContain('data-testid="alerts-quote"');
    expect(page).toContain('Last price');
    expect(page).toContain('65,010.50');
    expect(page).toContain('Best bid');
    expect(page).toContain('65,000.25');
    expect(page).toContain('Best ask');
    expect(page).toContain('65,020.75');
    expect(page).toContain('USDT');
  });

  it('marks a side the book does not have as unknown, never zero', () => {
    const page = view({ status: 'ready', data: ticker({ bid: null, ask: null }), asOf: 0 });
    expect(page).toContain('65,010.50');
    expect(page).not.toContain('0.00');
  });

  it('says the price is loading, or could not be read, instead of showing a number', () => {
    expect(view({ status: 'loading' })).toContain('Reading this market’s price…');
    expect(view({ status: 'error', retry: () => undefined })).toContain('This market’s price could not be read right now.');
    expect(view({ status: 'refused', code: 'trade.no_book' })).toContain('This market’s price could not be read right now.');
    expect(view({ status: 'empty' })).toContain('This market has no price yet: no trades and no orders.');
  });
});

describe('the markets an alert can watch', () => {
  const row = (patch: Record<string, unknown>) => ({
    id: 'm',
    symbol: 'X/USDT',
    base: 'X',
    quote: 'USDT',
    spot: true,
    orderable: true,
    ...patch,
  });
  it('keeps only spot markets that take an order now', () => {
    const markets = tradableAlertMarkets([
      row({ id: 'open', symbol: 'BTC/USDT', base: 'BTC' }),
      row({ id: 'paused', orderable: false }),
      row({ id: 'noflag', orderable: undefined }),
      row({ id: 'closed', lifecycle: { state: 'HALTED' } }),
      row({ id: 'delisted', listing: 'delisted' }),
      row({ id: 'delisting', listing: 'delisting' }),
      row({ id: 'upcoming', listing: 'upcoming' }),
      row({ id: 'paper', paper: true }),
      row({ id: 'perp', spot: false }),
      row({ id: 'lifecycle-open', symbol: 'ETH/USDT', base: 'ETH', lifecycle: { state: 'OPEN' }, listing: 'open' }),
    ]);
    expect(markets).toEqual([
      { id: 'open', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: null },
      { id: 'lifecycle-open', symbol: 'ETH/USDT', label: 'ETH/USDT', quote: 'USDT', tickSize: null },
    ]);
  });
});
