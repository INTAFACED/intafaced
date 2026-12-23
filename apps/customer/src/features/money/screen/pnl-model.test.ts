import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import {
  atSellPrice,
  coinMethod,
  lotAccountFromQuery,
  lotAccounts,
  lotsMissingCost,
  lotsOf,
  pickableLots,
  pnlFigures,
  pnlView,
  saleFeesUsd,
  spaceOf,
  viewFromQuery,
  unknownShareOf,
  type LotBook,
  type LotBookLot,
  type LotBookSale,
} from './pnl-model';
import { fundingTotal } from './pnl-desk-model';
import { perpBook, perpFigures, withPerps, type PerpFill } from './pnl-perps';
import type { MoneyRow } from './portfolio-source';

const book = (over: Partial<LotBook> = {}): LotBook => ({
  method: 'FIFO',
  preview: false,
  choices: { status: 'saved', accountMethod: null, assetMethods: [], days: [], picks: [], includeTransfers: null },
  indicator: 'indicator_not_tax_advice',
  assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '1', uncountedQty: '0' }],
  sales: [],
  lots: [],
  realizedUsd: '200',
  includeTransfers: true,
  feesUsd: '0',
  termRule: { status: 'unset', code: 'tax.term_rule_unset' },
  residuals: [],
  ...over,
});
const row = (asset: string, amount: string, usdValue: string | null): MoneyRow => ({
  asset,
  class: 'crypto',
  amount,
  usdValue,
  usdChange24h: null,
  changeRatio: null,
  share: null,
  priceSymbol: null,
  priceUsd: null,
});

const partialSale = (sale: Partial<LotBookSale>): LotBookSale => sale as LotBookSale;

describe('atSellPrice (#10702: unrealised is what selling now would return)', () => {
  const priced = (asset: string, amount: string, usdValue: string, priceSymbol: string): MoneyRow => ({
    ...row(asset, amount, usdValue),
    priceSymbol,
    priceUsd: null,
  });
  it('values a coin at its best bid, not the last trade: 1 BTC bought for 200, last 250, bid 240, is +40', () => {
    const rows = atSellPrice([priced('BTC', '1', '250', 'BTC-USDT')], { 'BTC/USDT': { bid: '240' } });
    expect(rows).toEqual([{ ...priced('BTC', '1', '250', 'BTC-USDT'), usdValue: '240', priceUsd: '240' }]);
    expect(pnlView(book(), rows).unrealisedUsd).toBe('40');
  });
  it('right after a buy at the ask, unrealised is the spread and the fee, not the fee alone', () => {
    const bought = book({
      assets: [{ assetId: asAssetId('BTC'), openQty: '0.00153846', openCostUsd: '99.9', held: '0.00153846', uncountedQty: '0' }],
    });
    const atLast = [priced('BTC', '0.00153846', '99.80063668', 'BTC/USDT')];
    expect(pnlView(bought, atLast).unrealisedUsd).toBe('-0.09936332');
    const atBid = atSellPrice(atLast, { 'BTC/USDT': { bid: '64683.23' } });
    expect(pnlView(bought, atBid).unrealisedUsd).toBe('-0.3874379742');
  });
  it('keeps the row when its market has no bid, or it has no price at all', () => {
    const rows = [priced('BTC', '1', '250', 'BTC-USDT'), row('USDT', '10', '10'), row('XAU', '1', null)];
    expect(atSellPrice(rows, { 'BTC/USDT': { bid: null } })).toEqual(rows);
    expect(atSellPrice(rows, {})).toEqual(rows);
    expect(atSellPrice(rows, null)).toEqual(rows);
    expect(atSellPrice(null, {})).toBeNull();
  });
});

