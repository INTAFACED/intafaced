import { describe, expect, it } from 'vitest';
import { crossSwitchRefusal } from './margin-mode';

const tiers = { known: true as const, value: [{ fromNotional: '0', maxLeverageBps: 200_000, maintenanceRate: '0.025' }] };

describe('crossSwitchRefusal (J-derivatives-25 #5)', () => {
  it('refuses while the venue publishes no cross tiers, whether it says so or reports none', () => {
    expect(crossSwitchRefusal({ marginMode: 'isolated', crossTiers: { known: false } })).toBe('tiers_unpublished');
    expect(crossSwitchRefusal({ marginMode: 'isolated' })).toBe('tiers_unpublished');
  });
  it('refuses with no mode from the venue, and an account already in cross', () => {
    expect(crossSwitchRefusal({ crossTiers: tiers })).toBe('mode_unknown');
    expect(crossSwitchRefusal({ marginMode: 'cross', crossTiers: tiers })).toBe('already');
  });
  it('lists nothing blocking for an isolated account once the venue publishes its tiers', () => {
    expect(crossSwitchRefusal({ marginMode: 'isolated', crossTiers: tiers })).toBeNull();
  });
});
