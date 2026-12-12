import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FeesView } from './FeesPage';
import { type PublicFeeSchedule } from './fees';

const schedule: PublicFeeSchedule = {
  version: 'v3',
  tiers: ['regular', 'vip-1'],
  groups: [
    {
      pairGroup: 'all-others',
      isDefault: true,
      symbols: ['BTC/USDT', 'ETH/USDT'],
      rows: [
        { tierId: 'regular', zeroFee: false, makerBps: 8, takerBps: 10, makerRebateBps: null, minFee: null },
        { tierId: 'vip-1', zeroFee: false, makerBps: 6, takerBps: 9, makerRebateBps: null, minFee: null },
      ],
    },
    {
      pairGroup: 'zero',
      isDefault: false,
      symbols: ['ETH/USDC'],
      rows: [{ tierId: 'regular', zeroFee: true, makerBps: 0, takerBps: 0, makerRebateBps: null, minFee: null }],
    },
    {
      pairGroup: 'floored',
      isDefault: false,
      symbols: ['IFC/USDT'],
      rows: [
        {
          tierId: 'regular',
          zeroFee: false,
          makerBps: 8,
          takerBps: 10,
          makerRebateBps: null,
          minFee: '0.5',
          refusal: 'trade.min_fee_recipe_unavailable',
        },
      ],
    },
  ],
};

const ready = (data: PublicFeeSchedule | null) => ({ status: 'ready' as const, data, asOf: 0 });

describe('/fees', () => {
  it('with our own book off, shows no rate of ours and names the venue as the only one a fill pays', () => {
    const html = renderToString(<FeesView load={ready({ ...schedule, ownBook: false })} sheet="tier" />);
    expect(html).toContain('data-fees="venue"');
    expect(html).toContain('data-fees="own-book-off"');
    expect(html).toContain('Every order is placed on the venue');
    expect(html).not.toContain('data-pair-group');
    expect(html).not.toContain('Schedule version');
    expect(html).not.toContain('Network fee on withdrawals: not set here');
    expect(html).not.toMatch(/\d\.\d\d%/);
  });

  // Catches: /fees falling back to the old kit's tables; the journeys read its words and data attributes, which both looks carry, not the app scope.
  it('#15111: is drawn in the app design system, each pair group a panel and no old-kit table', () => {
    const html = renderToString(<FeesView load={ready(schedule)} sheet="tier" />);
    expect(html).toContain('data-system="app"');
    expect(html).toMatch(/<h1 class="app-title"[^>]*>Fees<\/h1>/);
    expect(html).toMatch(/data-pair-group="all-others"><section class="app-panel"/);
    expect(html).toContain('<table class="app-table">');
    expect(html).not.toContain('lt-table');
    expect(html).toContain('Schedule version v3');
  });

  it('a service from before the field reads as our own book on', () => {
    const { ownBook: _absent, ...older } = { ...schedule, ownBook: undefined };
    const html = renderToString(<FeesView load={ready(older)} sheet="tier" />);
    expect(html).toContain('data-pair-group="all-others"');
    expect(html).not.toContain('data-fees="own-book-off"');
  });

  // Catches: a panel the drawing doesn't have rendered under its six again (our own book's tables, Your tier is the venue's); the types and journeys accept it anywhere on the page.
  it('#15413: the page holds only the drawn panels, and the tier heading opens the rest', () => {
    const page = renderToString(<FeesView load={ready(schedule)} />);
    expect(page).toContain('data-fees="tier-details"');
    expect(page).not.toContain('data-fees="tier-sheet"');
    for (const undrawn of ['data-pair-group', 'fees-maker-taker', 'data-fees="network"', 'data-fees="own-book-off"', 'Schedule version'])
      expect(page).not.toContain(undrawn);
    const off = renderToString(<FeesView load={ready({ ...schedule, ownBook: false })} />);
    expect(off).not.toContain('data-fees="own-book-off"');
    const details = renderToString(<FeesView load={ready({ ...schedule, ownBook: false })} sheet="tier" />);
    expect(details).toMatch(/data-fees="tier-sheet"><div class="app-veil"/);
    expect(details).toContain('data-fees="own-book-off"');
  });
});
