import { describe, expect, it } from 'vitest';
import { maintenanceOf } from './market-maintenance';

describe('market maintenance (J-cex-spot-14 #5)', () => {
  it('reads a scheduled or running window; none and unavailable show nothing', () => {
    expect(maintenanceOf({ status: 'scheduled', startsAt: '2026-11-06T10:00:00.000Z', endsAt: null })).toEqual({
      status: 'scheduled',
      startsAt: Date.parse('2026-11-06T10:00:00.000Z'),
      endsAt: null,
    });
    expect(maintenanceOf({ status: 'none' })).toBeNull();
    expect(maintenanceOf({ status: 'unavailable' })).toBeNull();
    expect(maintenanceOf(null)).toBeNull();
  });
});
