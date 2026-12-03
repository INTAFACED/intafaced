import { describe, expect, it } from 'vitest';
import { outsideReportSchema, railBalanceSnapshotSchema, railStatementSchema } from './ledger-reconciliation.js';

const AS_OF = '2026-12-03T00:00:00.000Z';
const DUPLICATE_BALANCES = [
  { assetId: 'USDC', amount: '-900' },
  { assetId: 'USDC', amount: '-100' },
];
const DISTINCT_BALANCES = [
  { assetId: 'USDC', amount: '-900' },
  { assetId: 'USDT', amount: '-100' },
];

describe('ledger reconciliation outside balances uniqueness (#12629)', () => {
  it('refuses a repeated assetId in railBalanceSnapshotSchema and accepts distinct assets', () => {
    const dup = railBalanceSnapshotSchema.safeParse({ source: 'rail', asOf: AS_OF, balances: DUPLICATE_BALANCES });
    expect(dup.success).toBe(false);
    if (!dup.success) {
      expect(dup.error.issues[0]?.path).toEqual(['balances']);
      expect(dup.error.issues[0]?.message).toBe('asset ids must be unique');
    }
    expect(railBalanceSnapshotSchema.safeParse({ source: 'rail', asOf: AS_OF, balances: DISTINCT_BALANCES }).success).toBe(true);
  });

  it('refuses a repeated assetId in railStatementSchema and accepts distinct assets', () => {
    const dup = railStatementSchema.safeParse({
      source: 'rail',
      rail: 'crypto-native',
      asOf: AS_OF,
      balances: DUPLICATE_BALANCES,
    });
    expect(dup.success).toBe(false);
    if (!dup.success) {
      expect(dup.error.issues[0]?.path).toEqual(['balances']);
      expect(dup.error.issues[0]?.message).toBe('asset ids must be unique');
    }
    expect(
      railStatementSchema.safeParse({
        source: 'rail',
        rail: 'crypto-native',
        asOf: AS_OF,
        balances: DISTINCT_BALANCES,
      }).success,
    ).toBe(true);
  });

  it('refuses a repeated assetId in outsideReportSchema and accepts distinct assets or not reported', () => {
    const dup = outsideReportSchema.safeParse({
      source: 'report',
      reporter: 'venue',
      place: 'hl-main',
      asOf: AS_OF,
      balances: DUPLICATE_BALANCES,
    });
    expect(dup.success).toBe(false);
    expect(
      outsideReportSchema.safeParse({
        source: 'report',
        reporter: 'venue',
        place: 'hl-main',
        asOf: AS_OF,
        balances: DISTINCT_BALANCES,
      }).success,
    ).toBe(true);
    expect(
      outsideReportSchema.safeParse({
        source: 'report',
        reporter: 'venue',
        place: 'hl-main',
        reported: false,
      }).success,
    ).toBe(true);
  });
});
