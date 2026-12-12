import { describe, expect, it } from 'vitest';
import { latencyGradeWire } from './oms-plan.js';
import { readArbOpportunities, type ArbOpportunityFeed, type ArbOpportunityFeedRead } from './arb-opportunities.js';

const NOW = 1_000_000;

const terms = (venueId: string) => ({ feeBps: 5, expectedImpactBps: 0, transferCostBps: 0, latencyGrade: latencyGradeWire(venueId) });

function testRead(asOfMs: number, overrides: Partial<ArbOpportunityFeedRead> = {}): ArbOpportunityFeedRead {
  return {
    quotes: [
      { venueId: 'binance', kind: 'external-cex', price: '100', amount: '1', asOfMs },
      { venueId: 'bybit', kind: 'external-cex', price: '101', amount: '1', asOfMs },
    ],
    costTermsByVenue: { binance: terms('binance'), bybit: terms('bybit') },
    inventory: { prePositionedByVenue: { binance: true, bybit: true } },
    maxQuoteAgeMs: 5_000,
    fundingRate: null,
    ...overrides,
  };
}

const feedOf = (read: ArbOpportunityFeedRead): ArbOpportunityFeed => ({ read: async () => read });

describe('readArbOpportunities (CB-execution-06)', () => {
  it('names a blank owner freshness window with its own typed code on every row, before stale_quote', async () => {
    const out = await readArbOpportunities({
      feed: feedOf(testRead(NOW, { maxQuoteAgeMs: null, fundingRate: '0.0001' })),
      symbol: 'BTC/USDT',
      amount: '1',
      nowMs: NOW,
    });
    if (out.status !== 'ok') throw new Error('expected ok');
    for (const row of out.rows) {
      expect(row.opportunities).toEqual([]);
      expect(row.refused[0]).toEqual({ code: 'freshness_window_unset', label: 'Price freshness window not set' });
    }
  });

  it('does not report the window as unset when the owner set it', async () => {
    const out = await readArbOpportunities({ feed: feedOf(testRead(NOW)), symbol: 'BTC/USDT', amount: '1', nowMs: NOW });
    if (out.status !== 'ok') throw new Error('expected ok');
    for (const row of out.rows) expect(row.refused.map((r) => r.code)).not.toContain('freshness_window_unset');
  });
});
