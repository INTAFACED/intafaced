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
    const html = renderToString(<FeesView load={ready({ ...schedule, ownBook: false })} sheet="markets" />);
    expect(html).toContain('data-fees="venue"');
    expect(html).toContain('data-fees="own-book-off"');
    expect(html).toContain('Every order is placed on the venue');
    expect(html).not.toContain('data-pair-group');
    expect(html).not.toContain('Schedule version');
    expect(html).not.toContain('Network fee on withdrawals: not set here');
    expect(html).not.toMatch(/\d\.\d\d%/);
  });

  // Catches: /fees falling back to the old kit's tables, or a panel the drawing doesn't have rendered under its six again; the journeys read its words and data attributes, which both looks carry, and accept a panel anywhere on the page.
  it('#15111 #15413: is drawn in the app design system, only the drawn panels on the page, each pair group a panel one tap away and no old-kit table', () => {
    const page = renderToString(<FeesView load={ready(schedule)} />);
    expect(page).toContain('Learn more');
    for (const undrawn of [
      'data-pair-group',
      'fees-maker-taker',
      'data-fees="network"',
      'data-fees="own-book-off"',
      'Schedule version',
      'role="dialog"',
    ])
      expect(page).not.toContain(undrawn);
    const html = renderToString(<FeesView load={ready(schedule)} sheet="markets" />);
    expect(html).toContain('data-system="app"');
    expect(html).toMatch(/<h1 class="app-title"[^>]*>Fees<\/h1>/);
    expect(html).toMatch(/data-pair-group="all-others"><section class="app-panel"/);
    expect(html).toContain('<table class="app-table">');
    expect(html).not.toContain('lt-table');
    expect(html).toContain('Schedule version v3');
  });

  // Catches: the venue fee read answering trade.user_venue_off (the venue is off on this deployment) drawn as a temporary read failure with a retry that can never work; the refusal is a typed code, so types and schemas pass it, and the other tests here render only a ready read.
  it('#15788: with the venue off, the venue fee panels say trading on it is off, with no "could not be read" and no retry', () => {
    const off = { status: 'refused' as const, code: 'trade.user_venue_off' };
    const signedOut = renderToString(<FeesView load={ready(schedule)} fees={off} />);
    const signedIn = renderToString(<FeesView load={ready(schedule)} fees={off} tier={{ state: 'off' }} paid={{ state: 'off' }} />);
    for (const html of [signedOut, signedIn]) {
      expect(html).toContain('data-fees="venue-off"');
      expect(html).toContain('Trading on the venue is off here');
      expect(html).not.toContain('could not be read just now');
      expect(html).not.toContain('did not load');
      expect(html).not.toContain('Try again');
      expect(html).not.toContain('data-fees="venue-unread"');
      expect(html).not.toContain('role="alert"');
    }
  });

  // Catches: the venue-off check widened to every failed or refused read, so a real outage would say the venue is off and drop its retry; only this render tells the two apart.
  it('a venue fee read that failed for a while still says so and offers a retry', () => {
    const html = renderToString(<FeesView load={ready(schedule)} fees={{ status: 'error', retry: () => {} }} />);
    expect(html).toContain('data-fees="venue-unread"');
    expect(html).toContain('could not be read just now');
    expect(html).toContain('Try again');
    expect(html).not.toContain('data-fees="venue-off"');
  });

  it('a service from before the field reads as our own book on', () => {
    const { ownBook: _absent, ...older } = { ...schedule, ownBook: undefined };
    const html = renderToString(<FeesView load={ready(older)} sheet="markets" />);
    expect(html).toContain('data-pair-group="all-others"');
    expect(html).not.toContain('data-fees="own-book-off"');
  });
});
