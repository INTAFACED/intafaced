import { renderToString } from 'react-dom/server';
import type { VenueFeeTier, VenuePublicFees } from '@intafaced/contracts/trade-venue-door';
import { describe, expect, it } from 'vitest';
import { OtherFees, TierHero, type PaidRead } from './FeesPanels';
import { VenueTierView } from './VenueFees';

const rate = (value: string) => ({ known: true as const, value });
const tier = {
  asOf: '2026-11-23T00:00:00.000Z',
  test: true,
  value: {
    schedule: { tiers: null, volumeAsset: 'USDC', volumeDays: 14 },
    account: {
      tierName: null,
      volume: { known: false as const },
      spot: { makerFeeBps: rate('8'), takerFeeBps: rate('10') },
      perpetual: { makerFeeBps: rate('2'), takerFeeBps: rate('5') },
      tierUpdatedAt: null,
      stakingDiscount: {
        asset: 'HYPE',
        countedStake: '150',
        tierName: 'TEST Bronze',
        discountBps: 1000,
        markets: [
          {
            symbol: 'BTC/USDC',
            kind: 'spot' as const,
            before: { makerFeeBps: rate('8'), takerFeeBps: rate('10') },
            after: { makerFeeBps: rate('7.2'), takerFeeBps: rate('9') },
          },
        ],
      },
    },
  },
} as VenueFeeTier;
const builder = [
  {
    symbol: 'BTC/USDC',
    kind: 'spot',
    makerFeeBps: rate('8'),
    takerFeeBps: rate('10'),
    builderFeeCapBps: rate('10'),
    builderFeeBps: rate('3'),
  },
] as VenuePublicFees['value']['markets'];

const builderCell = (html: string) => html.match(/<td data-cell="builder-fee"[^>]*>/)?.[0];

describe('My tier: our builder fee beside the staking discount', () => {
  it('while our fees load, the cell carries no value', () => {
    const cell = builderCell(renderToString(<VenueTierView tier={tier} builder={null} />));
    expect(cell).toBeDefined();
    expect(cell).not.toContain('data-value');
  });

  it('once they answer, the cell holds our fee', () => {
    const html = renderToString(<VenueTierView tier={tier} builder={builder} />);
    expect(builderCell(html)).toContain('data-value="3"');
    expect(html).toContain('tier TEST Bronze, 10% off the venue’s own fee.');
  });

  it('a venue market we do not list reads "not offered here", never loading', () => {
    const html = renderToString(<VenueTierView tier={tier} builder={[]} />);
    expect(builderCell(html)).toContain('data-value=""');
    expect(html).toMatch(/data-cell="builder-fee"[^>]*>not offered here</);
    expect(html).not.toContain('Reading the venue’s fees');
  });
});

describe("/fees: a withdrawal's cost beside the trading fees", () => {
  const fees = (withdrawal: VenuePublicFees['value']['withdrawal']) =>
    ({
      venueId: 'test',
      asOf: '2026-11-27T00:00:00.000Z',
      value: {
        venue: { id: 'test', displayName: 'TEST venue' },
        schedule: { tiers: null, volumeAsset: 'USDC', volumeDays: 14 },
        markets: builder,
        withdrawal,
        test: true,
      },
    }) as VenuePublicFees;
  const page = (data: VenuePublicFees) => renderToString(<OtherFees fees={data} opened />);

  it("the venue's fee, the network fee and the arrival time, as published", () => {
    const html = page(fees({ asset: 'USDC', fee: rate('1'), networkFee: { known: false }, arrivalSeconds: 240 }));
    expect(html).toContain('The venue’s withdrawal fee');
    expect(html).toContain('>1 USDC<');
    expect(html).toMatch(/data-cell="withdrawal-network-fee" data-value="".*?Not published/);
    expect(html).toContain('Arrives in about 4 min');
    expect(html).toMatch(/data-cell="withdrawal-ours".*?None/);
  });

  it('a fee the venue does not publish reads "not published", never zero', () => {
    const html = page(fees({ asset: 'USDC', fee: { known: false }, networkFee: { known: false }, arrivalSeconds: null }));
    expect(html).toMatch(/data-cell="withdrawal-fee" data-value="".*?Not published/);
    expect(html).toContain('Arrival time not published by the venue');
    expect(html).not.toContain('0 USDC');
  });
});

describe('My tier: what you paid carries its unit (#15595)', () => {
  const owner = '0x00000000000000000000000000000000000000aa';
  // Catches: the fee page promising the desk while linking to Markets.
  it('links Open desk to the futures desk', () => {
    const html = renderToString(
      <TierHero
        read={{ state: 'ready', owner, made: false, tier }}
        paid={{ state: 'none', asset: 'USDC' }}
        fees={null}
        onVip={() => undefined}
      />,
    );
    expect(html).toContain('href="/trade/futures"');
  });

  const paidCell = (paid: PaidRead) => {
    const html = renderToString(
      <TierHero read={{ state: 'ready', owner, made: false, tier }} paid={paid} fees={null} onVip={() => undefined} />,
    );
    return html.match(/Paid, 30 days[\s\S]*?<span class="[^"]*\bapp-mask\b[^"]*">([^<]*)<\/span>/)?.[1];
  };

  // Catches: "Paid, 30 days: 0.00" with no unit, so no one can tell 0.00 of what; both are text, so types pass it.
  it('writes the 30 days’ fees with the asset they were paid in, none paid included', () => {
    expect(paidCell({ state: 'none', asset: 'USDC' })).toBe('0.00 USDC');
    const paid = { total: '12.5', venue: '12.5', ours: '0', rebates: '0', others: [], days: [] };
    expect(paidCell({ state: 'ready', asset: 'USDC', paid })).toBe('12.50 USDC');
  });
});
