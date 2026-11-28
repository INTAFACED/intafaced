/**
 * Unit card — consolidated trade.futures policy honesty door
 * 1. Promise: jobs defaults off, insurance empty blocks list, ADL copy without invented thresholds
 * 2. Break: describeFuturesPolicy omits insurance or ADL law
 * 3. Done bar: router mounts futures.policy → describeFuturesPolicy({})
 * 4. Class N
 * 5. Paths: svc-trade/src/futures/futures-policy.ts, router.ts
 */

import { describe, expect, it } from 'vitest';
import {
  ADL_DISCLOSURE_COPY,
  ADL_DISCLOSURE_VERSION,
  describeFuturesPolicy,
  presentFuturesJobsCapabilityNote,
  presentInsuranceListingPolicy,
} from './futures-policy.js';
import { publicTradeCaller } from './testing/doors.js';
import { createTradeRouter } from '../router.js';
import type { TradeService } from '../spot/trade-service.js';

describe('describeFuturesPolicy — trade.futures honesty door', () => {
  it('combines jobs capability, insurance listing, and ADL disclosure constants', () => {
    const policy = describeFuturesPolicy({});
    expect(policy.jobs).toEqual(presentFuturesJobsCapabilityNote({}));
    expect(policy.insuranceListing).toEqual(presentInsuranceListingPolicy());
    expect(policy.adlDisclosure.version).toBe(ADL_DISCLOSURE_VERSION);
    expect(policy.adlDisclosure).not.toHaveProperty('requiredCode');
    expect(policy.adlDisclosure.copy).toBe(ADL_DISCLOSURE_COPY);
    expect(policy.adlDisclosure.inventsThresholds).toBe(false);
    expect(policy.adlDisclosure.inventsRanking).toBe(false);
    expect(policy.datedFutures.inventsLastTradeSettlement).toBe(false);
    expect(policy.datedFutures.infersStyleFromSymbol).toBe(false);
    expect(policy.datedFutures.expiryRequiredCode).toBe('trade.dated_futures_expiry_required');
    expect(policy.datedFutures.settlementPriceUnsetCode).toBe('trade.dated_futures_settlement_price_unset');
    expect(ADL_DISCLOSURE_COPY.toLowerCase()).toContain('last-resort');
    expect(ADL_DISCLOSURE_COPY).not.toMatch(/\d+\s*%/);
  });

  it('reflects explicit jobs flags when provided', () => {
    const policy = describeFuturesPolicy({ jobsEnabled: true, orderableEnabled: true, fundingMarketCount: 3 });
    expect(policy.jobs.jobsEnabled).toBe(true);
    expect(policy.jobs.orderableEnabled).toBe(true);
    expect(policy.jobs.fundingMarketCount).toBe(3);
    expect(policy.jobs.ladderNumbers).toBe('d3_unset');
    expect(JSON.stringify(policy.jobs)).not.toMatch(/venueId|symbols/);
  });
});

describe('futures.policy route (trade.futures honesty door)', () => {
  it('router mounts describeFuturesPolicy on futures.policy', async () => {
    // An anonymous caller reads the door; it answers exactly the policy summary with no flags set.
    expect(await publicTradeCaller().futures.policy()).toEqual(describeFuturesPolicy({}));
    // It is a public query, and it answers the no-flags summary whatever the service holds: a trade service that
    // refuses every read is never asked, so no flag of the service's reaches it.
    const procedure = (createTradeRouter({} as TradeService)._def.procedures as unknown as Record<string, { _def: { type: string } }>)[
      'futures.policy'
    ];
    expect(procedure?._def.type).toBe('query');
    const asked: string[] = [];
    const refusing = new Proxy({} as TradeService, {
      get(_target, key) {
        asked.push(String(key));
        throw new Error(`futures.policy read the trade service (${String(key)})`);
      },
    });
    expect(await publicTradeCaller(refusing).futures.policy()).toEqual(describeFuturesPolicy({}));
    expect(asked.filter((key) => key !== 'then')).toEqual([]);
  });
});
