import { describe, expect, it } from 'vitest';
import { type Amount, parseAmount as amt } from '@intafaced/ledger-client';
import type { SorCostTerms, VenueKind } from '@intafaced/venue-adapter';
import type { RestLatencyGrade } from '@intafaced/venue-contracts';
import { scanExternalCrossExchangeArb, type ArbVenueQuote, type ScanExternalArbInput, type ScanExternalArbResult } from './arbitrage.js';

const FRESH_NOW_MS = 1_000_000;
const OWNER_MAX_QUOTE_AGE_MS = 5_000;

function graded(letter: 'A' | 'B' | 'C' | 'D' | 'F' = 'A'): RestLatencyGrade {
  return {
    venueId: 'v',
    measurement: 'rest-round-trip',
    grade: letter,
    provisional: false,
    samples: 20,
    p50Ms: 30,
    p95Ms: 40,
    rejectRateBps: 0,
    errorRateBps: 0,
    staleMs: 0,
    reasons: [],
  };
}

function completeTerms(over: Partial<SorCostTerms> = {}): SorCostTerms {
  return {
    feeBps: 5,
    expectedImpactBps: 2,
    transferCostBps: 1,
    latencyGrade: graded(),
    ...over,
  };
}

function q(over: { venueId: string; kind: VenueKind; price: string | null; amount?: Amount; asOfMs?: number | null }): ArbVenueQuote {
  return {
    venueId: over.venueId,
    kind: over.kind,
    price: over.price === null ? null : amt(over.price),
    amount: over.amount ?? amt('1'),
    asOfMs: over.asOfMs === undefined ? FRESH_NOW_MS : over.asOfMs,
  };
}

function scanArb(
  input: Omit<ScanExternalArbInput, 'nowMs' | 'maxQuoteAgeMs'> & Partial<Pick<ScanExternalArbInput, 'nowMs' | 'maxQuoteAgeMs'>>,
): ScanExternalArbResult {
  return scanExternalCrossExchangeArb({
    nowMs: FRESH_NOW_MS,
    maxQuoteAgeMs: OWNER_MAX_QUOTE_AGE_MS,
    ...input,
  });
}

describe('scanExternalCrossExchangeArb — D26-P1-X4', () => {
  it('contemplated amount 0n refuses insufficient_size and is not emitted', () => {
    const result = scanArb({
      symbol: 'BTC/USDT',
      amount: 0n,
      quotes: [
        q({ venueId: 'a', kind: 'external-cex', price: '100', amount: amt('10') }),
        q({ venueId: 'b', kind: 'external-cex', price: '102', amount: amt('10') }),
      ],
      costTermsByVenue: {
        a: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
        b: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
      },
      inventory: { prePositionedByVenue: { a: true, b: true } },
    });

    expect(result.opportunities).toHaveLength(0);
    expect(result.refused.some((r) => r.ok === false && r.reason === 'insufficient_size')).toBe(true);
  });

  it('negative contemplated amount refuses insufficient_size and is not emitted', () => {
    const result = scanArb({
      symbol: 'BTC/USDT',
      amount: amt('-1'),
      quotes: [
        q({ venueId: 'a', kind: 'external-cex', price: '100', amount: amt('10') }),
        q({ venueId: 'b', kind: 'external-cex', price: '102', amount: amt('10') }),
      ],
      costTermsByVenue: {
        a: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
        b: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
      },
      inventory: { prePositionedByVenue: { a: true, b: true } },
    });

    expect(result.opportunities).toHaveLength(0);
    expect(result.refused.some((r) => r.ok === false && r.reason === 'insufficient_size')).toBe(true);
  });

  it('positive contemplated amount passes the size check when both quotes are large enough', () => {
    const amount = amt('1');
    const result = scanArb({
      symbol: 'BTC/USDT',
      amount,
      quotes: [
        q({ venueId: 'a', kind: 'external-cex', price: '100', amount: amt('10') }),
        q({ venueId: 'b', kind: 'external-cex', price: '102', amount: amt('10') }),
      ],
      costTermsByVenue: {
        a: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
        b: completeTerms({ feeBps: 0, expectedImpactBps: 0, transferCostBps: 0 }),
      },
      inventory: { prePositionedByVenue: { a: true, b: true } },
    });

    expect(result.opportunities).toHaveLength(1);
    expect(result.opportunities[0]).toMatchObject({ ok: true, amount });
    expect(result.refused.some((r) => r.reason === 'insufficient_size')).toBe(false);
  });
});