describe('pnlView', () => {
  it('values only the part the trades account for when more is held (a deposit on top)', () => {
    const view = pnlView(
      book({ assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '2', uncountedQty: '0' }] }),
      [row('BTC', '2', '500')],
    );
    expect(view.assets[0]).toMatchObject({ valueUsd: '250', unrealisedUsd: '50', knownQty: '1', otherQty: '1' });
  });

  it('an unknown cost is not zero: unrealised is null with a reason', () => {
    const view = pnlView(
      book({ assets: [{ assetId: asAssetId('ETH'), openQty: '10', openCostUsd: null, held: '10', uncountedQty: '0' }] }),
      [row('ETH', '10', '900')],
    );
    expect(view.assets[0]).toMatchObject({ costUsd: null, valueUsd: '900', unrealisedUsd: null, reason: 'cost_unknown' });
    expect(view.unrealisedUsd).toBeNull();
  });

  it('when coins left another way the cost is unknown and says so', () => {
    const view = pnlView(
      book({
        assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: null, held: '0.4', uncountedQty: '0' }],
        residuals: ['tax.lot_book_unreconciled'],
      }),
      [row('BTC', '0.4', '100')],
    );
    expect(view.assets[0]).toMatchObject({ unrealisedUsd: null, reason: 'not_reconciled' });
  });

  it('the total is unknown if any asset is unknown, and coins with no open lot are not listed', () => {
    const view = pnlView(
      book({
        assets: [
          { assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '1', uncountedQty: '0' },
          { assetId: asAssetId('ETH'), openQty: '10', openCostUsd: null, held: '10', uncountedQty: '0' },
          { assetId: asAssetId('USDT'), openQty: '0', openCostUsd: '0', held: '300', uncountedQty: '0' },
        ],
      }),
      [row('BTC', '1', '250'), row('ETH', '10', '900')],
    );
    expect(view.assets.map((a) => a.asset)).toEqual(['BTC', 'ETH']);
    expect(view.unrealisedUsd).toBeNull();
  });
});

describe('average price and the method in the link', () => {
  it('average price is open cost over open quantity, fee inside: 0.0999 BTC received for 7.7 USDT is 77.077077...', () => {
    const view = pnlView(
      book({ assets: [{ assetId: asAssetId('BTC'), openQty: '0.0999', openCostUsd: '7.7', held: '0.0999', uncountedQty: '0' }] }),
      [row('BTC', '0.0999', '13.2867')],
    );
    expect(view.assets[0]!.avgPriceUsd).toBe('77.077077077077077077');
    expect(view.assets[0]!.costUsd).toBe('7.7');
  });

  it('an unknown cost has no average price, never a zero', () => {
    const view = pnlView(book({ assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: null, held: '1', uncountedQty: '0' }] }), [
      row('BTC', '1', '250'),
    ]);
    expect(view.assets[0]!.avgPriceUsd).toBeNull();
  });
});

