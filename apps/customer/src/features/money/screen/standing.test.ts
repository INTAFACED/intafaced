import { describe, expect, it } from 'vitest';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { venueRows } from './where-it-sits';
import { standing, type PartInput, type VenueMarketQuotes } from './standing';

const PRICES = {
  published: true as const,
  test: true,
  source: 'TEST price list',
  asOf: '2026-11-14T08:00:00.000Z',
  prices: [
    { asset: 'USDC', usd: '1' },
    { asset: 'USDT', usd: '1' },
  ],
};
const wallet = (rows: PartInput['read']): PartInput => ({ id: 'wallet', label: 'Base Sepolia', read: rows });
const venue: PartInput = {
  id: 'venue',
  label: 'TEST venue',
  test: true,
  read: { state: 'read', asOf: '2026-11-14T08:01:00.000Z', rows: [{ asset: 'USDC', amount: '500.123456789012345678' }] },
};
const partner: PartInput = {
  id: 'partner',
  label: 'TEST partner bank',
  read: { state: 'read', asOf: '2026-11-14T08:02:00.000Z', rows: [{ asset: 'USDT', amount: '50' }] },
};

describe('where a person stands (J-home-ia-01 #1)', () => {
  it('J-portfolio-01 #1: every valued row carries its published price and its share of the total; an unpriced one carries neither', () => {
    const s = standing(
      [wallet({ state: 'read', asOf: '2026-11-14T07:59:00.000Z', rows: [{ asset: 'TESTUSD', amount: '100' }] }), venue, partner],
      PRICES,
      'USD',
    );
    const rows = s.parts.flatMap((part) => part.rows);
    expect(rows.map((row) => [row.asset, row.priceUsd, row.share])).toEqual([
      ['TESTUSD', null, null],
      // 500.123456789012345678 / 550.123456789012345678 = 90.911 %; 50 / 550.12 = 9.089 %
      ['USDC', '1', '90.91'],
      ['USDT', '1', '9.09'],
    ]);
  });
});

describe('venue spot quotes, valuation note and movers (J-portfolio-01 #2 #7)', () => {
  const AS_OF = '2026-11-24T12:00:00.000Z';

  it('ignores venue quotes when valuation.prices is unpublished (J-wallet-01 #4)', () => {
    const venueQuotes: VenueMarketQuotes = {
      venueName: 'TEST venue simulator',
      test: true,
      asOf: AS_OF,
      byAsset: new Map([['BTC', { symbol: 'BTC-USDC', last: '60100', open: '60000', windowStart: null }]]),
    };
    const s = standing(
      [
        {
          id: 'venue',
          label: 'TEST venue simulator',
          test: true,
          read: {
            state: 'read',
            asOf: AS_OF,
            rows: [
              { asset: 'BTC', amount: '1' },
              { asset: 'USDC', amount: '100' },
            ],
          },
        },
      ],
      { published: false, code: 'valuation.prices_unset' },
      'USD',
      venueQuotes,
    );
    expect(s.totalUsd).toBeNull();
    expect(s.prices).toBeNull();
    expect(s.valuation).toBeNull();
    expect(s.unpriced).toEqual(['BTC', 'USDC']);
  });
});

describe('the perp account’s USDC counts as USDC (#12908)', () => {
  it('the venue’s recorded USDC-PERP row is valued at 1.00, in the total, and nothing is left unpriced', async () => {
    // The venue's own recorded answer, not a hand-written one: spot's 50 USDC and the perp account's 49.94879 `USDC-PERP`.
    const { balances } = await recordedVenueAccount('J-derivatives-01-hl-venue');
    const rows = venueRows(balances, []).map((row) => ({ asset: row.asset, amount: row.total }));
    expect(rows).toEqual([
      { asset: 'USDC', amount: '50' },
      { asset: 'USDC-PERP', amount: '49.94879' },
    ]);
    const s = standing([{ id: 'venue', label: 'TEST venue', test: true, read: { state: 'read', asOf: PRICES.asOf, rows } }], PRICES, 'USD');
    expect(s.unpriced).toEqual([]);
    expect(s.parts[0]!.rows.map((row) => [row.asset, row.priceUsd, row.valueUsd])).toEqual([
      ['USDC', '1', '50'],
      ['USDC-PERP', '1', '49.94879'],
    ]);
    expect(s.totalUsd).toBe('99.95');
    // One USDC holding, cash, whichever account holds it.
    expect(s.valuation?.rows.map((row) => [row.asset, row.class, row.amount, row.usdValue])).toEqual([
      ['USDC', 'cash', '99.94879', '99.94879'],
    ]);
    expect(s.valuation?.cashUsd).toBe('99.94879');
  });

  it('only a par asset’s perp collateral is priced as that asset; another -PERP name stays unpriced', () => {
    const s = standing(
      [{ id: 'venue', label: 'TEST venue', read: { state: 'read', asOf: PRICES.asOf, rows: [{ asset: 'BTC-PERP', amount: '1' }] } }],
      PRICES,
      'USD',
    );
    expect(s.unpriced).toEqual(['BTC-PERP']);
    expect(s.totalUsd).toBeNull();
  });
});
