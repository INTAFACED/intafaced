import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { atSellPrice, lotsMissingCost, pnlFigures, pnlView, saleFeesUsd, viewFromQuery, unknownShareOf, type LotBook, type LotBookLot, type LotBookSale } from './pnl-model';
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
    expect(noCost.realised).toEqual({ kind: 'unknown', reason: 'cost_unknown' });
    expect(noCost.all).toEqual({ kind: 'unknown', reason: 'cost_unknown' });
    const noPrice = pnlFigures(full, [rows[1]!], now);
    expect(noPrice.unrealised).toEqual({ kind: 'unknown', reason: 'no_price' });
    expect(noPrice.day).toEqual({ kind: 'unknown', reason: 'no_price' });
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
    });
    const short = {
      ...full,
      assets: [{ assetId: asAssetId('BTC'), openQty: '1', openCostUsd: null, held: '0.5', uncountedQty: '0' }],
      residuals: ['tax.lot_book_unreconciled'],
    };
    expect(pnlFigures(short, rows, now).day).toEqual({ kind: 'unknown', reason: 'cost_unknown' });
  });
});