describe('lots', () => {
  const lot = (id: string, assetId: string, source: LotBookLot['source']): LotBookLot => ({
    id,
    assetId: asAssetId(assetId),
    acquiredAt: '2026-10-20T10:00:00.000Z',
    source,
    qty: '1',
    remaining: '1',
    costUsd: null,
    remainingCostUsd: null,
    valuedAt: null,
    daysHeld: 0,
    termClass: null,
    counted: true,
  });
  const lots = book({ lots: [lot('lot:a:ETH', 'ETH', 'trade'), lot('lot:b:BTC', 'BTC', 'deposit'), lot('lot:c:ETH', 'ETH', 'reward')] });

  it('splits the lots of a coin by the account they sit in, main first, and ?account= picks one or all', () => {
    const SPACE = '33333333-3333-4333-8333-333333333333';
    const carried = {
      ...lot('lot:a:ETH>mv', 'ETH', 'trade'),
      spaceId: SPACE,
      carriedFrom: { lotId: 'lot:a:ETH', txId: 'mv', movedAt: '2026-10-21T10:00:00.000Z' },
    };
    const spaced = book({
      lots: [...lots.lots, carried],
      spaces: { status: 'read', list: [{ spaceId: SPACE, assetId: asAssetId('ETH'), name: 'Cold TEST', archived: true }] },
    });
    expect(lotAccounts(spaced, 'ETH')).toEqual(['main', SPACE]);
    expect(lotAccounts(spaced, 'BTC')).toEqual(['main']);
    expect(lotsOf(spaced, 'ETH', SPACE).map((l) => l.id)).toEqual(['lot:a:ETH>mv']);
    expect(lotsOf(spaced, 'ETH', 'main').map((l) => l.id)).toEqual(['lot:a:ETH', 'lot:c:ETH']);
    expect(lotsOf(spaced, 'ETH').map((l) => l.id)).toHaveLength(3);
    expect(lotAccountFromQuery(`?account=${SPACE}`, lotAccounts(spaced, 'ETH'))).toBe(SPACE);
    expect(lotAccountFromQuery('?account=nope', lotAccounts(spaced, 'ETH'))).toBe('all');
    expect(spaceOf(spaced, SPACE)).toEqual({ name: 'Cold TEST', archived: true });
    const sale = partialSale({
      assetId: asAssetId('ETH'),
      disposedAt: '2026-10-22T10:00:00.000Z',
      matches: [],
    });
    expect(pickableLots(spaced, sale).map((l) => l.id)).toEqual(['lot:a:ETH', 'lot:c:ETH']);
    expect(spaceOf(book({ spaces: { status: 'unavailable', code: 'tax.own_spaces_unavailable' } }), SPACE)).toBeNull();
  });

  it('a sale can pick a lot of its own coin that arrived by then; a coin method is read from the saved choices', () => {
    const later = { ...lot('lot:d:ETH', 'ETH', 'trade'), acquiredAt: '2026-10-22T10:00:00.000Z' };
    const withLater = book({
      ...lots,
      lots: [...lots.lots, later],
      choices: {
        status: 'saved',
        accountMethod: null,
        assetMethods: [{ assetId: asAssetId('ETH'), method: 'HIFO' }],
        days: [],
        picks: [],
        includeTransfers: null,
      },
    });
    const sale: LotBookSale = {
      kind: 'sale',
      counted: 'all',
      method: 'FIFO',
      methodSource: 'default',
      pickedLotId: null,
      assetId: asAssetId('ETH'),
      txId: 's1',
      disposedAt: '2026-10-21T10:00:00.000Z',
      qty: '1',
      unmatchedQty: '0',
      proceedsUsd: null,
      costUsd: null,
      realizedUsd: null,
      matches: [],
    };
    expect(pickableLots(withLater, sale).map((l) => l.id)).toEqual(['lot:a:ETH', 'lot:c:ETH']);
    const usedUp = book({
      ...withLater,
      lots: withLater.lots.map((l) => (l.id === 'lot:a:ETH' || l.id === 'lot:c:ETH' ? { ...l, remaining: '0' } : l)),
      sales: [
        {
          ...sale,
          txId: 's2',
          disposedAt: '2026-10-21T12:00:00.000Z',
          matches: [{ lotId: 'lot:c:ETH', qty: '1', costUsd: null, proceedsUsd: null, realizedUsd: null, counted: true }],
        },
      ],
    });
    expect(pickableLots(usedUp, sale).map((l) => l.id)).toEqual(['lot:c:ETH']);
    expect(coinMethod(withLater, 'ETH')).toBe('HIFO');
    expect(coinMethod(withLater, 'BTC')).toBeNull();
    expect(coinMethod(book({ choices: { status: 'unwired', code: 'tax.basis_store_unwired' } }), 'ETH')).toBeNull();
  });
});

describe('missing cost', () => {
  const missing = {
    items: [
      {
        lotId: 'lot:d1:BTC',
        assetId: asAssetId('BTC'),
        kind: 'open' as const,
        qty: '0.003',
        code: 'tax.cost_basis_unavailable' as const,
        effect: 'unknown share' as const,
        saleTxId: null,
      },
      {
        lotId: 'lot:d1:BTC',
        assetId: asAssetId('BTC'),
        kind: 'disposal' as const,
        qty: '0.001',
        code: 'tax.cost_basis_unavailable' as const,
        effect: 'unknown share' as const,
        saleTxId: 's1',
      },
      {
        lotId: null,
        assetId: asAssetId('BTC'),
        kind: 'disposal' as const,
        qty: '0.0005',
        code: 'tax.lot_underflow' as const,
        effect: 'unknown share' as const,
        saleTxId: 's2',
      },
    ],
  };

  it('lists the open lots with no cost, and the unknown parts of one sale', () => {
    expect(lotsMissingCost(missing).map((item) => item.lotId)).toEqual(['lot:d1:BTC']);
    expect(unknownShareOf(missing, { txId: 's1', assetId: asAssetId('BTC') }).map((item) => item.qty)).toEqual(['0.001']);
    expect(unknownShareOf(missing, { txId: 's2', assetId: asAssetId('BTC') }).map((item) => item.lotId)).toEqual([null]);
    expect(unknownShareOf(missing, { txId: 's3', assetId: asAssetId('BTC') })).toEqual([]);
  });
});

