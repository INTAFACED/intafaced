import { describe, expect, it } from 'vitest';
import { moversOf } from './movers-model';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { allocation } from '../../home/screen/desk-rows';
import { deskHoldings } from './desk-holdings';
import { readVenue, venuePart } from './standing-data';
import { allocateStanding } from './where-allocation';
import { venueRows } from './where-it-sits';
import { quoteFromCandles, standing, wholeTotal, type PartInput, type VenueMarketQuotes } from './standing';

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
  // Catches: shares of the total worked out from the trading account alone while the wallet didn't answer, so one account reads as 100%.
  it('has no whole total while any account is unread or missing an asset', () => {
    const partial = standing([wallet({ state: 'unread' }), venue], PRICES, 'USD');
    expect(partial.totalUsd).toBe('500.12');
    expect(wholeTotal(partial)).toBeNull();
    expect(
      wholeTotal(standing([wallet({ state: 'read', asOf: PRICES.asOf, rows: [], missing: ['USDC'] }), venue], PRICES, 'USD')),
    ).toBeNull();
    const whole = standing([wallet({ state: 'read', asOf: PRICES.asOf, rows: [] }), venue], PRICES, 'USD');
    expect(wholeTotal(whole)).toBe('500.12');
  });

  // Catches: a completely empty set of accounts treated as an unpriced portfolio, or incomplete reads counted as zero.
  it('totals confirmed empty accounts without inventing a value for missing or unpriced holdings', () => {
    const empty = { state: 'read' as const, asOf: PRICES.asOf, rows: [] };
    const parts = [wallet({ ...empty, rows: [{ asset: 'USDC', amount: '0.00' }] }), { ...venue, read: empty }, { ...partner, read: empty }];
    const result = standing(parts, PRICES, 'USD');
    expect(result.totalUsd).toBe('0.00');
    expect(result.valuation?.totalUsd).toBe('0.00');
    expect(result.valuation?.change24hUsd).toBeNull();
    expect(standing([], PRICES, 'USD').totalUsd).toBeNull();
    for (const input of [
      wallet({ state: 'reading' }),
      wallet({ state: 'unread' }),
      wallet({ ...empty, missing: ['USDC'] }),
      wallet({ ...empty, rows: [{ asset: 'DUST', amount: '1' }] }),
    ]) {
      expect(standing([input, { ...venue, read: empty }], PRICES, 'USD').totalUsd).toBeNull();
    }
  });

  // Catches: showing a cash subtotal and flat return as the balance before the venue prices the rest.
  it('waits for the initial account and quote reads, then separates unpriced holdings from pending ones', () => {
    const mixed = wallet({
      state: 'read',
      asOf: PRICES.asOf,
      rows: [
        { asset: 'USDC', amount: '10' },
        { asset: 'ETH', amount: '2' },
      ],
    });
    expect(standing([venue, wallet({ state: 'reading' })], PRICES, 'USD').totalUsd).toBeNull();
    const pending = standing([mixed, venue], PRICES, 'USD', 'reading');
    expect(pending).toMatchObject({ reading: true, totalUsd: null, valuation: null, unpriced: [] });
    expect(pending.parts[0]).toMatchObject({ state: 'reading', valueUsd: null });
    const quotes: VenueMarketQuotes = {
      venueName: 'Venue',
      test: true,
      asOf: PRICES.asOf,
      byAsset: new Map([['ETH', { symbol: 'ETH-USDC', last: '2000', open: '1900', windowStart: null }]]),
    };
    expect(standing([mixed, venue], PRICES, 'USD', quotes)).toMatchObject({ reading: false, totalUsd: '4510.12', unpriced: [] });
    expect(standing([mixed, venue], PRICES, 'USD', null)).toMatchObject({ reading: false, totalUsd: '510.12', unpriced: ['ETH'] });
  });

  // Catches: with no price list, 100 USDT showed "No total" right above "USDT and USDC count as 1 USD".
  it('with no price published, dollar coins still count as 1 USD and every other asset is named, never counted', () => {
    const unset = { published: false, code: 'valuation.prices_unset' } as const;
    const s = standing([venue, partner], unset, 'USD');
    expect(s.totalUsd).toBe('550.12');
    expect(s.unpriced).toEqual([]);
    expect(s.prices).toBeNull();
    expect(s.parts.map((part) => part.valueUsd)).toEqual(['500.123456789012345678', '50']);
    const usdt = standing([{ ...partner, read: { state: 'read', asOf: 'x', rows: [{ asset: 'USDT', amount: '100' }] } }], unset, 'USD');
    expect(usdt).toMatchObject({ totalUsd: '100.00', unpriced: [] });
    expect(usdt.parts[0]!.rows[0]).toMatchObject({ priceUsd: '1', valueUsd: '100' });
    const mixed: PartInput = {
      ...partner,
      read: {
        state: 'read',
        asOf: 'x',
        rows: [
          { asset: 'USDT', amount: '100' },
          { asset: 'ETH', amount: '2' },
          { asset: 'USDC-PERP', amount: '5' },
        ],
      },
    };
    const both = standing([mixed], unset, 'USD');
    expect(both).toMatchObject({ totalUsd: '105.00', unpriced: ['ETH'] });
    expect(both.parts[0]!.rows.map((row) => row.valueUsd)).toEqual(['100', null, '5']);
    expect(standing([mixed], null, 'USD')).toMatchObject({ totalUsd: null, unpriced: ['USDT', 'ETH', 'USDC'] });
  });

  it('keeps dollars in the BTC unit when BTC has no published price, and converts when it has', () => {
    expect(standing([venue], PRICES, 'BTC').btc).toEqual({ total: null, reason: 'no_btc_price' });
    const withBtc = { ...PRICES, prices: [...PRICES.prices, { asset: 'BTC', usd: '60000' }] };
    expect(standing([venue], withBtc, 'BTC').btc).toEqual({ total: '0.00833539' });
    expect(standing([], withBtc, 'BTC').btc).toEqual({ total: null, reason: 'nothing_priced' });
  });
});

