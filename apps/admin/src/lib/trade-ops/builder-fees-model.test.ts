import { describe, expect, it } from 'vitest';
import { buildProposal, draftFrom, shownVersions, type FeeVersionRow } from './fees-versions-model';
import { builderFeeViews, type BuilderCaps } from './builder-fees-model';

const NOW = new Date('2026-11-09T10:00:00.000Z');
const LATER = '2026-11-09T11:00:00Z';
const reason = 'TEST builder fee change';
const VENUE = 'test-venue-sim';
const CAPS: BuilderCaps = {
  venueId: VENUE,
  displayName: 'TEST venue simulator',
  test: true,
  asOf: '2026-11-09T09:59:00.000Z',
  markets: [
    { symbol: 'BTC-USDC', kind: 'spot', capBps: '100' },
    { symbol: 'BTC-PERP', kind: 'perpetual', capBps: '10' },
  ],
};
const row = (version: string, effectiveAt: string, spot: string, perp = '1'): FeeVersionRow => ({
  version,
  effectiveAt,
  operatorId: 'a',
  approverId: 'b',
  reason: 'TEST',
  createdAt: effectiveAt,
  schedule: {
    makerBps: '8',
    takerBps: '10',
    builderFees: { [VENUE]: { defaultGroup: 'spot', marketGroups: { 'BTC-PERP': 'perpetuals' }, groups: { spot, perpetuals: perp } } },
  },
});

describe('builder-fee versions in the Fees room', () => {




  it("#10657 a version with a perp rate and a spot rate by kind is shown by kind and checked against each kind's cap", () => {
    const byKind = (spot: string, perps: string): FeeVersionRow => ({
      ...row('2', '2026-11-09T09:30:00.000Z', spot),
      schedule: {
        makerBps: '8',
        takerBps: '10',
        builderFees: { [VENUE]: { defaultGroup: 'spot', kindGroups: { perpetual: 'perps' }, groups: { spot, perps } } },
      },
    });
    const [venue] = builderFeeViews(shownVersions([byKind('100', '10')], NOW));
    expect(venue!.groups.map((g) => [g.group, g.markets])).toEqual([
      ['spot', null],
      ['perps', ['every perpetual market not named elsewhere']],
    ]);
    const base = byKind('2', '1');
    const d = { ...draftFrom(base), effectiveAt: LATER };
    const set = (spot: string, perps: string) => ({
      ...d,
      builderFees: [
        { venueId: VENUE, group: 'spot', feeBps: spot },
        { venueId: VENUE, group: 'perps', feeBps: perps },
      ],
    });
    expect(buildProposal(base, set('100', '10'), reason, NOW, CAPS)).toMatchObject({ ok: true });
    expect(buildProposal(base, set('100', '10.5'), reason, NOW, CAPS)).toMatchObject({
      ok: false,
      code: 'trade.builder_fee_above_venue_cap',
      message: "The builder fee of test-venue-sim / perps is 10.5 bps, above the venue's cap of 10 bps on BTC-PERP.",
    });
  });



});
