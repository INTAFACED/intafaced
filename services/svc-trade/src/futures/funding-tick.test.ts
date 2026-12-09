import { describe, expect, it } from 'vitest';
import { recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import { InsufficientFundsError, parseAmount as amt, stampPostAttempts } from '@intafaced/ledger-client';
import {
  memoryFundingMarginApplier,
  memoryFundingPeriodStore,
  runFundingTick,
  type FundingRateSource,
  type FundingPositionLoader,
} from './funding-tick.js';
import type { FundingOpenPosition } from './funding-settlement.js';

/** Test-only magnitude bound — NOT product law (owner residual D2). */
const FIXTURE_FUNDING_MAX_ABS = '1';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

function longShort(): FundingOpenPosition[] {
  return [
    {
      positionId: 'plong',
      userId: A,
      side: 'long',
      size: amt('1'),
      entryPrice: amt('50000'),
      marginAsset: 'USDT',
    },
    {
      positionId: 'pshort',
      userId: B,
      side: 'short',
      size: amt('1'),
      entryPrice: amt('50000'),
      marginAsset: 'USDT',
    },
  ];
}

function fixedRate(rate: string, periodId = 'm1:2026-07-31T00:00:00Z'): FundingRateSource {
  return {
    async quote({ marketId }) {
      return { rate, periodId, marketId };
    },
  };
}

function positionsOf(rows: FundingOpenPosition[]): FundingPositionLoader {
  return {
    async listOpenForMarket() {
      return rows;
    },
  };
}

describe('runFundingTick', () => {
  it('a retried insufficient_funds failure (attempts > 1) does not skip the leg — throws so the period retries', async () => {
    const periods = memoryFundingPeriodStore();
    const margins = memoryFundingMarginApplier();
    const retried = new InsufficientFundsError('plong', 'USDT', '5', '2');
    stampPostAttempts(retried, 2);
    const ledger = recipePosterOver({
      async post() {
        throw retried;
      },
    });
    await expect(
      runFundingTick(
        {
          rates: fixedRate('0.0001', 'm1:retried-short'),
          positions: positionsOf(longShort()),
          periods,
          margins,
          maxAbsRate: FIXTURE_FUNDING_MAX_ABS,
          ledger,
        },
        'm1',
      ),
    ).rejects.toThrow(/Insufficient USDT/);
    expect(await periods.isSettled('m1:retried-short')).toBe(false);
    expect(margins.applied()).toHaveLength(0);
  });
});