describe('venue spot quotes, valuation note and movers (J-portfolio-01 #2 #7)', () => {
  const AS_OF = '2026-11-24T12:00:00.000Z';

  it('quoteFromCandles reads last trade and 24h open from hourly candles without guessing', () => {
    expect(quoteFromCandles('BTC-USDC', [], AS_OF)).toEqual({
      symbol: 'BTC-USDC',
      last: null,
      open: null,
      windowStart: null,
    });
    expect(quoteFromCandles('BTC-USDC', [{ openAt: '2026-11-24T11:00:00.000Z', openPrice: '60100', closePrice: '60100' }], AS_OF)).toEqual({
      symbol: 'BTC-USDC',
      last: '60100',
      open: '60100',
      windowStart: Date.parse('2026-11-24T11:00:00.000Z'),
    });
    expect(
      quoteFromCandles(
        'UP-USDC',
        [
          { openAt: '2026-11-24T10:00:00.000Z', openPrice: '100', closePrice: '110' },
          { openAt: '2026-11-24T11:00:00.000Z', openPrice: '110', closePrice: '120' },
        ],
        AS_OF,
      ),
    ).toEqual({
      symbol: 'UP-USDC',
      last: '120',
      open: '100',
      windowStart: Date.parse('2026-11-24T10:00:00.000Z'),
    });
    expect(
      quoteFromCandles(
        'DOWN-USDC',
        [
          { openAt: '2026-11-23T10:00:00.000Z', openPrice: '210', closePrice: '200' },
          { openAt: '2026-11-24T11:00:00.000Z', openPrice: '190', closePrice: '170' },
        ],
        AS_OF,
      ),
    ).toEqual({
      symbol: 'DOWN-USDC',
      last: '170',
      open: '200',
      windowStart: null,
    });
    expect(quoteFromCandles('OLD-USDC', [{ openAt: '2026-11-20T10:00:00.000Z', openPrice: '50', closePrice: '55' }], AS_OF)).toEqual({
      symbol: 'OLD-USDC',
      last: '55',
      open: null,
      windowStart: null,
    });
  });

  it('values venue-traded holdings from venue quotes, keeps unpriced coins with their reason, and feeds movers from the same valuation', () => {
    const venueQuotes: VenueMarketQuotes = {
      venueName: 'TEST venue simulator',
      test: true,
      asOf: AS_OF,
      byAsset: new Map([
        ['UP', { symbol: 'UP-USDC', last: '120', open: '100', windowStart: Date.parse('2026-11-24T11:00:00.000Z') }],
        ['DOWN', { symbol: 'DOWN-USDC', last: '170', open: '200', windowStart: Date.parse('2026-11-24T11:00:00.000Z') }],
        ['BTC', { symbol: 'BTC-USDC', last: '60100', open: '60100', windowStart: Date.parse('2026-11-24T11:00:00.000Z') }],
        ['QUIET', { symbol: 'QUIET-USDC', last: null, open: null, windowStart: null }],
        ['OLD', { symbol: 'OLD-USDC', last: '10', open: null, windowStart: null }],
      ]),
    };
    const s = standing(
      [
        wallet({
          state: 'read',
          asOf: AS_OF,
          rows: [
            { asset: 'TESTUSD', amount: '90' },
            { asset: 'QUIET', amount: '2' },
          ],
        }),
        {
          id: 'venue',
          label: 'TEST venue simulator',
          test: true,
          read: {
            state: 'read',
            asOf: AS_OF,
            rows: [
              { asset: 'USDC', amount: '100' },
              { asset: 'UP', amount: '0.5' },
              { asset: 'DOWN', amount: '0.5' },
              { asset: 'BTC', amount: '0.001' },
              { asset: 'OLD', amount: '1' },
            ],
          },
        },
        partner,
      ],
      PRICES,
      'USD',
      venueQuotes,
    );
    expect(s.totalUsd).toBe('365.10');
    expect(s.unpriced).toEqual(['TESTUSD', 'QUIET']);
    expect(s.valuation).not.toBeNull();
    expect(s.valuation!.unpricedReasons).toEqual({
      TESTUSD: 'no_market',
      QUIET: 'no_price_yet',
    });
    const byAsset = new Map(s.valuation!.rows.map((r) => [r.asset, r]));
    expect(byAsset.get('USDC')).toMatchObject({ class: 'cash', priceUsd: '1', usdValue: '100', priceSymbol: null });
    expect(byAsset.get('USDT')).toMatchObject({ class: 'cash', priceUsd: '1', usdValue: '50', priceSymbol: null });
    expect(byAsset.get('UP')).toMatchObject({
      class: 'crypto',
      priceUsd: '120',
      usdValue: '60',
      usdChange24h: '10',
      changeRatio: '0.2',
      priceSymbol: 'UP-USDC',
    });
    expect(byAsset.get('DOWN')).toMatchObject({
      class: 'crypto',
      priceUsd: '170',
      usdValue: '85',
      usdChange24h: '-15',
      changeRatio: '-0.15',
      priceSymbol: 'DOWN-USDC',
    });
    expect(byAsset.get('TESTUSD')).toMatchObject({ priceUsd: null, usdValue: null, share: null });
    expect(byAsset.get('QUIET')).toMatchObject({ priceUsd: null, usdValue: null, share: null });

    const movers = moversOf(s.valuation!);
    expect(movers.best.map((r) => r.asset)).toEqual(['UP']);
    expect(movers.worst.map((r) => r.asset)).toEqual(['DOWN']);
    expect(movers.flat.map((r) => r.asset)).toEqual(['BTC']);
    expect(movers.unranked).toEqual(['OLD']);
  });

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
    expect(s.totalUsd).toBe('100.00');
    expect(s.prices).toBeNull();
    expect(s.valuation).toBeNull();
    expect(s.unpriced).toEqual(['BTC']);
  });
});

