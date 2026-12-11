import { describe, expect, it } from 'vitest';
import { describeVenueAggregationPolicy } from './factory-policy.js';
import * as fabric from '../index.js';


describe('factory-policy public door — fabric export seal', () => {
  it('fabric/index exports the factory policy door itself', () => {
    expect(fabric.describeVenueAggregationPolicy).toBe(describeVenueAggregationPolicy);
    expect(fabric.describeVenueAggregationPolicy().inventsVenueList).toBe(false);
  });
});
