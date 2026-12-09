import { describe, expect, it } from 'vitest';
import { parseAmount as amt, formatAmount } from '@intafaced/ledger-client';
import { planFundingSettlement } from './funding-settlement.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

const pos = (positionId: string, side: 'long' | 'short', userId = A) => ({
  positionId,
  userId,
  side,
  size: amt('1'),
  entryPrice: amt('50000'),
  marginAsset: 'USDT',
});

describe('funding-settlement planner', () => {
  it('caps a payer share at its available margin pot and skips a zero-margin payer', () => {
    // 1 BTC * 50k * 0.0001 = 5 USDT owed per long; L1 has 10, L2 has 2 (capped), L3 has 0 (skipped).
    const legs = planFundingSettlement({
      periodId: 'm1:margin-cap',
      marketId: 'm1',
      rate: '0.0001',
      maxAbsRate: '1',
      positions: [
        { ...pos('L1', 'long'), margin: amt('10') },
        { ...pos('L2', 'long'), margin: amt('2') },
        { ...pos('L3', 'long'), margin: 0n },
        { ...pos('S1', 'short', B), size: amt('2') },
        { ...pos('S2', 'short', B), size: amt('1') },
      ],
    });
    const sumFor = (payerId: string) => legs.filter((l) => l.payerPositionId === payerId).reduce((a, l) => a + l.amount, 0n);
    expect(formatAmount(sumFor('L1'))).toBe('5');
    expect(formatAmount(sumFor('L2'))).toBe('2');
    expect(sumFor('L3')).toBe(0n);
    const totalPaid = legs.reduce((a, l) => a + l.amount, 0n);
    expect(formatAmount(totalPaid)).toBe('7');
  });
});
