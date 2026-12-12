import { describe, expect, it } from 'vitest';
import {
  QUANT_BACKTEST_HONEST_GAPS,
  quantBacktestMountVsTrackerBoardCard,
  quantBacktestTrackerBackendDoneBarMet,
} from './quant-backtest-mount-vs-tracker.js';

describe('quant.backtest tracker status pin', () => {
  it('contract boundary + event engine shipped; Monte Carlo remains an honest gap', () => {
    expect(quantBacktestTrackerBackendDoneBarMet()).toBe(true);
    expect(QUANT_BACKTEST_HONEST_GAPS).toHaveLength(1);
    expect(quantBacktestMountVsTrackerBoardCard().gaps).toBe(1);
  });
});
