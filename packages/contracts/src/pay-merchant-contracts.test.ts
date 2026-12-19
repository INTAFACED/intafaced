import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  PAY_HALT_ERROR_CODES,
  PAY_HALT_SCOPES,
  conversionLateFillBookProposeInputSchema,
  conversionLateFillProposeInputSchema,
  conversionQuoteInputSchema,
  conversionResolveConfirmInputSchema,
  conversionResolveProposeInputSchema,
  founderControlAuditEntrySchema,
  founderControlAuditListInputSchema,
  founderPendingChangeSchema,
  founderPendingChangeListInputSchema,
  merchantTierSummarySchema,
  payPayoutFeeSchema,
  payCapSchema,
  payHaltStatusSchema,
  payHaltOperatorStatusSchema,
  payHaltTargetSchema,
} from './index.js';

const merchantId = randomUUID();

describe('pay contracts: money and ids', () => {
  it('conversion and caps refuse a numeric amount', () => {
    const quote = { merchantId, settlementId: randomUUID(), fromAsset: 'USD', toAsset: 'USDT' };
    expect(conversionQuoteInputSchema.safeParse({ ...quote, fromAmount: '10' }).success).toBe(true);
    expect(conversionQuoteInputSchema.safeParse({ ...quote, fromAmount: 10 }).success).toBe(false);
    const resolve = { requestId: randomUUID(), conversionId: randomUUID(), reason: 'venue evidence' };
    expect(conversionResolveProposeInputSchema.safeParse(resolve).success).toBe(true);
    expect(conversionResolveProposeInputSchema.safeParse({ ...resolve, amount: '1' }).success).toBe(false);
    const confirm = {
      requestId: randomUUID(),
      decision: 'confirm' as const,
      reason: 'venue evidence',
      expectedChangeHash: `sha256:${'ab'.repeat(32)}`,
    };
    expect(conversionResolveConfirmInputSchema.safeParse(confirm).success).toBe(true);
    expect(conversionResolveConfirmInputSchema.safeParse({ ...confirm, filledFromAmount: '1' }).success).toBe(false);
    const lateFill = {
      requestId: randomUUID(),
      auditId: randomUUID(),
      settlement: 'customer made whole outside the book',
      reason: 'reviewed',
    };
    expect(conversionLateFillProposeInputSchema.safeParse(lateFill).success).toBe(true);
    expect(conversionLateFillProposeInputSchema.safeParse({ ...lateFill, filled: '1' }).success).toBe(false);
    expect(conversionLateFillProposeInputSchema.safeParse({ ...lateFill, settlement: '   ' }).success).toBe(false);
    const lateFillBook = { requestId: randomUUID(), auditId: randomUUID(), reason: 'book the venue fill' };
    expect(conversionLateFillBookProposeInputSchema.safeParse(lateFillBook).success).toBe(true);
    expect(conversionLateFillBookProposeInputSchema.safeParse({ ...lateFillBook, filled: '1' }).success).toBe(false);
    expect(conversionLateFillBookProposeInputSchema.safeParse({ ...lateFillBook, fromAmount: '100' }).success).toBe(false);
    expect(payCapSchema.safeParse({ kind: 'daily_intake', assetCode: 'USD', limit: 1000 }).success).toBe(false);
    expect(payCapSchema.safeParse({ kind: 'beneficiaries_per_day', limit: 5 }).success).toBe(true);
  });
});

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

  it('covers intake, conversion, payout, settlement at global and merchant level', () => {
    expect([...PAY_HALT_SCOPES]).toEqual(['intake', 'conversion', 'payout', 'settlement']);
    expect(payHaltTargetSchema.safeParse({ level: 'global' }).success).toBe(true);
    expect(payHaltTargetSchema.safeParse({ level: 'merchant', merchantId }).success).toBe(true);
    expect(payHaltTargetSchema.safeParse({ level: 'merchant' }).success).toBe(false);
    expect(payHaltTargetSchema.safeParse({ level: 'user', userId: merchantId }).success).toBe(true);
    expect(payHaltTargetSchema.safeParse({ level: 'user' }).success).toBe(false);
    expect(payHaltTargetSchema.safeParse({ level: 'rail', railId: 'crypto-native' }).success).toBe(true);
    expect(payHaltTargetSchema.safeParse({ level: 'rail', railId: 'Bad Rail' }).success).toBe(false);
    expect(PAY_HALT_ERROR_CODES).toEqual([
      'pay.halt_store_unavailable',
      'pay.halt_target_not_found',
      'pay.halt_target_unsupported',
      'pay.halt_target_unknown_rail',
    ]);
  });
});

