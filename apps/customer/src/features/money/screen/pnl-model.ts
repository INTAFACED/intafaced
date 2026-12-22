import {
  LOT_BOOK_METHODS,
  type LotBookAnswer,
  type LotBookLot,
  type LotBookMethod,
  type LotBookSale,
} from '@intafaced/contracts/tax-lot-book';
import { dec, decOrNull, ratio, sub, sumOf, times, type Scaled } from '../../../data/decimal';
import type { Decimal } from '../../../data';
import type { MoneyRow } from './portfolio-source';

export type { LotBookAnswer as LotBook, LotBookChoices, LotBookLot, LotBookSale, LotMethodSource } from '@intafaced/contracts/tax-lot-book';
import type { missingBasisSchema as MissingBasisSchema } from '@intafaced/contracts/tax-lot-book';
import type { z } from 'zod';
export type MissingBasis = z.infer<typeof MissingBasisSchema>;
export type MissingBasisItem = MissingBasis['items'][number];

export const LOT_METHODS = LOT_BOOK_METHODS;
export type LotMethod = LotBookMethod;

export function methodFromQuery(search: string): LotMethod | 'saved' | { unknown: string } {
  const raw = new URLSearchParams(search).get('method');
  if (raw === null || raw === '') return 'saved';
  const upper = raw.toUpperCase();
  return (LOT_METHODS as readonly string[]).includes(upper) ? (upper as LotMethod) : { unknown: raw };
}

export type UnknownReason = 'cost_unknown' | 'no_price' | 'not_reconciled' | 'not_counted';

export interface AssetPnl {
  asset: string;
  knownQty: Decimal;
  otherQty: Decimal;
  uncountedQty: Decimal;
  costUsd: Decimal | null;
  avgPriceUsd: Decimal | null;
  valueUsd: Decimal | null;
  unrealisedUsd: Decimal | null;
  unrealisedRatio: Decimal | null;
  reason: UnknownReason | null;
  venueAccount?: string;
}

export interface PnlView {
  assets: AssetPnl[];
  unrealisedUsd: Decimal | null;
  realisedUsd: Decimal | null;
}

function otherOf(held: Scaled | null, open: Scaled): Decimal {
  const left = held === null ? 0n : held - open;
  return decOrNull(left > 0n ? left : 0n) ?? '0';
}

export function atSellPrice(
  rows: readonly MoneyRow[] | null,
  tickers: Readonly<Record<string, { bid: Decimal | null } | undefined>> | null,
): MoneyRow[] | null {
  if (rows === null || tickers === null) return rows === null ? null : [...rows];
  return rows.map((row) => {
    if (row.priceSymbol === null || dec(row.usdValue) === null) return row;
    const bid = dec(tickers[row.priceSymbol.replace('-', '/')]?.bid);
    const amount = dec(row.amount);
    if (bid === null || bid <= 0n || amount === null) return row;
    return { ...row, usdValue: decOrNull(times(amount, bid)), priceUsd: decOrNull(bid) };
  });
}

function valueOf(row: MoneyRow | undefined, qty: Scaled): Scaled | null {
  const total = dec(row?.amount);
  const worth = dec(row?.usdValue);
  if (total === null || total <= 0n || worth === null) return null;
  const share = ratio(qty, total);
  return share === null ? null : times(worth, share > 10n ** 18n ? 10n ** 18n : share);
}

export type VenuePrices = ReadonlyMap<string, Decimal>;

export function venueSellPrice(bid: Decimal | null): Decimal | null {
  const b = dec(bid);
  return b === null || b <= 0n ? null : decOrNull(b);
}

