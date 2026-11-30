/**
 * Unit card — /health advertises DIRECTION:33 without inventing fund size
 * 1. Promise: insuranceListing.emptyPotBlocksLiveList true; targetSize owner_unset
 * 2. Break: /health omits the policy so ops infer a funded pot from ok:true
 * 3. Done bar: index.ts calls presentInsuranceListingPolicy
 * 4. Class N
 * 5. Paths: svc-trade/src/index.ts
 * 6. RED: no insuranceListing: presentInsuranceListingPolicy()
 * 7. Collision: #1869 listOpen pin
 */

import { describe, expect, it } from 'vitest';
import { presentInsuranceListingPolicy } from './insurance-listing-gate.js';
import { describeFuturesPolicy } from './futures-policy.js';
import { bootTrade } from '../__tests__/entry.js';

describe('insurance listing policy on /health', () => {
  it('live host mounts presentInsuranceListingPolicy on /health', () => {
    // The listing policy the host reports: an empty pot blocks a live list, and the target size stays the owner's.
    expect(presentInsuranceListingPolicy()).toEqual({ emptyPotBlocksLiveList: true, targetSize: 'owner_unset' });
    // The public policy door reports the same one.
    expect(describeFuturesPolicy({}).insuranceListing).toEqual(presentInsuranceListingPolicy());
  });
});

describe('the booted service reports the listing policy on /health', () => {
  it('GET /health carries exactly presentInsuranceListingPolicy(), from the entry’s own call to it', async () => {
    const booted = await bootTrade({}, { spy: { 'futures/insurance-listing-gate.js': ['presentInsuranceListingPolicy'] } });
    try {
      const before = booted.calls.presentInsuranceListingPolicy?.length ?? 0;
      const res = await booted.request('/health');
      expect(res.status).toBe(200);
      const health = (await res.json()) as { insuranceListing: unknown };
      expect(health.insuranceListing).toEqual(presentInsuranceListingPolicy());
      expect(health.insuranceListing).toEqual({ emptyPotBlocksLiveList: true, targetSize: 'owner_unset' });
      // The entry asks the gate on each /health, so the line is the gate's answer, not a copy made at boot.
      expect(booted.calls.presentInsuranceListingPolicy!.length).toBe(before + 1);
      expect(booted.results.presentInsuranceListingPolicy!.at(-1)).toEqual(health.insuranceListing);
    } finally {
      await booted.close();
    }
  }, 60_000);
});
