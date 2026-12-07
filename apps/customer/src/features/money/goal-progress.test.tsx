import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store; read the stored preferences once.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { goalShare } from './goal-progress';

describe('goal share', () => {
  it('is exact, rounded down, and capped at the target', () => {
    expect(goalShare('0', '0.01')).toEqual({ basisPoints: 0, reached: false });
    expect(goalShare('0.0025', '0.01')).toEqual({ basisPoints: 2500, reached: false });
    expect(goalShare('0.00333333', '0.01')).toEqual({ basisPoints: 3333, reached: false });
    expect(goalShare('0.01', '0.01')).toEqual({ basisPoints: 10000, reached: true });
    expect(goalShare('5', '0.01')).toEqual({ basisPoints: 10000, reached: true });
  });
  it('draws nothing without a usable target', () => {
    expect(goalShare('1', null)).toBeNull();
    expect(goalShare('1', '0')).toBeNull();
    expect(goalShare('1', 'abc')).toBeNull();
  });
});
