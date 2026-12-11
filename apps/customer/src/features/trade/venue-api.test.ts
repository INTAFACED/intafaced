import { describe, expect, it } from 'vitest';
import { venuePreviewSchema } from './venue-api';
import { closeMarketPrice, closeWorstPrice, totalToCommit } from './screen/futures/VenueFuturesDesk';


describe('venue client', () => {





  it('totals a perpetual review from the venue figures, never below what the venue locks, or not known', () => {
    const preview = venuePreviewSchema.parse({
      symbol: 'BTC-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '603.3' },
      role: 'taker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '2.7' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.3' } },
      perpetual: {
        leverageBps: 100000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '601' },
        liquidationPrice: { known: false },
      },
    });
    expect(totalToCommit(preview)).toBe('604');
    expect(totalToCommit({ ...preview, venueFee: { known: false } })).toBeNull();
    const resting = venuePreviewSchema.parse({
      symbol: 'XEXB-PERP',
      kind: 'perpetual',
      lock: { asset: 'USDC', amount: '1.9095' },
      role: 'maker',
      venueFee: { known: true, value: { asset: 'USDC', amount: '0.00285' } },
      builderFee: { known: true, value: { asset: 'USDC', amount: '0.00095' } },
      perpetual: {
        leverageBps: 100000,
        marginMode: 'isolated',
        initialMargin: { known: true, value: '1.9' },
        liquidationPrice: { known: true, value: '87.4' },
      },
    });
    expect(totalToCommit(resting)).toBe('1.9095');
    expect(totalToCommit({ ...resting, builderFee: { known: false } })).toBeNull();
  });

  it('puts a close’s worst price the owner’s close tolerance from the mark, against the position, rounded toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    expect(closeWorstPrice(position, '1', 1000)).toBe('54000');
    expect(closeWorstPrice({ ...position, side: 'short' }, '1', 1000)).toBe('66000');
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '1', 1000)).toBe('54001');
    expect(closeWorstPrice({ ...position, side: 'short', markPrice: '60000.7' }, '1', 1000)).toBe('66000');
    expect(closeWorstPrice({ ...position, markPrice: '60000.7' }, '0', 1000)).toBe('54001');
  });

  it('a close’s worst price is one the venue takes: 5 significant figures, toward the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.001',
      entryPrice: '62400',
      markPrice: '62424',
      unrealisedPnl: '0',
      marginMode: 'cross' as const,
      margin: '6',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    expect(closeWorstPrice(position, '0.1', 500)).toBe('59303');
    expect(closeWorstPrice({ ...position, side: 'short' }, '0.1', 500)).toBe('65545');
  });

  it('bounds a market close by the owner’s close tolerance from the venue’s best price, else from the mark', () => {
    const position = {
      symbol: 'BTC-PERP',
      side: 'long' as const,
      size: '0.1',
      entryPrice: '60010',
      markPrice: '60000',
      unrealisedPnl: '-1',
      marginMode: 'isolated' as const,
      margin: '600',
      leverageBps: 100000,
      liquidationPrice: { known: false as const },
    };
    const best = { symbol: 'BTC-PERP', bid: '60000', ask: '60010' };
    const read = { value: best };
    expect(closeMarketPrice(position, '1', read, 1000)).toBe('54000');
    expect(closeMarketPrice({ ...position, side: 'short' }, '1', read, 1000)).toBe('66011');
    expect(closeMarketPrice(position, '1', { value: { ...best, bid: null } }, 1000)).toBe('54000');
    expect(closeMarketPrice(position, '1', null, 1000)).toBe('54000');
    expect(closeMarketPrice(position, '1', read, null)).toBe('60000');
  });

});