describe('the perp account’s USDC counts as USDC (#12908)', () => {
  it('the venue’s recorded USDC-PERP row is valued at 1.00, in the total, and nothing is left unpriced', async () => {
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

describe('the venue line reads the venue’s withdrawable figure', () => {
  const balances = [{ asset: 'USDC', free: '2130.87165', locked: '0', total: '2130.87165' }];

  // Catches: Home showing the venue's free balance as "Withdrawable", the fee too high, in the venue line and in Spendable now.
  it('J-bank-31 #1: the row the account summary names shows its withdrawable, not the free balance', () => {
    expect(venueRows(balances, [], { asset: 'USDC', withdrawable: '2129.87165' })[0]!.withdrawable).toBe('2129.87165');
    expect(venueRows(balances, [], { asset: 'USDC-PERP', withdrawable: '1' })[0]!.withdrawable).toBe('2130.87165');
    expect(venueRows(balances, [], { asset: 'USDC' })[0]!.withdrawable, 'no figure reported: the free balance').toBe('2130.87165');
  });
});

describe('the total counts what open positions make or lose', () => {
  const ok = <T>(value: T) => Promise.resolve({ ok: true as const, data: { value, asOf: PRICES.asOf } });
  const no = (code: string) => Promise.resolve({ ok: false as const, reason: 'refused' as const, code, message: code });
  const account = (
    balance: { asset: string; free: string; locked: string; total: string },
    summary: ReturnType<typeof no> | ReturnType<typeof ok<object>>,
  ) =>
    readVenue(
      {
        balances: () => ok([balance]),
        openOrders: () => ok([]),
        vaultHoldings: () => no('venue.not_offered'),
        stakingAccount: () => no('venue.not_offered'),
        accountSummary: () => summary,
      } as never,
      '0xann',
    );
  const isolated = (unrealisedPnl: string, margin = '515.54915') =>
    [{ symbol: 'ETH-PERP', side: 'long', size: '1', marginMode: 'isolated', margin, unrealisedPnl }] as never;
  const cross = (unrealisedPnl: string) =>
    [{ symbol: 'ETH-PERP', side: 'long', size: '1', marginMode: 'cross', margin: '500', unrealisedPnl }] as never;
  const own = { asset: 'USDC', free: '9483.66', locked: '515.54915', total: '9999.20915' };

  // Catches: the total built from the balance rows alone, so a losing account reads as worth more than it is; or the open result added a second
  // time where the rows hold it already. Every figure is a plain decimal, so types miss both, and each row alone is right.
  it.each([
    ['isolated, in profit', own, { asset: 'USDC', equity: '10006.60915' }, isolated('7.4'), '10006.61', '10006.60915', '522.94915'],
    ['isolated, in loss', own, { asset: 'USDC', equity: '9899.10915' }, isolated('-100.1'), '9899.11', '9899.10915', '415.44915'],
    [
      'cross, in loss',
      { asset: 'USDC', free: '9400', locked: '600', total: '10000' },
      { asset: 'USDC', equity: '9900' },
      cross('-100'),
      '9900.00',
      '9900',
      '500',
    ],
    [
      'one balance that holds the result already, whose summary tells only the part behind positions',
      { asset: 'USDC', free: '9483.66', locked: '522.94915', total: '10006.60915' },
      { asset: 'USDC', equity: '522.94915', whole: { known: true, value: '10006.60915' } },
      isolated('7.4'),
      '10006.61',
      '10006.60915',
      '522.94915',
    ],
    [
      'a futures side that holds the result already',
      { asset: 'USDC-PERP', free: '9483.66', locked: '522.94915', total: '10006.60915' },
      { asset: 'USDC-PERP', equity: '10006.60915' },
      isolated('7.4'),
      '10006.61',
      '10006.60915',
      '522.94915',
    ],
    [
      'no figure for the whole: the balance is all there is',
      { asset: 'USDC', free: '9483.66', locked: '522.94915', total: '10006.60915' },
      { asset: 'USDC', equity: '522.94915', whole: { known: false } },
      isolated('7.4'),
      '10006.61',
      '10006.60915',
      '522.94915',
    ],
  ])('%s', async (_, balance, summary, positions, total, worth, inPositions) => {
    const read = await account(balance, ok(summary));
    if (!read.ok) throw new Error(read.message);
    const now = standing([{ id: 'venue', label: 'TEST venue', read: venuePart({ data: read.data, failure: null }) }], PRICES, 'USD');
    expect([now.totalUsd, now.valuation?.totalUsd, now.parts[0]!.valueUsd, now.valuation?.cashUsd]).toEqual([total, total, worth, worth]);
    // what is free and locked stays what the exchange says, and no split tells the open result as money that can be used
    expect(deskHoldings(now, read.data.rows, now.valuation).rows).toMatchObject([
      { free: balance.free, locked: balance.locked, valueUsd: worth },
    ]);
    expect(allocateStanding(now, read.data.rows, null)).toMatchObject({
      totalValueUsd: worth,
      types: [{ valueUsd: balance.free }, { valueUsd: inPositions }],
    });
    expect(allocation(now.valuation, positions)).toMatchObject({ cash: balance.free, margin: inPositions });
  });

  // Catches: the total without the open result shown as the whole one while the account's worth can't be read.
  it('is unread while the account’s worth can’t be read, and stands on the rows where an exchange never tells it', async () => {
    expect(await account(own, no('venue.unreachable'))).toMatchObject({ ok: false });
    expect(await account(own, no('venue.not_offered'))).toMatchObject({ ok: true, data: { worth: null, rows: [{ total: '9999.20915' }] } });
  });
});
