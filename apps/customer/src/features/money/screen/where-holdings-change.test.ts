import { describe, expect, it } from 'vitest';
import type { VenueArrival, VenueBalance, VenueFill } from '../../trade';
import { venueHoldingsChange, type ProvenHistory, type VenueHistory, type VenueMarketSides } from './where-holdings-change';

const SPOT_BTC: VenueMarketSides = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
};

const PRICES = {
  published: true as const,
  test: true,
  source: 'TEST price list',
  asOf: '2026-11-24T12:00:00.000Z',
  prices: [
    { asset: 'USDC', usd: '1' },
    { asset: 'USDT', usd: '1' },
  ],
};

describe('venueHoldingsChange (J-portfolio-06 #3)', () => {
  it('computes start = 0 ("No holding yet") when all deposits and fills happened inside the window', () => {
    const arrivals: VenueArrival[] = [
      { arrivalId: 'dep-1', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: '2026-11-24T10:00:00.000Z' },
      { arrivalId: 'dep-2', kind: 'deposit', asset: 'USDT', amount: '200', arrivedAt: '2026-11-24T10:01:00.000Z' },
    ];
    const fills: VenueFill[] = [
      {
        fillId: 'f-1',
        venueClientOrderId: 'o-1',
        symbol: 'BTC-USDC',
        side: 'buy',
        price: '60000',
        amount: '0.002',
        role: 'taker',
        venueFee: '0.0000007',
        builderFee: '0',
        feeAsset: 'BTC',
        realisedPnl: null,
        filledAt: '2026-11-24T10:02:00.000Z',
      },
    ];
    const balances: VenueBalance[] = [
      { asset: 'BTC', free: '0.0019993', locked: '0', total: '0.0019993' },
      { asset: 'USDC', free: '380', locked: '0', total: '380' },
      { asset: 'USDT', free: '150', locked: '50', total: '200' },
    ];

    const out = venueHoldingsChange({
      fromIso: '2026-11-17T10:05:00.000Z',
      toIso: '2026-11-24T10:05:00.000Z',
      balances,
      markets: [SPOT_BTC],
      history: { fills, arrivals, funding: [], departures: [] },
      prices: PRICES,
    });

    expect(out.rows).toEqual([
      {
        assetId: 'BTC',
        startAmount: '0',
        endAmount: '0.0019993',
        change: '0.0019993',
        startPriceUsd: null,
        endPriceUsd: null,
        startValueUsd: null,
        endValueUsd: null,
      },
      {
        assetId: 'USDC',
        startAmount: '0',
        endAmount: '380',
        change: '380',
        startPriceUsd: '1',
        endPriceUsd: '1',
        startValueUsd: '0',
        endValueUsd: '380',
      },
      {
        assetId: 'USDT',
        startAmount: '0',
        endAmount: '200',
        change: '200',
        startPriceUsd: '1',
        endPriceUsd: '1',
        startValueUsd: '0',
        endValueUsd: '200',
      },
    ]);
  });

  it('shows both what rose (+) and what fell (−) when a trade occurs after the window start', () => {
    const arrivals: VenueArrival[] = [
      { arrivalId: 'dep-1', kind: 'deposit', asset: 'USDC', amount: '500', arrivedAt: '2026-11-24T10:00:00.000Z' },
    ];
    const fills: VenueFill[] = [
      {
        fillId: 'f-1',
        venueClientOrderId: 'o-1',
        symbol: 'BTC-USDC',
        side: 'buy',
        price: '60000',
        amount: '0.002',
        role: 'taker',
        venueFee: '0.0000007',
        builderFee: '0',
        feeAsset: 'BTC',
        realisedPnl: null,
        filledAt: '2026-11-24T10:02:00.000Z',
      },
      {
        fillId: 'f-2',
        venueClientOrderId: 'o-2',
        symbol: 'BTC-USDC',
        side: 'buy',
        price: '60000',
        amount: '0.001',
        role: 'taker',
        venueFee: '0.00000035',
        builderFee: '0',
        feeAsset: 'BTC',
        realisedPnl: null,
        filledAt: '2026-11-24T10:06:00.000Z',
      },
    ];
    const balances: VenueBalance[] = [
      { asset: 'BTC', free: '0.00299895', locked: '0', total: '0.00299895' },
      { asset: 'USDC', free: '320', locked: '0', total: '320' },
    ];

    const out = venueHoldingsChange({
      fromIso: '2026-11-24T10:05:00.000Z',
      toIso: '2026-11-25T10:05:00.000Z',
      balances,
      markets: [SPOT_BTC],
      history: { fills, arrivals, funding: [], departures: [] },
      prices: PRICES,
    });

    expect(out.rows).toEqual([
      {
        assetId: 'BTC',
        startAmount: '0.0019993',
        endAmount: '0.00299895',
        change: '0.00099965',
        startPriceUsd: null,
        endPriceUsd: null,
        startValueUsd: null,
        endValueUsd: null,
      },
      {
        assetId: 'USDC',
        startAmount: '380',
        endAmount: '320',
        change: '-60',
        startPriceUsd: '1',
        endPriceUsd: '1',
        startValueUsd: '380',
        endValueUsd: '320',
      },
    ]);
  });

  it('handles spot sells with quote fees and leaves all values unpriced when no prices are published', () => {
    const arrivals: VenueArrival[] = [
      { arrivalId: 'dep-1', kind: 'deposit', asset: 'BTC', amount: '0.002', arrivedAt: '2026-11-24T10:00:00.000Z' },
      { arrivalId: 'dep-2', kind: 'deposit', asset: 'USDC', amount: '100', arrivedAt: '2026-11-24T10:01:00.000Z' },
    ];
    const fills: VenueFill[] = [
      {
        fillId: 'f-sell',
        venueClientOrderId: 'o-sell',
        symbol: 'BTC-USDC',
        side: 'sell',
        price: '60000',
        amount: '0.001',
        role: 'taker',
        venueFee: '0.021',
        builderFee: '0.06',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-11-24T11:00:00.000Z',
      },
    ];
    const balances: VenueBalance[] = [
      { asset: 'BTC', free: '0.001', locked: '0', total: '0.001' },
      { asset: 'USDC', free: '159.919', locked: '0', total: '159.919' },
    ];
    const out = venueHoldingsChange({
      fromIso: '2026-11-24T10:30:00.000Z',
      toIso: '2026-11-24T12:00:00.000Z',
      balances,
      markets: [SPOT_BTC],
      history: { fills, arrivals, funding: [], departures: [] },
      prices: null,
    });
    expect(out.rows).toEqual([
      {
        assetId: 'BTC',
        startAmount: '0.002',
        endAmount: '0.001',
        change: '-0.001',
        startPriceUsd: null,
        endPriceUsd: null,
        startValueUsd: null,
        endValueUsd: null,
      },
      {
        assetId: 'USDC',
        startAmount: '100',
        endAmount: '159.919',
        change: '59.919',
        startPriceUsd: null,
        endPriceUsd: null,
        startValueUsd: null,
        endValueUsd: null,
      },
    ]);
  });
});