describe('the five views (J-portfolio-05 #1)', () => {
  const now = Date.parse('2026-10-24T12:00:00.000Z');
  const lot = (over: Partial<LotBookLot>): LotBookLot => ({
    id: 'lot:x:BTC',
    assetId: asAssetId('BTC'),
    acquiredAt: '2026-10-01T10:00:00.000Z',
    source: 'trade',
    qty: '1',
    remaining: '1',
    costUsd: '100',
    remainingCostUsd: '100',
    valuedAt: null,
    daysHeld: 23,
    termClass: null,
    counted: true,
    ...over,
  });
  const sale = (over: Partial<LotBookSale>): LotBookSale => ({
    kind: 'sale',
    counted: 'all',
    method: 'FIFO',
    methodSource: 'default',
    pickedLotId: null,
    assetId: asAssetId('BTC'),
    txId: 's1',
    disposedAt: '2026-10-10T10:00:00.000Z',
    qty: '0.5',
    unmatchedQty: '0',
    proceedsUsd: '90',
    costUsd: '50',
    realizedUsd: '40',
    matches: [],
    ...over,
  });
  const full = book({
    assets: [
      { assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '190', held: '1', uncountedQty: '0' },
      { assetId: asAssetId('ETH'), openQty: '0', openCostUsd: '0', held: '2', uncountedQty: '2' },
    ],
    lots: [
      lot({ id: 'lot:a:BTC', remaining: '0.5', remainingCostUsd: '50' }),
      lot({
        id: 'lot:b:BTC',
        acquiredAt: '2026-10-24T06:00:00.000Z',
        qty: '0.5',
        remaining: '0.5',
        costUsd: '140',
        remainingCostUsd: '140',
      }),
      lot({
        id: 'lot:c:ETH',
        assetId: asAssetId('ETH'),
        source: 'deposit',
        qty: '2',
        remaining: '2',
        costUsd: null,
        remainingCostUsd: null,
        counted: false,
      }),
    ],
    sales: [
      sale({ txId: 'w1', kind: 'moved_out', disposedAt: '2026-10-12T10:00:00.000Z', realizedUsd: '25' }),
      sale({ fee: { status: 'known', assetId: asAssetId('USDT'), amount: '1.5', usd: '1.5' } }),
    ],
    realizedUsd: '65',
    includeTransfers: false,
  });
  const rows = [
    { ...row('BTC', '1', '300'), usdChange24h: '30' },
    { ...row('ETH', '2', '4000'), usdChange24h: '-80' },
  ];

  it('all time is realised plus unrealised: 65 + (300 - 190) = 175', () => {
    const f = pnlFigures(full, rows, now);
    expect(f.realised).toEqual({ kind: 'value', usd: '65' });
    expect(f.unrealised).toEqual({ kind: 'value', usd: '110' });
    expect(f.all).toEqual({ kind: 'value', usd: '175' });
  });

  it('last is the newest trade: the buy six hours ago, worth 150 now for 140, is +10; a withdrawal is not a trade', () => {
    const f = pnlFigures(full, rows, now);
    expect(f.last).toEqual({
      trade: { kind: 'buy', assetId: asAssetId('BTC'), at: '2026-10-24T06:00:00.000Z', figure: { kind: 'value', usd: '10' } },
      figure: { kind: 'value', usd: '10' },
    });
    const older = pnlFigures({ ...full, lots: full.lots.filter((l) => l.id !== 'lot:b:BTC') }, rows, now);
    expect(older.last.trade).toMatchObject({ kind: 'sale', assetId: asAssetId('BTC'), at: '2026-10-10T10:00:00.000Z' });
    expect(older.last.figure).toEqual({ kind: 'value', usd: '40' });
  });

  it('24 hours: the old half moved with the price (30 x 0.5 = 15), the new half counts from its cost (150 - 140 = 10); the uncounted ETH stays out', () => {
    expect(pnlFigures(full, rows, now).day).toEqual({ kind: 'value', usd: '25' });
  });

  it('an unknown part is unknown, never zero; nothing to measure says so', () => {
    const noCost = pnlFigures({ ...full, realizedUsd: null }, rows, now);
    expect(noCost.realised).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'sales' }], known: '65' });
    expect(noCost.all).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'sales' }], known: '175' });
    const noPrice = pnlFigures(full, [rows[1]!], now);
    expect(noPrice.unrealised).toEqual({ kind: 'unknown', reason: 'no_price', missing: [{ coin: 'BTC' }] });
    expect(noPrice.day).toEqual({ kind: 'unknown', reason: 'no_price', missing: [{ coin: 'BTC' }] });
    const empty = pnlFigures(book({ assets: [], lots: [], sales: [], realizedUsd: '0' }), rows, now);
    expect(empty).toMatchObject({
      all: { kind: 'none', reason: 'no_trades' },
      realised: { kind: 'none', reason: 'no_trades' },
      unrealised: { kind: 'none', reason: 'no_open_lots' },
      last: { trade: null, figure: { kind: 'none', reason: 'no_trades' } },
      day: { kind: 'none', reason: 'no_open_lots' },
    });
    const closed = pnlFigures(book({ assets: [], lots: [], sales: [sale({})], realizedUsd: '40' }), rows, now);
    expect(closed.all).toEqual({ kind: 'value', usd: '40' });
  });

  it('?view= picks the view; absent or unknown is all time', () => {
    expect(viewFromQuery('')).toBe('all');
    expect(viewFromQuery('?view=day&method=FIFO')).toBe('day');
    expect(viewFromQuery('?view=last')).toBe('last');
    expect(viewFromQuery('?view=weekly')).toBe('all');
  });

  it("sale fees (#3): the counted sales' fees in dollars; a withdrawal has none; one unknown fee makes the total unknown", () => {
    expect(saleFeesUsd(full)).toBe('1.5');
    expect(saleFeesUsd(book({ sales: [] }))).toBe('0');
    expect(saleFeesUsd({ ...full, sales: [...full.sales, sale({ txId: 's2', fee: { status: 'unknown' } })] })).toBeNull();
    expect(saleFeesUsd({ ...full, sales: [...full.sales, sale({ txId: 's3', counted: 'none', fee: { status: 'unknown' } })] })).toBe('1.5');
  });

  it('a quantity from transfers left out is named on its own, not as "no recorded cost"', () => {
    const view = pnlView(
      book({ assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '2', uncountedQty: '0.5' }] }),
      [row('BTC', '2', '500')],
    );
    expect(view.assets[0]).toMatchObject({ knownQty: '1', otherQty: '0.5', uncountedQty: '0.5', valueUsd: '250', unrealisedUsd: '50' });
  });
  it('a coin held only in lots left out is listed as not counted, and stays out of every figure', () => {
    const only = book({
      assets: [{ assetId: asAssetId('ETH'), openQty: '0', openCostUsd: '0', held: '2', uncountedQty: '2' }],
      sales: [],
      realizedUsd: null,
    });
    const view = pnlView(only, rows);
    expect(view.assets).toMatchObject([
      { asset: 'ETH', knownQty: '0', uncountedQty: '2', otherQty: '0', reason: 'not_counted', costUsd: null },
    ]);
    expect(view.assets[0]!.valueUsd).toBe('4000');
    expect(view.unrealisedUsd).toBeNull();
    expect(pnlFigures(only, rows, now).unrealised).toEqual({ kind: 'none', reason: 'no_open_lots' });
  });

  it('not reconciled is checked against every open lot, counted or not', () => {
    const short = book({
      assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: null, held: '1.5', uncountedQty: '1' }],
      residuals: ['tax.lot_book_unreconciled'],
    });
    expect(pnlView(short, rows).assets[0]).toMatchObject({ reason: 'not_reconciled' });
  });

  it('a buy whose coins all left is not the last trade: the newest sale is', () => {
    const gone = { ...full, lots: full.lots.map((l) => (l.id === 'lot:b:BTC' ? { ...l, remaining: '0', remainingCostUsd: '0' } : l)) };
    expect(pnlFigures(gone, rows, now).last.trade).toMatchObject({ kind: 'sale', at: '2026-10-10T10:00:00.000Z' });
  });

  it('24 hours is unknown when the book is incomplete or a coin does not reconcile, never a number from lots it cannot trust', () => {
    expect(pnlFigures({ ...full, residuals: ['tax.lot_book_incomplete'] }, rows, now).day).toEqual({
      kind: 'unknown',
      reason: 'cost_unknown',
      missing: [{ coin: 'BTC' }],
    });
    const short = {
      ...full,
      assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: null, held: '0.5', uncountedQty: '0' }],
      residuals: ['tax.lot_book_unreconciled'],
    };
    expect(pnlFigures(short, rows, now).day).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ coin: 'BTC' }] });
  });
});

