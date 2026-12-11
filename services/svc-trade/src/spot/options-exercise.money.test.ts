import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { tradeRouterPaths } from '../__tests__/entry.js';
import { TradeError } from './types.js';
import { OPTIONS_FIXING_UNCONFIGURED, OPTIONS_SETTLEMENT_LAW_UNSET, resolveOptionsListing } from './options-listing.js';
import { optionsAssignmentIdFor, optionsExerciseIdFor, optionsExpiryIdFor, runOptionsExerciseJob } from './options-exercise.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const POS_LONG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EXPIRY = new Date('2026-12-26T08:00:00.000Z');
const AFTER = new Date('2026-12-26T08:00:01.000Z');
const P0_05_LAW = 'd26-p0-05-adr-published';

function longCall() {
  return { positionId: POS_LONG, userId: ALICE, side: 'long' as const, size: amt('1') };
}

describe('options exercise hitch (source)', () => {
  it('router.ts not recut; mill never last-trade; listing refuse kept; no invented recipe', () => {
    expect(tradeRouterPaths().filter((path) => /exercis/i.test(path))).toEqual(['options.exercises']);
    expect(optionsExerciseIdFor(POS_LONG)).toBe(`option-exercise:${POS_LONG}`);
    expect(optionsAssignmentIdFor(POS_LONG)).toBe(`option-assign:${POS_LONG}`);
    expect(optionsExpiryIdFor(POS_LONG)).toBe(`option-expire:${POS_LONG}`);
    try {
      resolveOptionsListing({
        kind: 'options',
        settlementAssetLawConfigured: '',
        settlementFixingConfigured: 'owner-d7',
        optionType: 'call',
        strike: amt('100'),
        expiryAt: EXPIRY,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(TradeError);
      expect((err as TradeError).code).toBe(OPTIONS_SETTLEMENT_LAW_UNSET);
    }
    try {
      resolveOptionsListing({
        kind: 'options',
        settlementAssetLawConfigured: P0_05_LAW,
        settlementFixingConfigured: '',
        optionType: 'call',
        strike: amt('100'),
        expiryAt: EXPIRY,
      });
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(TradeError);
      expect((err as TradeError).code).toBe(OPTIONS_FIXING_UNCONFIGURED);
      expect((err as Error).message).toContain('TRADE_OPTIONS_SETTLEMENT_FIXING');
    }
  });
});


describe('options exercise mill (hermetic)', () => {





  it('blank owner decimal refuses fixing_unconfigured; last trade 1 is ignored', async () => {
    const ledger = new MemoryLedger();
    const result = await runOptionsExerciseJob({
      kind: 'options',
      optionType: 'call',
      optionStyle: 'european',
      strike: amt('100'),
      expiryAt: EXPIRY,
      now: AFTER,
      settlementAssetLawConfigured: P0_05_LAW,
      settlementFixingConfigured: 'owner-d7-stamp',
      ownerSettlementPrice: '',
      settlementAsset: 'USD',
      lastTradePrice: '1',
      markPrice: '2',
      positions: [longCall()],
      ledger,
    });
    expect(result.status).toBe('refused');
    if (result.status !== 'refused') return;
    expect(result.code).toBe(OPTIONS_FIXING_UNCONFIGURED);
    expect(result.posts).toEqual([]);
  });



});
