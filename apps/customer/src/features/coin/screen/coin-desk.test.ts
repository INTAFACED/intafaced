import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { equityAtRisk, holdingLines, nearestLiquidation, returnSince } from './coin-desk';
import type { Candle, TickerRow } from './deps';

const ticker = (last: string, open24h: string): TickerRow => ({
  symbol: 'SOL/USDC',
  last,
  bid: null,
  ask: null,
  open24h,
  high24h: null,
  low24h: null,
  change24h: null,
  changePct24h: null,
  baseVolume24h: null,
  quoteVolume24h: null,
  windowStart: null,
  source: 'server',
});

const position = (side: 'long' | 'short', size: string, mark: string, liquidation: string | null): VenuePosition => ({
  symbol: 'SOL-PERP',
  side,
  size,
  entryPrice: '91.02',
  markPrice: mark,
  unrealisedPnl: '647.94',
  marginMode: 'isolated',
  margin: '3640.82',
  leverageBps: 30_000,
  liquidationPrice: liquidation === null ? { known: false } : { known: true, value: liquidation },
});

describe('the Coin room holding lines', () => {
  // Catches: a short counted as exposure in the coin's favour, or a combined line that hides an unknown part.
  it('signs each part, prices the past day and the chosen move, and adds them up', () => {
    const { lines, combined } = holdingLines({
      spot: { units: '142.6', value: '13749.49', entry: null, open: null },
      positions: [position('long', '120', '96.42', '61.29'), position('short', '10', '96.42', '130')],
      spotTicker: ticker('96.42', '91.29'),
      perpTicker: ticker('96.42', '91.29'),
      move: -5,
    });
    expect(lines.map((line) => [line.kind, line.units, line.exposure, line.day, line.move])).toEqual([
      ['spot', '142.6', '13749.49', '731.538', '-687.4745'],
      ['long', '120', '11570.4', '615.6', '-578.52'],
      ['short', '-10', '-964.2', '-51.3', '48.21'],
    ]);
    expect(combined?.units).toBe('252.6');
    expect(combined?.exposure).toBe('24355.69');
    expect(combined?.move).toBe('-1217.7845');
    expect(combined?.open).toBeNull();
  });

  // Catches: an empty holding drawn as a zero row instead of "nothing held".
  it('draws nothing when nothing is held', () => {
    expect(holdingLines({ spot: { units: '0', value: '0', entry: null, open: null }, positions: [], spotTicker: null, perpTicker: null, move: 1 })).toEqual({
      lines: [],
      combined: null,
    });
  });

  it('reads the margin in use and the liquidation nearest the mark, whichever side', () => {
    const both = [position('long', '120', '96.42', '61.29'), position('short', '10', '96.42', '100')];
    expect(equityAtRisk(both)).toBe('7281.64');
    expect(nearestLiquidation(both)).toBe('100');
    expect(nearestLiquidation([position('long', '1', '96.42', null)])).toBeNull();
  });
});

describe('the change over each chart range', () => {
  const DAY = 86_400_000;
  const now = 400 * DAY;
  const daily: Candle[] = Array.from({ length: 100 }, (_, i) => ({
    t: now - (100 - i) * DAY,
    o: '1',
    h: '1',
    l: '1',
    c: String(50 + i),
    v: '0',
    filled: false,
  }));

  // Catches: a return measured from the wrong candle, or invented for a range the history doesn't reach.
  it('measures from the close a whole range ago, and says nothing when the history is shorter', () => {
    expect(returnSince(daily, '160', 7, now)).toBe('0.118881118881118881');
    expect(returnSince(daily, '160', 90, now)).toBe('1.666666666666666667');
    expect(returnSince(daily, '160', 365, now)).toBeNull();
    expect(returnSince(null, '160', 7, now)).toBeNull();
  });
});
