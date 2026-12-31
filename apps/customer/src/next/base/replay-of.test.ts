import { describe, expect, it } from 'vitest';
import { replayFrom } from './replay-of.ts';

const M = 60_000,
  at = (h: number, m: number, s = 0) => Date.UTC(2026, 11, 26, h, m, s);
const trade = (openedAt: number, closedAt: number, result = '-12.40', market = 'ETH-PERP') => ({ market, openedAt, closedAt, result });

// A door that opens on "this can't be replayed" is worse than none: these are the service's own limits.
describe('from when a closed trade can be lived again', () => {
  it('is ten minutes after the first full minute it was open, also when it ended inside them', () => {
    expect(replayFrom(trade(at(8, 48, 20), at(8, 52)), at(9, 0))).toBe(at(8, 59));
  });
  it('is never for one that saw no full minute', () => {
    expect(replayFrom(trade(at(8, 48, 5), at(8, 48, 55)), at(9, 30))).toBeNull();
  });
  it('is never for one that won, came out even, or is no perpetual the replay knows', () => {
    const long = [at(8, 0), at(9, 0)] as const;
    expect(replayFrom(trade(...long, '4.10'), at(10, 0))).toBeNull();
    expect(replayFrom(trade(...long, '-0.00'), at(10, 0))).toBeNull();
    expect(replayFrom(trade(...long, '-3', 'PURR-USDC'), at(10, 0))).toBeNull();
  });
  // Catches: no question under a losing trade in gold, oil or a share, which the replay knows as well as Bitcoin (#19351).
  it('is the same for a market with a list’s name in front, and never where it is never for a coin’s', () => {
    const tsla = (openedAt: number, closedAt: number, result?: string) => trade(openedAt, closedAt, result, 'xyz:TSLA-PERP');
    expect(replayFrom(tsla(at(8, 48, 20), at(8, 52)), at(9, 0))).toBe(at(8, 59));
    expect(replayFrom(tsla(at(8, 0), at(9, 0), '4.10'), at(10, 0))).toBeNull();
    expect(replayFrom(tsla(at(8, 48, 5), at(8, 48, 55)), at(9, 30))).toBeNull();
    expect(replayFrom(tsla(at(9, 0) - 4_900 * M, at(9, 0) - 4_800 * M), at(9, 0))).toBeNull();
  });
  it('is never for one from before the one-minute prices reach back', () => {
    const now = at(9, 0);
    expect(replayFrom(trade(now - 4_900 * M, now - 4_800 * M), now)).toBeNull();
  });
});
