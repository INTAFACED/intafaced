import { describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../venue-api';
import { venueMarketSchema } from '../../venue-api';
import { intentOf, ticketProblem, unpublishedRules, type TicketFields } from './venue-desk';

// J-cex-spot-04 #2 #6 on the venue spot desk: the market's rules as the venue publishes them, with the venue named, and a
// spot ticket that takes no order while the venue publishes no smallest order value, band or open-order cap. TEST figures.

const MARKET: VenueMarket = venueMarketSchema.parse({
  symbol: 'RUL-USDC',
  kind: 'spot',
  baseAsset: 'RUL',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '0.1',
  lotSize: '0.001',
  minOrderNotional: '10',
  priceBandBps: '1000',
  maxOpenOrders: 3,
  maxOrderQty: '100',
  maxOrderNotional: '10000',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3.5' },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
});
const BARE: VenueMarket = { ...MARKET, minOrderNotional: null, priceBandBps: null };
const buy: TicketFields = { side: 'buy', type: 'limit', price: '20', amount: '1' };

describe('a spot ticket leaves unpublished venue rules to the venue (J-cex-spot-04 #6, project-state decision PR #4036)', () => {
  it('allows building a limit intent even when the venue publishes no smallest order value or price band, while a blank owner cap still blocks market orders', () => {
    expect(unpublishedRules(BARE)).toEqual(['min', 'band']);
    expect(ticketProblem(buy, BARE, null)).toBeNull();
    expect(ticketProblem({ ...buy, amount: '' }, BARE, null)).toBe('amount');
    expect(intentOf(buy, BARE, null, 'order:0xowner:rul-usdc:a', true)).toMatchObject({ kind: 'place_order', price: '20', amount: '1' });
    // Blank owner protection still blocks a market order.
    expect(ticketProblem({ side: 'buy', type: 'market', price: '', amount: '1' }, BARE, '21', false)).toBe('no_cap');
  });
});

describe('a buy priced above the market is judged at the price it fills at, as the venue judges it (#13529)', () => {
  // TEST figures from the report: buy 2 at 5.1 (10.2 USDC) while the best ask is 4.5795 (9.159 USDC): the venue refuses it.
  const above: TicketFields = { side: 'buy', type: 'limit', price: '5.1', amount: '2' };

  it('refuses a limit buy worth the minimum at its own price but under it at the best ask, and builds no order to fund or sign', () => {
    expect(ticketProblem(above, MARKET, null, true, '4.5795')).toBe('below_min');
    expect(intentOf(above, MARKET, null, 'order:0xowner:rul-usdc:above', true, '4.5795')).toBeNull();
  });

  it('admits the same buy once it is worth the minimum at the ask, and a buy resting below the ask at its own price', () => {
    expect(ticketProblem(above, MARKET, null, true, '5.0')).toBeNull();
    expect(ticketProblem({ ...above, price: '5' }, MARKET, null, true, '5.2')).toBeNull();
    expect(ticketProblem({ ...above, price: '4.9' }, MARKET, null, true, '5.2')).toBe('below_min');
  });

  it('judges a market buy at the best ask, not its worst price', () => {
    const marketBuy: TicketFields = { side: 'buy', type: 'market', price: '', amount: '2' };
    expect(ticketProblem(marketBuy, MARKET, '5.1', true, '4.5795')).toBe('below_min');
    expect(ticketProblem(marketBuy, MARKET, '5.1', true, '5.0')).toBeNull();
  });

  it('leaves a sell at its own price, the least it fills at, and a buy at its own price while no ask is read', () => {
    expect(ticketProblem({ ...above, side: 'sell' }, MARKET, null, true, '4.5795')).toBeNull();
    expect(ticketProblem(above, MARKET, null, true, null)).toBeNull();
  });
});
