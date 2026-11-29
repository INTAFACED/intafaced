import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { VenueMarket, VenuePublicFees } from '../../../features/trade/venue-api';
import { ticketRates } from './ticket-fees';
import { TicketFees } from './TicketFees';

// The spot ticket states the venue's maker and taker rates before review, with no wallet connected. A venue
// that charges by tier gives a market no rate of its own; the rate a new account pays there is its public fee page's.

const unknown = { known: false } as const;
const market = (maker: VenueMarket['makerFeeBps'], taker: VenueMarket['takerFeeBps']) =>
  ({ symbol: 'PURR-USDC', kind: 'spot', makerFeeBps: maker, takerFeeBps: taker }) as VenueMarket;
// TEST: the rates a tiered venue's first spot tier publishes.
const published: VenuePublicFees['value']['markets'] = [
  {
    symbol: 'PURR-USDC',
    kind: 'spot',
    makerFeeBps: { known: true, value: '4' },
    takerFeeBps: { known: true, value: '7' },
    builderFeeCapBps: unknown,
    builderFeeBps: unknown,
  },
];
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;|&rsquo;/g, '’');

describe('the rates the spot ticket states before review', () => {
  it('a market with its own rates states them as the venue’s', () => {
    expect(ticketRates(market({ known: true, value: '1' }, { known: true, value: '3.5' }), published)).toEqual({
      source: 'market',
      makerFeeBps: '1',
      takerFeeBps: '3.5',
    });
  });

  it('a market with no rate of its own takes the venue’s published rate for a new account', () => {
    expect(ticketRates(market(unknown, unknown), published)).toEqual({ source: 'starting', makerFeeBps: '4', takerFeeBps: '7' });
  });

  it('no rate anywhere, or the fee page not read: none, never a zero', () => {
    expect(ticketRates(market(unknown, unknown), null)).toBeNull();
    expect(ticketRates(market(unknown, unknown), [{ ...published[0]!, takerFeeBps: unknown }])).toBeNull();
    expect(ticketRates(market(unknown, unknown), [{ ...published[0]!, symbol: 'HYPE-USDC' }])).toBeNull();
  });

  it('the ticket line reads each rate as a percent, a new account’s rate named so, and a maker rebate as one', () => {
    expect(text(renderToStaticMarkup(<TicketFees rates={{ source: 'starting', makerFeeBps: '4', takerFeeBps: '7' }} />))).toBe(
      'Venue fees: maker 0.04%, taker 0.07%, a new account’s rate. Your own tier’s rate shows at review.',
    );
    expect(text(renderToStaticMarkup(<TicketFees rates={{ source: 'market', makerFeeBps: '-0.2', takerFeeBps: '3.5' }} />))).toBe(
      'Venue fees: maker rebate 0.002%, taker 0.035%.',
    );
    expect(text(renderToStaticMarkup(<TicketFees rates={null} />))).toBe(
      'Venue fees: not stated for this market yet. The review shows the venue’s rate for your order.',
    );
  });
});
