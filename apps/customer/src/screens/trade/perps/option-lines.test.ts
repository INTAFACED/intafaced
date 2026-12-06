import { describe, expect, it } from 'vitest';
import type { Order } from '../../../features/trade/trade-api';
import { testChain } from '../options/fixtures';
import type { ListedMarket, PaperOptionPosition } from '../rooms/api';
import { optionOrderLines, optionPositionLines } from './option-lines';

/** A resting paper option order as the house desk lists it: a limit buy, nothing filled. */
const order = (overrides: Partial<Order> = {}): Order =>
  ({
    id: 'o-1',
    clientOrderId: 'option:o-1',
    timestamp: 1,
    datetime: '2026-12-04T00:00:00.000Z',
    lastTradeTimestamp: null,
    symbol: 'TEST-BTC-25DEC26-60000-C',
    type: 'limit',
    side: 'buy',
    timeInForce: 'GTC',
    postOnly: false,
    reduceOnly: false,
    price: '1200',
    stopPrice: null,
    average: null,
    amount: '1',
    filled: '0',
    remaining: '1',
    cost: null,
    status: 'open',
    fee: null,
    trades: [],
    recoveryRequired: false,
    recoveryReason: null,
    reconciliationKey: null,
    ...overrides,
  }) as Order;

const name = (market: ListedMarket) => `${market.symbol}${market.paper ? ' TEST' : ''}`;

describe('option orders on the underlying’s chart', () => {
  it('a BTC call with a resting order draws one dashed line at its strike, named by the contract', () => {
    expect(optionOrderLines('BTC', [order()], testChain, name)).toEqual([
      { price: '60000', side: 'buy', tone: 'neutral', dashed: true, title: 'TEST-BTC-25DEC26-60000-C TEST' },
    ]);
  });

  it('a sell keeps its side', () => {
    const lines = optionOrderLines('BTC', [order({ side: 'sell', symbol: 'TEST-BTC-26MAR27-65000-P' })], testChain, name);
    expect(lines).toEqual([{ price: '65000', side: 'sell', tone: 'neutral', dashed: true, title: 'TEST-BTC-26MAR27-65000-P TEST' }]);
  });

  it('an ETH option draws nothing on the BTC chart, and on the ETH chart draws at its own strike', () => {
    const eth = order({ symbol: 'TEST-ETH-25DEC26-3000-C' });
    expect(optionOrderLines('BTC', [eth], testChain, name)).toEqual([]);
    expect(optionOrderLines('ETH', [eth], testChain, name).map((line) => line.price)).toEqual(['3000']);
  });

  it('a filled or cancelled order draws nothing', () => {
    expect(optionOrderLines('BTC', [order({ status: 'closed', filled: '1', remaining: '0' })], testChain, name)).toEqual([]);
    expect(optionOrderLines('BTC', [order({ status: 'canceled' })], testChain, name)).toEqual([]);
  });

  it('an order in a perp or spot market, or a contract without a strike, draws nothing', () => {
    expect(optionOrderLines('BTC', [order({ symbol: 'BTC/USDC' })], testChain, name)).toEqual([]);
    expect(optionOrderLines('BTC', [order({ symbol: 'TEST-BTC-NOTERMS-C' })], testChain, name)).toEqual([]);
  });

  it('a live contract’s name carries no TEST', () => {
    expect(optionOrderLines('BTC', [order({ symbol: 'TEST-BTC-LIVE-65000-C' })], testChain, name)[0]?.title).toBe('TEST-BTC-LIVE-65000-C');
  });
});

/** A paper position as svc-trade's `options.paperPositions` answers it: two long BTC calls, still held. */
const position = (overrides: Partial<PaperOptionPosition> = {}): PaperOptionPosition => ({
  marketId: 'm-1',
  symbol: 'TEST-BTC-25DEC26-60000-C',
  underlying: 'BTC',
  type: 'call',
  strike: '60000',
  expiry: '2026-12-25T08:00:00.000Z',
  side: 'long',
  qty: '2',
  contractSize: '0.1',
  avgPrice: '1890',
  cost: '378',
  realized: '0',
  mark: '1830',
  unrealized: '-12',
  settledAt: null,
  settleMark: null,
  paper: true,
  ...overrides,
});

describe('paper option positions on the underlying’s chart (C96, #13806)', () => {
  const named = (p: PaperOptionPosition) => `${p.symbol} ×${p.qty}`;

  it('a held BTC call draws one solid line at its strike, named by its contract and size', () => {
    expect(optionPositionLines('BTC', [position()], named)).toEqual([
      { price: '60000', side: 'buy', tone: 'up', title: 'TEST-BTC-25DEC26-60000-C ×2' },
    ]);
  });

  it('another asset’s, a settled one and one sold to nothing draw no line', () => {
    expect(
      optionPositionLines(
        'BTC',
        [
          position({ underlying: 'ETH', symbol: 'TEST-ETH-C' }),
          position({ settledAt: '2026-12-25T08:01:00.000Z', settleMark: '61000' }),
          position({ qty: '0' }),
        ],
        named,
      ),
    ).toEqual([]);
  });
});
