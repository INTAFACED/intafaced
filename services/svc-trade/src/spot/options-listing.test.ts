import { describe, expect, it } from 'vitest';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { OPTIONS_SETTLEMENT_LAW_UNSET, resolveOptionsListing } from './options-listing.js';
import { TradeError } from './types.js';

const expiry = new Date('2026-12-26T08:00:00.000Z');

describe('resolveOptionsListing — refuse until P0-05 + fixing + complete terms', () => {


  it('refuses options when P0-05 settlement asset law is unset (SOCKET §13)', () => {
    try {
      resolveOptionsListing({
        kind: 'options',
        settlementAssetLawConfigured: '',
        settlementFixingConfigured: 'owner-d7-opaque-id',
        optionType: 'call',
        strike: amt('90000'),
        expiryAt: expiry,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(TradeError);
      expect((err as TradeError).code).toBe(OPTIONS_SETTLEMENT_LAW_UNSET);
      expect((err as Error).message).toContain('settlement asset is not set');
      expect((err as Error).message).toContain('fixing source alone does not turn listing on');
    }
  });














});