export function pnlView(book: LotBookAnswer, rows: readonly MoneyRow[] | null, venuePrices: VenuePrices = new Map()): PnlView {
  const byAsset = new Map((rows ?? []).map((row) => [row.asset, row]));
  const assets: AssetPnl[] = [];
  for (const line of book.assets) {
    const open = dec(line.openQty);
    const uncounted = dec(line.uncountedQty) ?? 0n;
    if (open === null) continue;
    if (open <= 0n) {
      if (uncounted > 0n)
        assets.push({
          asset: line.assetId,
          knownQty: '0',
          otherQty: otherOf(dec(line.held), uncounted),
          uncountedQty: line.uncountedQty,
          costUsd: null,
          avgPriceUsd: null,
          valueUsd: decOrNull(valueOf(byAsset.get(line.assetId), uncounted)),
          unrealisedUsd: null,
          unrealisedRatio: null,
          reason: 'not_counted',
          ...(line.venueAccount === undefined ? {} : { venueAccount: line.venueAccount }),
        });
      continue;
    }
    const cost = dec(line.openCostUsd);
    let reason: UnknownReason | null = null;
    if (cost === null)
      reason =
        book.residuals.includes('tax.lot_book_unreconciled') && dec(line.held)! < open + uncounted ? 'not_reconciled' : 'cost_unknown';
    const venuePrice = line.venueAccount === undefined ? null : dec(venuePrices.get(line.assetId));
    const value =
      line.venueAccount === undefined ? valueOf(byAsset.get(line.assetId), open) : venuePrice === null ? null : times(open, venuePrice);
    if (value === null && reason === null) reason = 'no_price';
    const unrealised = cost !== null && value !== null ? sub(value, cost) : null;
    assets.push({
      asset: line.assetId,
      knownQty: line.openQty,
      otherQty: otherOf(dec(line.held), open + uncounted),
      uncountedQty: line.uncountedQty,
      costUsd: line.openCostUsd,
      avgPriceUsd: cost === null ? null : decOrNull(ratio(cost, open)),
      valueUsd: decOrNull(value),
      unrealisedUsd: decOrNull(unrealised),
      unrealisedRatio: unrealised !== null && cost !== null && cost > 0n ? decOrNull(ratio(unrealised, cost)) : null,
      reason: unrealised === null ? (reason ?? 'cost_unknown') : null,
      ...(line.venueAccount === undefined ? {} : { venueAccount: line.venueAccount }),
    });
  }
  const known = assets.filter((a) => a.reason !== 'not_counted').map((a) => dec(a.unrealisedUsd));
  const unrealisedUsd = known.length > 0 && known.every((v) => v !== null) ? decOrNull(sumOf(known as Scaled[])) : null;
  return { assets, unrealisedUsd, realisedUsd: book.realizedUsd };
}

export function lotAssets(book: LotBookAnswer): string[] {
  return [...new Set(book.lots.map((lot) => lot.assetId))];
}

export function lotAssetFromQuery(search: string, assets: readonly string[]): string | null {
  const raw = new URLSearchParams(search).get('asset')?.toUpperCase() ?? null;
  return raw !== null && assets.includes(raw) ? raw : (assets[0] ?? null);
}

export const lotAccountOf = (lot: LotBookLot): string => lot.venueAccount ?? lot.spaceId ?? 'main';

export function lotsOf(book: LotBookAnswer, asset: string, account: LotAccount = 'all'): LotBookLot[] {
  return book.lots.filter((lot) => lot.assetId === asset && (account === 'all' || lotAccountOf(lot) === account));
}

export type LotAccount = 'all' | 'main' | string;

export function venueAccountOf(book: LotBookAnswer, key: string): { owner: string; subAccount: string | null; asOf: string } | null {
  if (book.venue?.status !== 'read') return null;
  const found = book.venue.accounts.find((a) => a.account === key);
  return found === undefined ? null : { owner: found.owner, subAccount: found.subAccount, asOf: found.asOf };
}

export function spaceOf(book: LotBookAnswer, spaceId: string): { name: string; archived: boolean } | null {
  if (book.spaces?.status !== 'read') return null;
  const space = book.spaces.list.find((s) => s.spaceId === spaceId);
  return space === undefined ? null : { name: space.name, archived: space.archived };
}

export function lotAccounts(book: LotBookAnswer, asset: string): string[] {
  const held = new Set(lotsOf(book, asset).map(lotAccountOf));
  const spaces = book.spaces?.status === 'read' ? book.spaces.list.map((s) => s.spaceId) : [];
  const venues = book.venue?.status === 'read' ? book.venue.accounts.map((a) => a.account) : [];
  return ['main', ...spaces, ...venues].filter((id) => held.has(id));
}

export function lotAccountFromQuery(search: string, accounts: readonly string[]): LotAccount {
  const raw = new URLSearchParams(search).get('account');
  return raw !== null && accounts.includes(raw) ? raw : 'all';
}