// Catches: "7 days ago −13.643261 USDC-PERP" (#16812): the credit counted against the futures balance and the losses against plain USDC.
describe('what a futures account held then (#16812)', () => {
  const BTC_PERP: VenueMarketSides = { symbol: 'BTC-PERP', kind: 'perpetual', baseAsset: 'BTC', quoteAsset: 'USDC' };
  const NOW = '2026-12-23T07:00:00.000Z';
  const WEEK_AGO = '2026-12-16T07:00:00.000Z';
  const trade = (
    fillId: string,
    side: 'buy' | 'sell',
    filledAt: string,
    realisedPnl: string | null,
    venueFee: string,
    { price = '90000', amount = '0.01' } = {},
  ): VenueFill => ({
    fillId,
    venueClientOrderId: null,
    symbol: 'BTC-PERP',
    side,
    price,
    amount,
    role: 'taker',
    venueFee,
    builderFee: '0.1',
    feeAsset: 'USDC',
    realisedPnl,
    filledAt,
  });
  const gift = (arrivedAt: string) => ({ asset: 'USDC-PERP', amount: '25', arrivedAt });
  const futures = (total: string): VenueBalance[] => [{ asset: 'USDC-PERP', free: total, locked: '0', total }];
  const lost = [
    trade('open', 'buy', '2026-12-20T08:00:00.000Z', null, '0.4'),
    trade('close', 'sell', '2026-12-20T09:00:00.000Z', '-13', '0.4', { price: '88700' }),
  ];
  const history = (over: Partial<VenueHistory> = {}): VenueHistory => ({
    arrivals: [gift('2026-12-19T08:00:00.000Z')],
    fills: lost,
    funding: [{ asset: 'USDC-PERP', amount: '0.356739', periodAt: '2026-12-20T08:30:00.000Z' }],
    departures: [],
    ...over,
  });
  const held = (over: Partial<Parameters<typeof venueHoldingsChange>[0]> = {}) =>
    venueHoldingsChange({
      fromIso: WEEK_AGO,
      toIso: NOW,
      balances: futures('11.356739'),
      markets: [BTC_PERP],
      history: history(),
      prices: PRICES,
      ...over,
    }).rows.map(({ assetId, startAmount, endAmount, change }) => ({ assetId, startAmount, endAmount, change }));

  it('an account younger than the range held nothing then, whatever it lost since', () => {
    expect(held()).toEqual([{ assetId: 'USDC', startAmount: '0', endAmount: '11.356739', change: '11.356739' }]);
  });

  it('an older account held what came in before, less its losses, funding and withdrawals', () => {
    const older = history({
      arrivals: [gift('2026-12-10T08:00:00.000Z')],
      departures: [{ asset: 'USDC-PERP', amount: '3', fee: '1', leftAt: '2026-12-21T08:00:00.000Z' }],
    });
    expect(held({ history: older, balances: futures('7.356739') })).toEqual([
      { assetId: 'USDC', startAmount: '25', endAmount: '7.356739', change: '-17.643261' },
    ]);
  });

  it('money moved between the futures and the spot account changes nothing', () => {
    const both: VenueBalance[] = [...futures('1.356739'), { asset: 'USDC', free: '10', locked: '0', total: '10' }];
    expect(held({ balances: both })).toEqual([{ assetId: 'USDC', startAmount: '0', endAmount: '11.356739', change: '11.356739' }]);
  });

  it('is not known when the venue left a movement out', () => {
    expect(held({ balances: futures('9.356739') })).toEqual([{ assetId: 'USDC', startAmount: null, endAmount: '9.356739', change: null }]);
  });

  it('counts the result of a position open now, and is not known for a moment a position was open', () => {
    const open = history({ fills: [lost[0]!], funding: [] });
    const position = { symbol: 'BTC-PERP', side: 'long' as const, size: '0.01', markPrice: '89800', unrealisedPnl: '-2' };
    const now = { history: open, balances: futures('22.5'), positions: [position] };
    expect(held(now)).toEqual([{ assetId: 'USDC', startAmount: '0', endAmount: '22.5', change: '22.5' }]);
    // The TEST venue keeps the result so far out of the balance.
    expect(held({ ...now, balances: futures('24.5') })).toEqual([{ assetId: 'USDC', startAmount: '0', endAmount: '24.5', change: '24.5' }]);
    expect(held({ ...now, fromIso: '2026-12-22T07:00:00.000Z' })).toEqual([
      { assetId: 'USDC', startAmount: null, endAmount: '22.5', change: null },
    ]);
  });

  // Catches: "Not known" for whoever got into a big position in parts: the venue rounds the average entry price it takes the result from.
  // Prices as a beta tester traded them on 23 December, a thousand times the size: the result is 248.38, and the venue says 248.4.
  it('stays known when the venue rounds the result of a trade', () => {
    const big = history({
      arrivals: [{ ...gift('2026-12-10T08:00:00.000Z'), amount: '1000' }],
      fills: [
        trade('in-1', 'buy', '2026-12-20T08:00:00.000Z', null, '10.7', { price: '46902', amount: '0.46' }),
        trade('in-2', 'buy', '2026-12-20T08:00:00.000Z', null, '12.6', { price: '46905', amount: '0.54' }),
        trade('out', 'sell', '2026-12-20T09:00:00.000Z', '248.4', '23.5', { price: '47152', amount: '1' }),
      ],
      funding: [],
    });
    const now = { history: big, balances: futures('1201.28') };
    expect(held(now)).toEqual([{ assetId: 'USDC', startAmount: '1000', endAmount: '1201.28', change: '201.28' }]);
    expect(held({ ...now, fromIso: '2026-12-22T07:00:00.000Z' })).toEqual([
      { assetId: 'USDC', startAmount: '1201.28', endAmount: '1201.28', change: '0' },
    ]);
  });

  it('stays known while the list of a trade made just now is still on its way', () => {
    const proven: ProvenHistory = new Map();
    held({ proven });
    expect(held({ proven, balances: futures('10') })).toEqual([{ assetId: 'USDC', startAmount: '0', endAmount: '10', change: '10' }]);
  });
});