describe('founder merchant names', () => {
  it('a tier publishes its own fees and a payout fee that is only ever not_charged or unpublished', () => {
    const tier = {
      id: 'test-tier',
      name: 'TEST VALUE',
      archetype: 'standard' as const,
      caps: [{ kind: 'beneficiaries_per_day' as const, limit: 1 }],
      reserve: null,
      fees: [
        {
          assetCode: 'USDT',
          bands: [{ fromAmount: '0', feeBps: 250, flatFee: null }],
          spreadBps: null,
          roundingBeneficiary: 'platform' as const,
          minFee: null,
          maxFee: null,
          version: '1',
        },
      ],
      payoutFee: { kind: 'not_charged' as const },
      version: '1',
    };
    expect(merchantTierSummarySchema.parse(tier)).toEqual(tier);
    expect(merchantTierSummarySchema.parse({ ...tier, payoutFee: null }).payoutFee).toBeNull();
    const { payoutFee: _omit, ...withoutPayout } = tier;
    expect(merchantTierSummarySchema.safeParse(withoutPayout).success).toBe(false);
    expect(merchantTierSummarySchema.safeParse({ ...tier, payoutFee: { kind: 'charged', amount: '1' } }).success).toBe(false);
    expect(merchantTierSummarySchema.safeParse({ ...tier, payoutFee: { kind: 'not_charged', amount: '0' } }).success).toBe(false);
    expect(payPayoutFeeSchema.safeParse({ kind: 'free' }).success).toBe(false);
    const { spreadBps: _spread, ...feeOnlyRow } = tier.fees[0]!;
    const feeOnly = merchantTierSummarySchema.parse({ ...tier, fees: [feeOnlyRow] });
    expect(feeOnly.fees[0]).not.toHaveProperty('spreadBps');
    expect(merchantTierSummarySchema.parse({ ...tier, fees: [{ ...feeOnlyRow, spreadBps: 35 }] }).fees[0]?.spreadBps).toBe(35);
    expect(merchantTierSummarySchema.safeParse({ ...tier, fees: [{ ...feeOnlyRow, spreadBps: '35' }] }).success).toBe(false);
    expect(merchantTierSummarySchema.safeParse({ ...tier, fees: [{ ...tier.fees[0], minFee: 1 }] }).success).toBe(false);
  });
});

describe('pay contracts: founder cursors and destination reveal', () => {
  const max = '9223372036854775807';
  const over = '9223372036854775808';

  it('an audit or pending-change cursor must be a bigint, including the 19-digit maximum', () => {
    expect(founderControlAuditEntrySchema.shape.seq.safeParse('abc').success).toBe(false);
    expect(founderPendingChangeSchema.shape.seq.safeParse('abc').success).toBe(false);
    for (const schema of [founderControlAuditListInputSchema, founderPendingChangeListInputSchema]) {
      expect(schema.safeParse({ limit: 1, cursor: '1' }).success).toBe(true);
      expect(schema.safeParse({ limit: 1, cursor: max }).success).toBe(true);
      expect(schema.safeParse({ limit: 1, cursor: over }).success).toBe(false);
      expect(schema.safeParse({ limit: 1, cursor: '9999999999999999999' }).success).toBe(false);
      expect(schema.safeParse({ limit: 1, cursor: 'abc' }).success).toBe(false);
      expect(schema.safeParse({ limit: 1 }).success).toBe(true);
    }
  });
});
