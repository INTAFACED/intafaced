import { describe, expect, it } from 'vitest';
import { allowsPersistenceClaim, allowsQuietMarketBook } from './capture-lake-policy.js';

describe('capture-lake policy enforcement', () => {
  it('allows quiet-market book only when adapter is present and id-matched', () => {
    expect(allowsQuietMarketBook(true, true)).toBe(true);
    expect(allowsQuietMarketBook(false, true)).toBe(false);
    expect(allowsQuietMarketBook(true, false)).toBe(false);
    expect(allowsQuietMarketBook(false, false)).toBe(false);
  });

  it('refuses persistence claims in in-memory capture', () => {
    expect(allowsPersistenceClaim('tsdb')).toBe(false);
    expect(allowsPersistenceClaim('retention')).toBe(false);
    expect(allowsPersistenceClaim('compose')).toBe(false);
  });
});
