import { describe, expect, it } from 'vitest';
import { DEV_VENUE_ADDRESS, PUBLISHED_VENUE_ADDRESS, ZERO_VENUE_ADDRESS, clobHonesty } from './clob-honesty.js';

describe('Q-index — fixture ABI is not a live CLOB', () => {

  it('zero / blank is unset; DevVenue is fixture; operator-set non-dev is sovereign-venue', () => {
    expect(clobHonesty(null).kind).toBe('unset');
    expect(clobHonesty(ZERO_VENUE_ADDRESS).kind).toBe('unset');
    expect(clobHonesty(DEV_VENUE_ADDRESS).kind).toBe('fixture');
    const published = clobHonesty(PUBLISHED_VENUE_ADDRESS);
    expect(published).toEqual({ live: true, kind: 'sovereign-venue', reserves: false });
    expect(clobHonesty('0x1111111111111111111111111111111111111111')).toEqual({
      live: false,
      kind: 'unpublished',
      reserves: false,
    });
  });

});
