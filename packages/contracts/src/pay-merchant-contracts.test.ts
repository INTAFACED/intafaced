import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { payHaltStatusSchema, payHaltOperatorStatusSchema } from './index.js';

const merchantId = randomUUID();

describe('pay contracts: halts', () => {
  it('the merchant-facing status carries no operator reason, founder id or trip source', () => {
    const full = {
      scope: 'payout',
      target: { level: 'merchant', merchantId },
      halted: true,
      reason: 'suspected fraud ring',
      source: 'operator',
      actorUserId: randomUUID(),
      version: '3',
      changedAt: '2026-10-15T00:00:00Z',
    };
    expect(
      payHaltOperatorStatusSchema.safeParse({ readable: true, autoTrip: { enabled: false, consecutiveFailures: null }, states: [full] })
        .success,
    ).toBe(true);
    expect(payHaltStatusSchema.safeParse({ readable: true, states: [full] }).success).toBe(false);
    const safe = { scope: full.scope, target: full.target, halted: full.halted, changedAt: full.changedAt };
    expect(payHaltStatusSchema.safeParse({ readable: true, states: [safe] }).success).toBe(true);
  });
});
