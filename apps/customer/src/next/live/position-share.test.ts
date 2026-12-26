import { describe, expect, it } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../features/trade/venue-api';
import { positionOf } from './account';
import { changed } from './orders/facts';
import type { Answer } from './store';

const NO_ORDERS: Answer<VenueOrder[]> = { value: [], at: 0 };

const venuePosition = (over: Partial<VenuePosition>): VenuePosition => ({
  symbol: 'ETH-PERP',
  side: 'long',
  size: '1',
  entryPrice: '1000',
  markPrice: '1040',
  unrealisedPnl: '40',
  marginMode: 'cross',
  margin: '52',
  leverageBps: 200_000,
  liquidationPrice: { known: false },
  ...over,
});

// Catches: ROE (`Position.share`) drifting from Hyperliquid's `returnOnEquity` by `entry / mark` on cross positions
// (because cross `margin` tracks `markPrice`) and inverting sign to negative ROE on winning isolated positions whose
// profit was withdrawn (`margin < 0`); types, schemas, lint and existing tests never check `Position.share`.
describe('position ROE share', () => {
  it('uses initial margin (size * entry / leverage) on cross positions when mark differs from entry', () => {
    // 20x cross long: entry notional = 1000, initial margin = 50, mark-based marginUsed = 52 -> ROE is 40/50 = 0.8 (not 40/52 = 0.7692...)
    const longPos = positionOf(venuePosition({}), NO_ORDERS, null, undefined, null);
    expect(longPos.share).toBe('0.8');

    // 6x cross short: entry notional = 1000, mark moved down so marginUsed shrank to 163.219445 -> ROE is 20.683333 * 6 / 1000 = 0.124099998 (not 0.12672...)
    const shortPos = positionOf(
      venuePosition({
        side: 'short',
        size: '1',
        entryPrice: '1000',
        markPrice: '979.316667',
        unrealisedPnl: '20.683333',
        marginMode: 'cross',
        margin: '163.219445',
        leverageBps: 60_000,
      }),
      NO_ORDERS,
      null,
      undefined,
      null,
    );
    expect(shortPos.share).toBe('0.124099998');

    // Losing cross long still keeps exact negative ROE based on entry notional.
    const lossPos = positionOf(venuePosition({ markPrice: '960', unrealisedPnl: '-40', margin: '48' }), NO_ORDERS, null, undefined, null);
    expect(lossPos.share).toBe('-0.8');
  });

  it('recovers entry value even when average entry is rounded on the wire', () => {
    // Three units opened for 10 in total. The displayed average of 3.33 would imply only 9.99.
    const long = positionOf(
      venuePosition({ size: '3', entryPrice: '3.33', markPrice: '4', unrealisedPnl: '2' }),
      NO_ORDERS,
      null,
      undefined,
      null,
    );
    const short = positionOf(
      venuePosition({ side: 'short', size: '3', entryPrice: '3.33', markPrice: '3', unrealisedPnl: '1' }),
      NO_ORDERS,
      null,
      undefined,
      null,
    );
    expect(long.share).toBe('4');
    expect(short.share).toBe('2');
  });

  it('stays positive on a winning isolated position whose posted margin is negative or zero after withdrawing profit', () => {
    // 10x isolated long: entry notional = 2000, initial margin = 200, profit = +500, profit withdrawn so posted margin = -125
    // ROE is 500 * 10 / 2000 = 2.5 (+250%), never 500 / -125 = -4 (-400%).
    const negativeMargin = positionOf(
      venuePosition({
        size: '2',
        entryPrice: '1000',
        markPrice: '1250',
        unrealisedPnl: '500',
        marginMode: 'isolated',
        margin: '-125',
        leverageBps: 100_000,
      }),
      NO_ORDERS,
      null,
      undefined,
      null,
    );
    expect(negativeMargin.share).toBe('2.5');

    // Zero posted margin after exact initial-margin withdrawal still reports exact positive ROE.
    const zeroMargin = positionOf(
      venuePosition({
        size: '2',
        entryPrice: '1000',
        markPrice: '1100',
        unrealisedPnl: '200',
        marginMode: 'isolated',
        margin: '0',
        leverageBps: 100_000,
      }),
      NO_ORDERS,
      null,
      undefined,
      null,
    );
    expect(zeroMargin.share).toBe('1');
  });

  it('returns null instead of dividing when entry notional or leverage is not positive', () => {
    expect(positionOf(venuePosition({ size: '0' }), NO_ORDERS, null, undefined, null).share).toBeNull();
    expect(positionOf(venuePosition({ entryPrice: '0' }), NO_ORDERS, null, undefined, null).share).toBeNull();
    expect(positionOf(venuePosition({ leverageBps: 0 }), NO_ORDERS, null, undefined, null).share).toBeNull();
    expect(positionOf(venuePosition({ leverageBps: -10_000 }), NO_ORDERS, null, undefined, null).share).toBeNull();
  });
});

// Catches: the value on a position's row worked out from the rounded price: $3,043,457.51 where the exchange says $3,043,457.50.
describe('what a position is worth', () => {
  const large = { size: '19622.55', markPrice: '155.1', unrealisedPnl: '0' };

  it('is the exchange’s own figure', () => {
    const told = positionOf(venuePosition({ ...large, value: '3043457.5049999999' }), NO_ORDERS, null, undefined, null);
    expect(told.value).toBe('3043457.5049999999');
  });

  it('is size times price where the exchange doesn’t say it', () => {
    expect(positionOf(venuePosition(large), NO_ORDERS, null, undefined, null).value).toBe('3043457.505');
  });

  it('is not kept for another price or size than it was said for', () => {
    const told = venuePosition({ ...large, value: '3043457.5049999999' });
    expect(positionOf(changed(told, { markPrice: '160' }), NO_ORDERS, null, undefined, null).value).toBe('3139608');
    expect(positionOf(changed(told, { size: '2' }), NO_ORDERS, null, undefined, null).value).toBe('310.2');
  });
});