describe('perpetuals in the result (#16581)', () => {
  const now = Date.parse('2026-12-22T15:21:00.000Z');
  const position = {
    symbol: 'BTC-PERP',
    side: 'long' as const,
    size: '0.001',
    entryPrice: '88150',
    markPrice: '88000',
    unrealisedPnl: '-0.15',
    leverageBps: 50_000,
  };
  const fill = (over: Partial<PerpFill>): PerpFill => ({
    fillId: 'f1',
    symbol: 'BTC-PERP',
    side: 'buy',
    venueFee: '0.04',
    builderFee: '0',
    feeAsset: 'USDC',
    realisedPnl: null,
    filledAt: '2026-12-22T15:20:00.000Z',
    ...over,
  });
  const perps = new Set(['BTC-PERP']);
  const dollars = book({ assets: [], realizedUsd: null });

  // Catches: the page unable to say how the only open position is doing while Home can, and the venue's fees and funding
  // left out of the result; every figure is a string, so no type or schema sees it.
  it('one open position on received dollars gives the unrealised figure Home shows, and the result counts fees and funding', () => {
    const read = perpFigures('read', perpBook([position], [fill({})], perps), fundingTotal([{ amount: '-0.01', asset: 'USDC' }]));
    const figures = withPerps(pnlFigures(dollars, [row('USDC', '25', '25')], now), read);
    expect(figures.unrealised).toEqual({ kind: 'value', usd: position.unrealisedPnl });
    expect(figures.realised).toEqual({ kind: 'value', usd: '-0.05' });
    expect(figures.all).toEqual({ kind: 'value', usd: '-0.2' });
    expect(figures.day).toMatchObject({ kind: 'unknown', reason: 'perps_left_out' });
  });

  // Catches: a coin with no cost, or funding that could not be read, hiding the position's result or counting as zero unsaid.
  it('a coin with an unknown cost, or funding not read, leaves the known part visible, names what is missing and keeps the whole unknown', () => {
    const coin = book({
      assets: [
        { assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '200', held: '1', uncountedQty: '0' },
        { assetId: asAssetId('HYPE'), openQty: '1', openCostUsd: null, held: '1', uncountedQty: '0' },
      ],
      realizedUsd: null,
    });
    const spot = pnlFigures(coin, [row('BTC', '1', '250')], now);
    expect(spot.unrealised).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ coin: 'HYPE' }], known: '50' });
    const closed = fill({ fillId: 'f2', side: 'sell', realisedPnl: '2' });
    const read = perpFigures('read', perpBook([position], [fill({}), closed], perps), { kind: 'unknown' });
    const figures = withPerps(spot, read);
    expect(figures.unrealised).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ coin: 'HYPE' }], known: '49.85' });
    expect(figures.realised).toEqual({ kind: 'unknown', reason: 'cost_unknown', missing: [{ part: 'funding' }], known: '1.92' });
    expect(figures.all).toEqual({
      kind: 'unknown',
      reason: 'cost_unknown',
      missing: [{ coin: 'HYPE' }, { part: 'funding' }],
      known: '51.77',
    });
  });

  // Catches: positions that could not be read, or are still being read, shown as if there were none.
  it.each([
    ['unread', 'perps_unread'],
    ['reading', 'perps_reading'],
  ] as const)('positions that are %s are named, never left out in silence', (state, reason) => {
    const figures = withPerps(pnlFigures(book(), [row('BTC', '1', '250')], now), perpFigures(state, null, { kind: 'none' }));
    expect(figures.unrealised).toEqual({ kind: 'unknown', reason, missing: [{ part: 'perps' }], known: '50' });
  });
});

