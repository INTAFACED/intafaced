import { describe, expect, it } from 'vitest';
import { crossSwitchRefusal, crossTargets } from './margin-mode';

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

describe('crossTargets (J-derivatives-25 #6)', () => {
  const perp = (symbol: string, marginModes: ('isolated' | 'cross')[]) => ({ symbol, kind: 'perpetual' as const, marginModes });
  it("sets each perpetual the venue offers in cross, at the person's own leverage, or 1x where they hold none", () => {
    const markets = [perp('XCRS-PERP', ['cross']), perp('BTC-PERP', ['isolated', 'cross']), perp('XEXA-PERP', ['isolated'])];
    const settings = new Map([['BTC-PERP', { leverageBps: 50_000, marginMode: 'isolated' as const }]]);
    expect(crossTargets(markets, settings)).toEqual([
      { symbol: 'XCRS-PERP', leverageBps: 10_000 },
      { symbol: 'BTC-PERP', leverageBps: 50_000 },
    ]);
  });
  it('leaves spot, isolated-only markets and markets already in cross alone; none left is an empty list', () => {
    const markets = [
      { symbol: 'BTC-USDC', kind: 'spot' as const, marginModes: [] },
      perp('XEXA-PERP', ['isolated']),
      perp('XCRS-PERP', ['cross']),
    ];
    const settings = new Map([['XCRS-PERP', { leverageBps: 200_000, marginMode: 'cross' as const }]]);
    expect(crossTargets(markets, settings)).toEqual([]);
  });
});
