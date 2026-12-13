import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { VenueOrder } from '@intafaced/venue-contracts';
import type { SubmitRequest } from '@intafaced/venue-adapter';
import { venueOrderToExecution } from './oms-trade-submit.js';

const now = new Date('2026-08-17T12:00:00.000Z');

function request(): SubmitRequest {
  return {
    symbol: 'BTC/USDT',
    side: 'buy',
    amount: parseAmount('1'),
    limitPrice: parseAmount('100'),
    clientOrderId: 'oms-street',
  };
}

function order(over: Partial<VenueOrder>): VenueOrder {
  return {
    venueId: 'street',
    venueOrderId: 'v-1',
    clientOrderId: 'oms-street',
    symbol: 'BTC/USDT',
    side: 'buy',
    type: 'limit',
    price: parseAmount('100'),
    amount: parseAmount('1'),
    filled: parseAmount('1'),
    remaining: parseAmount('0'),
    averagePrice: parseAmount('100'),
    status: 'filled',
    feePaid: parseAmount('0.1'),
    feeAsset: 'USDT',
    createdAt: now,
    observedAt: now,
    ...over,
  };
}

describe('venueOrderToExecution', () => {
  it('does not report a cancel or expiry that already filled some size as a failed execution', () => {
    for (const status of ['canceled', 'expired'] as const) {
      const ex = venueOrderToExecution(
        order({
          status,
          filled: parseAmount('0.4'),
          remaining: parseAmount('0.6'),
          averagePrice: parseAmount('99'),
          feePaid: parseAmount('0.01'),
          feeAsset: 'USDT',
        }),
        request(),
      );
      expect(ex.status).toBe('partial');
      expect(ex.filledAmount).toBe(parseAmount('0.4'));
      expect(ex.averagePrice).toBe(parseAmount('99'));
    }

    const rejected = venueOrderToExecution(
      order({
        status: 'rejected',
        filled: parseAmount('0.4'),
        remaining: parseAmount('0.6'),
        averagePrice: parseAmount('99'),
      }),
      request(),
    );
    expect(rejected.status).toBe('rejected');
    expect(rejected.filledAmount).toBe(parseAmount('0.4'));
  });
});
