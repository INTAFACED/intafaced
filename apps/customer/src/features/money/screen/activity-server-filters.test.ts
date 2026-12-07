import { describe, expect, it } from 'vitest';
import { hasFilters, NO_FILTERS, serverOptions } from './activity-filter';

/** PF-activity-01 screen half: what the page asks the bank for (order, account, year, address). */

describe('filters the bank applies', () => {
  it('sends oldest first, one account, one UTC year and a long-enough address', () => {
    const f = { ...NO_FILTERS, sort: 'asc' as const, accountId: 'main', year: '2025', address: ' 0xAbCd ' };
    expect(serverOptions(f)).toEqual({ sort: 'asc', accountId: 'main', year: 2025, address: '0xAbCd' });
    expect(hasFilters(f)).toBe(true);
  });
});
