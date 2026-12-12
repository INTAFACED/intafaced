import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { startBasketParent } from './oms-basket-start.js';

const OP = '33333333-3333-4333-8333-333333333333';
const MATCHING_OPEN = { venueHalted: false } as const;
const JOBS_ON = { enabled: true } as const;
const CREDIT = '100';
const REMAINING = '1.25';
const NOW = new Date('2026-09-01T12:00:00.000Z');
const LEGS = [
  { name: 'BTC', qty: '0.5' },
  { name: 'ETH', qty: '2' },
] as const;

function base(over: Partial<Parameters<typeof startBasketParent>[0]> = {}) {
  return {
    parentClientOrderId: 'p-basket',
    kind: 'basket',
    approved: true,
    legs: [...LEGS],
    partialFailurePolicy: 'refuse_all',
    credit: CREDIT,
    remaining: REMAINING,
    operatorId: OP,
    jobs: JOBS_ON,
    matchingVenueHalt: MATCHING_OPEN,
    now: NOW,
    ...over,
  };
}

describe('startBasketParent', () => {
  it('refuses status paper even when approved is true, and does not start', () => {
    const result = startBasketParent(base({ approved: true, status: 'paper' }));
    expect(result).toMatchObject({
      ok: false,
      reason: 'not_approved',
    });
    expect(result).not.toMatchObject({ started: true, status: 'running' });
  });

  it('refuses a negative residual.remaining and does not copy it onto the started parent', () => {
    const negative = '-1.25';
    const result = startBasketParent(base({ remaining: negative }));
    expect(parseAmount(negative) < 0n).toBe(true);
    expect(result).toMatchObject({
      ok: false,
      reason: 'missing_residual',
    });
    expect(result).not.toMatchObject({
      started: true,
      residual: { remaining: formatAmount(parseAmount(negative)) },
    });
  });
});
