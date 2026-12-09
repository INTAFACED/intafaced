/**
 * R-E5 money proof — options exercise / assignment / expiry mill.
 *
 * Blank TRADE_OPTIONS_SETTLEMENT_FIXING / settlement asset refuses by name
 * with zero posts. Owner decimal classifies; last trade / mark ignored.
 * No ledger-client options recipe exists (PX-S08-O02) — mill never posts.
 * Listing still refuses blank law/fixing (R-E8 SOCKET). router.ts not recut.
 */
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { OPTIONS_FIXING_UNCONFIGURED } from './options-listing.js';
import { runOptionsExerciseJob } from './options-exercise.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const POS_LONG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const EXPIRY = new Date('2026-12-26T08:00:00.000Z');
const AFTER = new Date('2026-12-26T08:00:01.000Z');
const P0_05_LAW = 'd26-p0-05-adr-published';

function longCall() {
  return { positionId: POS_LONG, userId: ALICE, side: 'long' as const, size: amt('1') };
}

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
