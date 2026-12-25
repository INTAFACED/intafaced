import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { KycTier } from '@intafaced/config';
import { KYC_CAPABILITIES, type KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { evaluateKycCapabilityState, parseKycCapabilitiesByLevel } from '../kyc/capabilities.js';
import { effectiveKycTier } from '../kyc/open-level.js';
import { readTradingRestriction } from './trading-restriction-door.js';

const USER = '11111111-1111-4111-8111-111111111111';
const CAPABILITY_MAP = parseKycCapabilitiesByLevel(
  JSON.stringify({ basic: ['custody_crypto', 'transfer_crypto', 'trade_crypto'], full: ['custody_fiat', 'transfer_fiat'] }),
);

interface MockRow {
  id: string;
  restricted: boolean;
  self_frozen: boolean;
  email_verified_at: Date | null;
  rank_xp: string | null;
  recorded_tier: KycTier;
  trading_cleared: boolean;
  screening_held: boolean;
  trade_crypto_state: KycCapabilityState | null;
}

function mockSql(rows: MockRow[]) {
  const queries: string[] = [];
  const sql: Sql = (async (strings: TemplateStringsArray) => {
    queries.push(strings.join('?'));
    return rows;
  }) as never;
  return { sql, queries };
}

function baseRow(over: Partial<MockRow> = {}): MockRow {
  return {
    id: USER,
    restricted: false,
    self_frozen: false,
    email_verified_at: null,
    rank_xp: '0',
    recorded_tier: 'none',
    trading_cleared: false,
    screening_held: false,
    trade_crypto_state: null,
    ...over,
  };
}

describe('effectiveKycTier and evaluateKycCapabilityState', () => {
  it('preserves openLevel semantics including screening holds and never downgrades institutional', () => {
    expect(effectiveKycTier({ recorded: 'none', openLevel: null, screeningHeld: false })).toBe('none');
    expect(effectiveKycTier({ recorded: 'basic', openLevel: null, screeningHeld: true })).toBe('basic');
    expect(effectiveKycTier({ recorded: 'none', openLevel: 'full', screeningHeld: false })).toBe('full');
    expect(effectiveKycTier({ recorded: 'basic', openLevel: 'full', screeningHeld: false })).toBe('full');
    expect(effectiveKycTier({ recorded: 'none', openLevel: 'full', screeningHeld: true })).toBe('none');
    expect(effectiveKycTier({ recorded: 'basic', openLevel: 'full', screeningHeld: true })).toBe('basic');
    expect(effectiveKycTier({ recorded: 'institutional', openLevel: 'full', screeningHeld: false })).toBe('institutional');
    expect(effectiveKycTier({ recorded: 'institutional', openLevel: 'full', screeningHeld: true })).toBe('institutional');
  });

  it('preserves capability mapping, lapsed tier expiry, trading clearance, pending and explicit deactivation', () => {
    const empty = new Map();
    expect(evaluateKycCapabilityState(empty, 'trade_crypto', { heldTier: 'full', alsoHeld: ['trade_crypto'], rowState: 'active' })).toBe(
      'unrequested',
    );
    expect(evaluateKycCapabilityState(empty, 'trade_crypto', { heldTier: 'full', rowState: 'pending' })).toBe('pending');
    expect(evaluateKycCapabilityState(empty, 'trade_crypto', { heldTier: 'full', rowState: 'inactive' })).toBe('inactive');

    expect(evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', { heldTier: 'none', rowState: null })).toBe('unrequested');
    expect(evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', { heldTier: 'none', rowState: 'pending' })).toBe('pending');
    // Lapsed level: stale 'active' capability row does not grant access when tier expired.
    expect(evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', { heldTier: 'none', rowState: 'active' })).toBe('unrequested');
    expect(evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', { heldTier: 'basic', rowState: null })).toBe('active');
    expect(
      evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', { heldTier: 'none', alsoHeld: ['trade_crypto'], rowState: null }),
    ).toBe('active');
    expect(
      evaluateKycCapabilityState(CAPABILITY_MAP, 'trade_crypto', {
        heldTier: 'full',
        alsoHeld: ['trade_crypto'],
        rowState: 'inactive',
      }),
    ).toBe('inactive');
  });
});

describe('readTradingRestriction single-SQL KYC mode', () => {
  const rank = { feeDiscountBpsForXp: (xp: string | bigint | null | undefined) => (BigInt(xp ?? 0) >= 1500n ? 50 : 0) };

  it('executes 0 queries for malformed UUID and 1 query for missing user', async () => {
    const { sql, queries } = mockSql([]);
    expect(await readTradingRestriction(sql, 'not-a-uuid', { rank, kyc: { capabilities: CAPABILITY_MAP } })).toBeNull();
    expect(queries).toHaveLength(0);

    expect(await readTradingRestriction(sql, USER, { rank, kyc: { capabilities: CAPABILITY_MAP } })).toBeNull();
    expect(queries).toHaveLength(1);
  });

  it('skips trading_checks when openLevel is null and includes it when openLevel is full, always in 1 SQL query', async () => {
    const closed = mockSql([baseRow({ recorded_tier: 'basic', email_verified_at: new Date(), rank_xp: '1500' })]);
    expect(
      await readTradingRestriction(closed.sql, USER.toUpperCase(), {
        rank,
        kyc: { capabilities: CAPABILITY_MAP, openLevel: null },
      }),
    ).toEqual({
      userId: USER,
      restricted: false,
      selfFrozen: false,
      emailProof: 'accepted',
      rankFeeDiscountBps: 50,
      tradeCrypto: 'active',
    });
    expect(closed.queries).toHaveLength(1);
    expect(closed.queries[0]).not.toContain('trading_checks');

    const opened = mockSql([baseRow({ recorded_tier: 'none', screening_held: false })]);
    expect(
      await readTradingRestriction(opened.sql, USER, {
        rank,
        kyc: { capabilities: CAPABILITY_MAP, openLevel: 'full' },
      }),
    ).toMatchObject({ tradeCrypto: 'active' });
    expect(opened.queries).toHaveLength(1);
    expect(opened.queries[0]).toContain('trading_checks');

    const held = mockSql([baseRow({ recorded_tier: 'none', screening_held: true, trade_crypto_state: 'pending' })]);
    expect(
      await readTradingRestriction(held.sql, USER, {
        rank,
        kyc: { capabilities: CAPABILITY_MAP, openLevel: () => 'full' },
      }),
    ).toMatchObject({ tradeCrypto: 'pending' });
    expect(held.queries).toHaveLength(1);
  });

  it('evaluates trading clearance, expired tier, explicit deactivation, and restriction flags in 1 SQL query', async () => {
    const cleared = mockSql([baseRow({ trading_cleared: true, restricted: true, self_frozen: true })]);
    expect(await readTradingRestriction(cleared.sql, USER, { kyc: { capabilities: CAPABILITY_MAP } })).toEqual({
      userId: USER,
      restricted: true,
      selfFrozen: true,
      emailProof: 'missing',
      tradeCrypto: 'active',
    });
    expect(cleared.queries).toHaveLength(1);

    const expired = mockSql([baseRow({ recorded_tier: 'none', trading_cleared: false, trade_crypto_state: 'active' })]);
    expect(await readTradingRestriction(expired.sql, USER, { kyc: { capabilities: CAPABILITY_MAP } })).toMatchObject({
      tradeCrypto: 'unrequested',
    });
    expect(expired.queries).toHaveLength(1);

    const deactivated = mockSql([baseRow({ recorded_tier: 'full', trading_cleared: true, trade_crypto_state: 'inactive' })]);
    expect(await readTradingRestriction(deactivated.sql, USER, { kyc: { capabilities: CAPABILITY_MAP, openLevel: 'full' } })).toMatchObject(
      {
        tradeCrypto: 'inactive',
      },
    );
    expect(deactivated.queries).toHaveLength(1);
  });

  it('keeps custom listKycCapabilities injection working when passed', async () => {
    const { sql, queries } = mockSql([baseRow({ rank_xp: '1500' })]);
    let customCalls = 0;
    const result = await readTradingRestriction(sql, USER, {
      rank,
      kyc: { capabilities: CAPABILITY_MAP },
      listKycCapabilities: async () => {
        customCalls++;
        return {
          mapped: true,
          capabilities: KYC_CAPABILITIES.map((capability) => ({
            capability,
            state: capability === 'trade_crypto' ? 'inactive' : 'unrequested',
            grantedAt: 'basic',
            reasonCode: null,
            reasonText: null,
            changedAt: null,
          })),
        };
      },
    });
    expect(result).toEqual({
      userId: USER,
      restricted: false,
      selfFrozen: false,
      emailProof: 'missing',
      rankFeeDiscountBps: 50,
      tradeCrypto: 'inactive',
    });
    expect(queries).toHaveLength(1);
    expect(customCalls).toBe(1);
  });
});
