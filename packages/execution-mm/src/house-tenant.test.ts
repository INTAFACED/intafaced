import { describe, expect, it } from 'vitest';
import { pinHouseTenantTarget } from './house-tenant.js';

describe('pinHouseTenantTarget — D26-P0-01 Q1 EXTERNAL-ONLY', () => {
  it('refuses pointing the house tenant at our matching book', () => {
    const result = pinHouseTenantTarget({ venueId: 'matching', kind: 'internal' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('internal_matching_book');
    expect(result.kind).toBe('internal');
    expect(result.detail).toMatch(/EXTERNAL-ONLY/);
    expect(result.detail).toMatch(/matching book/);
  });

  it('refuses an empty venueId as invalid_venue (sister house-tenant trim().length===0)', () => {
    expect(pinHouseTenantTarget({ venueId: '', kind: 'external-cex' }).ok).toBe(false);
    const result = pinHouseTenantTarget({ venueId: '', kind: 'external-cex' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid_venue');
    expect(result.kind).toBe('external-cex');
    expect(result.detail).toMatch(/non-empty/);
  });
});