export function unknownShareOf(missing: MissingBasis, sale: { txId: string; assetId: string }): MissingBasisItem[] {
  return missing.items.filter((item) => item.kind === 'disposal' && item.saleTxId === sale.txId && item.assetId === sale.assetId);
}

export function lotsMissingCost(missing: MissingBasis): MissingBasisItem[] {
  const seen = new Set<string>();
  return missing.items.filter((item) => {
    if (item.kind !== 'open' || item.lotId === null || seen.has(item.lotId)) return false;
    seen.add(item.lotId);
    return true;
  });
}

export function pickableLots(book: LotBookAnswer, sale: LotBookSale): LotBookLot[] {
  const usedFromHere = new Set(
    book.sales.filter((s) => s.assetId === sale.assetId && s.disposedAt >= sale.disposedAt).flatMap((s) => s.matches.map((m) => m.lotId)),
  );
  return book.lots.filter(
    (lot) =>
      lot.assetId === sale.assetId &&
      lot.spaceId === undefined &&
      lot.venueAccount === sale.venueAccount &&
      lot.acquiredAt <= sale.disposedAt &&
      (lot.carriedFrom === undefined || lot.carriedFrom.movedAt <= sale.disposedAt) &&
      (lot.remaining !== '0' || usedFromHere.has(lot.id)),
  );
}

export function coinMethod(book: LotBookAnswer, asset: string): LotMethod | null {
  return book.choices.status === 'saved' ? (book.choices.assetMethods.find((m) => m.assetId === asset)?.method ?? null) : null;
}

export const PNL_VIEWS = ['all', 'realised', 'unrealised', 'last', 'day'] as const;
export type PnlViewName = (typeof PNL_VIEWS)[number];

export function viewFromQuery(search: string): PnlViewName {
  const raw = new URLSearchParams(search).get('view');
  return (PNL_VIEWS as readonly string[]).includes(raw ?? '') ? (raw as PnlViewName) : 'all';
}

export type PnlFigure =
  | { kind: 'value'; usd: Decimal }
  | { kind: 'unknown'; reason: 'cost_unknown' | 'no_price' }
  | { kind: 'none'; reason: 'no_trades' | 'no_open_lots' };

export interface LastTrade {
  kind: 'sale' | 'buy';
  assetId: string;
  at: string;
  figure: PnlFigure;
}

export interface PnlFigures {
  all: PnlFigure;
  realised: PnlFigure;
  unrealised: PnlFigure;
  last: { trade: LastTrade | null; figure: PnlFigure };
  day: PnlFigure;
}

const DAY_MS = 86_400_000;
const known = (usd: Scaled): PnlFigure => ({ kind: 'value', usd: decOrNull(usd) ?? '0' });

function dayMoveOf(row: MoneyRow | undefined, qty: Scaled): Scaled | null {
  const total = dec(row?.amount);
  const change = dec(row?.usdChange24h);
  if (total === null || total <= 0n || change === null) return null;
  const share = ratio(qty, total);
  return share === null ? null : times(change, share);
}