describe('venue account lots', () => {
  const VENUE = 'venue:test-venue:0x00000000000000000000000000000000000000a1';
  const lot = (over: Partial<LotBookLot>): LotBookLot => ({
    id: 'lot:t1:BTC',
    assetId: asAssetId('BTC'),
    acquiredAt: '2026-11-01T00:00:00.000Z',
    source: 'trade',
    qty: '1',
    remaining: '1',
    costUsd: '100',
    remainingCostUsd: '100',
    valuedAt: null,
    daysHeld: 9,
    termClass: null,
    counted: true,
    ...over,
  });
  const venueLot = lot({
    id: `lot:${VENUE}:f1:BTC`,
    venueAccount: VENUE,
    qty: '0.00999',
    remaining: '0.00999',
    costUsd: '600',
    remainingCostUsd: '600',
  });
  const withVenue = book({
    assets: [
      { assetId: asAssetId('BTC'), openQty: '1', openCostUsd: '100', held: '1', uncountedQty: '0' },
      { assetId: asAssetId('BTC'), openQty: '0.00999', openCostUsd: '600', held: '0.00999', uncountedQty: '0', venueAccount: VENUE },
    ],
    lots: [lot({}), venueLot],
    realizedUsd: null,
    venue: {
      status: 'read',
      test: true,
      accounts: [
        {
          account: VENUE,
          venueId: 'test-venue',
          owner: '0x00000000000000000000000000000000000000a1',
          subAccount: null,
          asOf: '2026-11-10T03:00:01.000Z',
        },
      ],
    },
  });

  it('a venue sale picks only among its own account’s lots, and a ledger sale never a venue lot', () => {
    const sale = (over: Partial<LotBookSale>): LotBookSale => ({
      kind: 'sale',
      counted: 'all',
      method: 'FIFO',
      methodSource: 'default',
      pickedLotId: null,
      assetId: asAssetId('BTC'),
      txId: 's1',
      disposedAt: '2026-11-11T00:00:00.000Z',
      qty: '0.001',
      unmatchedQty: '0',
      proceedsUsd: '59',
      costUsd: '60',
      realizedUsd: '-1',
      matches: [],
      ...over,
    });
    expect(pickableLots(withVenue, sale({ venueAccount: VENUE })).map((l) => l.id)).toEqual([venueLot.id]);
    expect(pickableLots(withVenue, sale({})).map((l) => l.id)).toEqual(['lot:t1:BTC']);
  });

  // Catches: coins held on the exchange left out of "24 hours" and "last trade" though the exchange gave their price
  it('the last 24 hours and the last buy count a venue lot at the venue’s own price', () => {
    const now = Date.parse('2026-11-12T00:00:00Z');
    const only = book({
      ...withVenue,
      assets: [withVenue.assets[1]!],
      lots: [venueLot],
    });
    const prices = new Map([['BTC', '61000']]);
    const figures = pnlFigures(only, null, now, prices, new Map([['BTC', '-1000']]));
    expect(figures.day).toEqual({ kind: 'value', usd: '-9.99' });
    expect(figures.last.figure).toEqual({ kind: 'value', usd: '9.39' });
    expect(pnlFigures(only, null, now, prices).day).toEqual({ kind: 'unknown', reason: 'no_price', missing: [{ coin: 'BTC' }] });
    const boughtToday = book({ ...only, lots: [{ ...venueLot, acquiredAt: '2026-11-11T12:00:00.000Z' }] });
    expect(pnlFigures(boughtToday, null, now, prices).day).toEqual({ kind: 'value', usd: '9.39' });
  });

  it('the realised figure is the book’s total, ledger and venue together', () => {
    const sold = book({
      ...withVenue,
      sales: [
        {
          kind: 'sale',
          counted: 'all',
          method: 'FIFO',
          methodSource: 'default',
          pickedLotId: null,
          assetId: asAssetId('BTC'),
          txId: `${VENUE}:f3`,
          disposedAt: '2026-11-11T00:00:00.000Z',
          qty: '0.00999',
          unmatchedQty: '0',
          proceedsUsd: '592.6',
          costUsd: '600',
          realizedUsd: '-7.4',
          matches: [],
          venueAccount: VENUE,
        },
      ],
      realizedUsd: '-7.4',
    });
    expect(pnlFigures(sold, [row('BTC', '1', '150')], Date.parse('2026-11-12T00:00:00Z')).realised).toEqual({ kind: 'value', usd: '-7.4' });
    expect(pnlView(sold, null).realisedUsd).toBe('-7.4');
  });
});
