import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { columnsFor, kindColumns, rangeParts, windowOf, windowProblem } from './model';

// TEST DATA only.

describe('report columns and filters', () => {
  it('hides the pricing level from viewers and developers only, and only on fees', () => {
    expect(columnsFor('fees', 'viewer')).not.toContain('applied_layer');
    expect(columnsFor('fees', 'developer')).not.toContain('fee_bps');
    expect(columnsFor('fees', 'finance')).toContain('applied_layer');
    expect(columnsFor('payments', 'viewer')).toEqual(kindColumns.payments);
  });
  it('turns the last picked day into an exclusive end, and reads it back as that day', () => {
    const w = windowOf('2026-10-01', '2026-10-07');
    expect(w).toEqual({ from: '2026-10-01T00:00:00.000Z', to: '2026-10-08T00:00:00.000Z' });
    expect(rangeParts({ filters: w })).toMatchObject({ from: '2026-10-01', to: '2026-10-07' });
    expect(windowProblem('2026-10-08', '2026-10-07')).toBe(true);
    expect(windowProblem('2026-10-07', '2026-10-07')).toBe(false);
  });
});