export function pnlFigures(
  book: LotBookAnswer,
  rows: readonly MoneyRow[] | null,
  now: number,
  venuePrices: VenuePrices = new Map(),
  venueDayMoves: VenuePrices = new Map(),
): PnlFigures {
  const view = pnlView(book, rows, venuePrices);
  const byAsset = new Map((rows ?? []).map((row) => [row.asset, row]));
  const worthOf = (lot: LotBookLot, qty: Scaled): Scaled | null => {
    if (lot.venueAccount === undefined) return valueOf(byAsset.get(lot.assetId), qty);
    const price = dec(venuePrices.get(lot.assetId));
    return price === null ? null : times(qty, price);
  };
  const dayMove = (lot: LotBookLot, qty: Scaled): Scaled | null => {
    if (lot.venueAccount === undefined) return dayMoveOf(byAsset.get(lot.assetId), qty);
    const move = dec(venueDayMoves.get(lot.assetId));
    return move === null ? null : times(qty, move);
  };
  const counted = book.sales.filter((sale) => sale.counted !== 'none');
  const realised: PnlFigure =
    counted.length === 0
      ? { kind: 'none', reason: 'no_trades' }
      : book.realizedUsd === null
        ? { kind: 'unknown', reason: 'cost_unknown' }
        : known(dec(book.realizedUsd)!);
  const countedAssets = view.assets.filter((a) => a.reason !== 'not_counted');
  const unrealised: PnlFigure =
    countedAssets.length === 0
      ? { kind: 'none', reason: 'no_open_lots' }
      : view.unrealisedUsd === null
        ? { kind: 'unknown', reason: countedAssets.some((a) => a.reason === 'no_price') ? 'no_price' : 'cost_unknown' }
        : known(dec(view.unrealisedUsd)!);
  const part = (f: PnlFigure): Scaled | PnlFigure => (f.kind === 'value' ? dec(f.usd)! : f.kind === 'none' ? 0n : f);
  const r = part(realised);
  const u = part(unrealised);
  const all: PnlFigure =
    realised.kind === 'none' && unrealised.kind === 'none'
      ? { kind: 'none', reason: 'no_trades' }
      : typeof r !== 'bigint'
        ? r
        : typeof u !== 'bigint'
          ? u
          : known(r + u);

  const open = book.lots.filter((lot) => lot.counted && lot.spaceId === undefined && dec(lot.remaining)! > 0n);

  const lastSale = book.sales
    .filter((s) => s.kind === 'sale' && s.counted !== 'none')
    .sort((a, b) => b.disposedAt.localeCompare(a.disposedAt))[0];
  const lastBuy = book.lots
    .filter(
      (lot) =>
        lot.source === 'trade' && lot.carriedFrom === undefined && lot.counted && lot.spaceId === undefined && dec(lot.remaining)! > 0n,
    )
    .sort((a, b) => b.acquiredAt.localeCompare(a.acquiredAt))[0];
  let trade: LastTrade | null = null;
  if (lastSale && (!lastBuy || lastSale.disposedAt >= lastBuy.acquiredAt)) {
    trade = {
      kind: 'sale',
      assetId: lastSale.assetId,
      at: lastSale.disposedAt,
      figure: lastSale.realizedUsd === null ? { kind: 'unknown', reason: 'cost_unknown' } : known(dec(lastSale.realizedUsd)!),
    };
  } else if (lastBuy) {
    const remaining = dec(lastBuy.remaining)!;
    const cost = dec(lastBuy.remainingCostUsd);
    const worth = remaining > 0n ? worthOf(lastBuy, remaining) : 0n;
    trade = {
      kind: 'buy',
      assetId: lastBuy.assetId,
      at: lastBuy.acquiredAt,
      figure:
        cost === null
          ? { kind: 'unknown', reason: 'cost_unknown' }
          : worth === null
            ? { kind: 'unknown', reason: 'no_price' }
            : known(worth - cost),
    };
  }

  const untrusted = new Set(view.assets.filter((a) => a.reason === 'not_reconciled').map((a) => a.asset));
  let day: PnlFigure;
  if (open.length === 0) {
    day = { kind: 'none', reason: 'no_open_lots' };
  } else if (book.residuals.includes('tax.lot_book_incomplete') || open.some((lot) => untrusted.has(lot.assetId))) {
    day = { kind: 'unknown', reason: 'cost_unknown' };
  } else {
    let total: Scaled = 0n;
    day = known(0n);
    for (const lot of open) {
      const remaining = dec(lot.remaining)!;
      const before = Date.parse(lot.acquiredAt) <= now - DAY_MS;
      if (before) {
        const move = dayMove(lot, remaining);
        if (move === null) {
          day = { kind: 'unknown', reason: 'no_price' };
          break;
        }
        total += move;
      } else {
        const cost = dec(lot.remainingCostUsd);
        const worth = worthOf(lot, remaining);
        if (cost === null || worth === null) {
          day = { kind: 'unknown', reason: cost === null ? 'cost_unknown' : 'no_price' };
          break;
        }
        total += worth - cost;
      }
    }
    if (day.kind === 'value') day = known(total);
  }

  return { all, realised, unrealised, last: { trade, figure: trade?.figure ?? { kind: 'none', reason: 'no_trades' } }, day };
}

export function saleFeesUsd(book: LotBookAnswer): Decimal | null {
  let total: Scaled = 0n;
  for (const sale of book.sales) {
    if (sale.kind !== 'sale' || sale.counted === 'none') continue;
    if (sale.fee?.status !== 'known' || sale.fee.usd === null) return null;
    total += dec(sale.fee.usd)!;
  }
  return decOrNull(total);
}
