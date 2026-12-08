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

/**
 * Profit and loss, as the customer sees it. The lot book (tax.lotBook) says what was bought and sold and at what dollar
 * cost; the Money screen's own valuation says what the coins are worth now. Every figure is a decimal string or null:
 * a figure that cannot be known is null with a reason, never a zero.
 */

export type { LotBookAnswer as LotBook, LotBookChoices, LotBookLot, LotBookSale, LotMethodSource } from '@intafaced/contracts/tax-lot-book';
import type { missingBasisSchema as MissingBasisSchema } from '@intafaced/contracts/tax-lot-book';
import type { z } from 'zod';
export type MissingBasis = z.infer<typeof MissingBasisSchema>;
export type MissingBasisItem = MissingBasis['items'][number];

/** The methods the screen offers, in the order of the switch. AVERAGE is one running cost per coin for each asset. */
export const LOT_METHODS = LOT_BOOK_METHODS;
export type LotMethod = LotBookMethod;

/**
 * `?method=` on /money/pnl: absent is the customer's saved choices (else the product default FIFO); one of the methods is a
 * preview of that method for every sale; anything else is refused.
 */
export function methodFromQuery(search: string): LotMethod | 'saved' | { unknown: string } {
  const raw = new URLSearchParams(search).get('method');
  if (raw === null || raw === '') return 'saved';
  const upper = raw.toUpperCase();
  return (LOT_METHODS as readonly string[]).includes(upper) ? (upper as LotMethod) : { unknown: raw };
}

/** `not_counted`: the coin is held only in lots from transfers, which the customer leaves out of the figures. */
export type UnknownReason = 'cost_unknown' | 'no_price' | 'not_reconciled' | 'not_counted';

export interface AssetPnl {
  asset: string;
  /** Quantity whose cost the trades tell us. */
  knownQty: Decimal;
  /** Quantity held that no trade accounts for (arrived by deposit or transfer, or left another way). */
  otherQty: Decimal;
  /** Open quantity from transfers that the figures leave out (while transfers are left out). */
  uncountedQty: Decimal;
  costUsd: Decimal | null;
  /** Cost per coin of the quantity still open (open cost / open quantity), buy fees included; null when the cost is unknown. */
  avgPriceUsd: Decimal | null;
  valueUsd: Decimal | null;
  unrealisedUsd: Decimal | null;
  /** Unrealised as a ratio of cost ("0.25"); null when cost is zero or unknown. */
  unrealisedRatio: Decimal | null;
  reason: UnknownReason | null;
  /** Present for a coin in the person's own venue account (`book.venue`); absent: our ledger. */
  venueAccount?: string;
}

export interface PnlView {
  assets: AssetPnl[];
  /** Sum over every counted asset; null when any of their unrealised results is unknown, or none counts. */
  unrealisedUsd: Decimal | null;
  realisedUsd: Decimal | null;
}

/** Quantity of `asset` held beyond what the open lots cover, never negative. */
function otherOf(held: Scaled | null, open: Scaled): Decimal {
  const left = held === null ? 0n : held - open;
  return decOrNull(left > 0n ? left : 0n) ?? '0';
}

/**
 * The Money rows valued at what selling them now would get: a priced coin at its market's best bid, not at the last trade.
 * Right after a buy the last trade is often the buyer's own fill at the ask, so valuing at it hides the spread a sale would
 * pay. A row whose market has no bid keeps the Money screen's value; dollar coins and unpriced coins are unchanged.
 */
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

/** What `qty` of a coin is worth now at the Money screen's valuation (never more than all of it); null with no price. */
function valueOf(row: MoneyRow | undefined, qty: Scaled): Scaled | null {
  const total = dec(row?.amount);
  const worth = dec(row?.usdValue);
  if (total === null || total <= 0n || worth === null) return null;
  const share = ratio(qty, total);
  return share === null ? null : times(worth, share > 10n ** 18n ? 10n ** 18n : share);
}

/**
 * What one coin is worth now on the person's venue, in dollars: what selling it there now would get, the venue's own best
 * bid on the coin's dollar market (`useVenuePrices`), as our own coins count at their best bid; a coin with no such market
 * or no bid is absent.
 */
export type VenuePrices = ReadonlyMap<string, Decimal>;

/** A venue's best bid as the price a sale would get now, or null when no one bids. */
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
      // Held only in lots from transfers, which are left out: listed, named, and kept out of every figure.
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
    // The server checks every open lot against what is held, counted or not.
    if (cost === null)
      reason =
        book.residuals.includes('tax.lot_book_unreconciled') && dec(line.held)! < open + uncounted ? 'not_reconciled' : 'cost_unknown';
    // A venue account's coins are valued at the venue's own price now, never at ours; with none read, not known.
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
      unrealisedRatio: unrealised !== null && value !== null && cost !== null && cost > 0n ? decOrNull(ratio(unrealised, value)) : null,
      reason: unrealised === null ? (reason ?? 'cost_unknown') : null,
      ...(line.venueAccount === undefined ? {} : { venueAccount: line.venueAccount }),
    });
  }
  const known = assets.filter((a) => a.reason !== 'not_counted').map((a) => dec(a.unrealisedUsd));
  const unrealisedUsd = known.length > 0 && known.every((v) => v !== null) ? decOrNull(sumOf(known as Scaled[])) : null;
  return { assets, unrealisedUsd, realisedUsd: book.realizedUsd };
}

/** The assets that have lots, in the book's order (by first arrival). */
export function lotAssets(book: LotBookAnswer): string[] {
  return [...new Set(book.lots.map((lot) => lot.assetId))];
}

/** `?asset=` picks the lots shown; absent or unknown falls back to the first asset that has lots. */
export function lotAssetFromQuery(search: string, assets: readonly string[]): string | null {
  const raw = new URLSearchParams(search).get('asset')?.toUpperCase() ?? null;
  return raw !== null && assets.includes(raw) ? raw : (assets[0] ?? null);
}

/** Where a lot sits: `main`, a named space's id, or a venue account's key (`venue:…`). */
export const lotAccountOf = (lot: LotBookLot): string => lot.venueAccount ?? lot.spaceId ?? 'main';

export function lotsOf(book: LotBookAnswer, asset: string, account: LotAccount = 'all'): LotBookLot[] {
  return book.lots.filter((lot) => lot.assetId === asset && (account === 'all' || lotAccountOf(lot) === account));
}

/**
 * Where a lot sits: the main account, one of the customer's named spaces (by id), or one of their own venue accounts
 * (by key). `all`: every account.
 */
export type LotAccount = 'all' | 'main' | string;

/** One of the person's own venue accounts the book lists, by key; null when the book does not list it. */
export function venueAccountOf(book: LotBookAnswer, key: string): { owner: string; subAccount: string | null; asOf: string } | null {
  if (book.venue?.status !== 'read') return null;
  const found = book.venue.accounts.find((a) => a.account === key);
  return found === undefined ? null : { owner: found.owner, subAccount: found.subAccount, asOf: found.asOf };
}

/** A named space the book follows, by id; null when the book does not list it. */
export function spaceOf(book: LotBookAnswer, spaceId: string): { name: string; archived: boolean } | null {
  if (book.spaces?.status !== 'read') return null;
  const space = book.spaces.list.find((s) => s.spaceId === spaceId);
  return space === undefined ? null : { name: space.name, archived: space.archived };
}

/** The accounts that hold lots of this coin: main first, then each space in the order the book lists them. */
export function lotAccounts(book: LotBookAnswer, asset: string): string[] {
  const held = new Set(lotsOf(book, asset).map(lotAccountOf));
  const spaces = book.spaces?.status === 'read' ? book.spaces.list.map((s) => s.spaceId) : [];
  const venues = book.venue?.status === 'read' ? book.venue.accounts.map((a) => a.account) : [];
  return ['main', ...spaces, ...venues].filter((id) => held.has(id));
}

/** `?account=` picks whose lots are shown; absent or unknown is every account. */
export function lotAccountFromQuery(search: string, accounts: readonly string[]): LotAccount {
  const raw = new URLSearchParams(search).get('account');
  return raw !== null && accounts.includes(raw) ? raw : 'all';
}

/** The parts of one sale that reached a lot with no cost (or no lot at all), from the missing list; empty when every part has a cost. */
export function unknownShareOf(missing: MissingBasis, sale: { txId: string; assetId: string }): MissingBasisItem[] {
  return missing.items.filter((item) => item.kind === 'disposal' && item.saleTxId === sale.txId && item.assetId === sale.assetId);
}

/** The open lots with no cost, each once, in the order the missing list names them. */
export function lotsMissingCost(missing: MissingBasis): MissingBasisItem[] {
  const seen = new Set<string>();
  return missing.items.filter((item) => {
    if (item.kind !== 'open' || item.lotId === null || seen.has(item.lotId)) return false;
    seen.add(item.lotId);
    return true;
  });
}

/**
 * The lots a sale could draw on: the same coin, arrived by the time of the sale, and still open then. A lot was open at
 * the sale if some of it is open now or this sale or a later one drew on it; one used up by earlier sales is not offered.
 */
export function pickableLots(book: LotBookAnswer, sale: LotBookSale): LotBookLot[] {
  const usedFromHere = new Set(
    book.sales.filter((s) => s.assetId === sale.assetId && s.disposedAt >= sale.disposedAt).flatMap((s) => s.matches.map((m) => m.lotId)),
  );
  // A sale is a trade on the main account: a lot in a space, or one carried back to main after the sale, is not one it can use.
  // A venue sale draws only on its own venue account's lots, and a ledger sale never on a venue lot.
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

/** The coin's own saved method, or null when it follows the account. */
export function coinMethod(book: LotBookAnswer, asset: string): LotMethod | null {
  return book.choices.status === 'saved' ? (book.choices.assetMethods.find((m) => m.assetId === asset)?.method ?? null) : null;
}

/**
 * The five ways to read the result (J-portfolio-05 #1). `all`: realised plus unrealised. `realised`: what sales locked in.
 * `unrealised`: what the open lots would make at today's value. `last`: how the newest trade did: a sale's result, or a buy's
 * open lot at today's value. `day`: how what is open now moved over the last 24 hours (a lot bought inside the window counts
 * from its cost). Every view counts only what the book counts (transfers may be left out).
 */
export const PNL_VIEWS = ['all', 'realised', 'unrealised', 'last', 'day'] as const;
export type PnlViewName = (typeof PNL_VIEWS)[number];

/** `?view=` on /money/pnl; absent or unknown is all time. */
export function viewFromQuery(search: string): PnlViewName {
  const raw = new URLSearchParams(search).get('view');
  return (PNL_VIEWS as readonly string[]).includes(raw ?? '') ? (raw as PnlViewName) : 'all';
}

/** One view's figure: a value, unknown (null, with why), or nothing to show (`none`, with why). */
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

/** How the value of `qty` of an asset moved over the last 24 hours, from the Money screen's 24-hour change. */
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
): PnlFigures {
  const view = pnlView(book, rows, venuePrices);
  const byAsset = new Map((rows ?? []).map((row) => [row.asset, row]));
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
  // All time: nothing sold counts as no realised part, nothing open as no unrealised part; an unknown part makes it unknown.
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

  // Open main-account lots the figures count.
  const open = book.lots.filter((lot) => lot.counted && lot.spaceId === undefined && dec(lot.remaining)! > 0n);

  // The newest trade: a sale, or a buy whose lot is still open.
  const lastSale = book.sales
    .filter((s) => s.kind === 'sale' && s.counted !== 'none')
    .sort((a, b) => b.disposedAt.localeCompare(a.disposedAt))[0];
  // A buy is the last trade only while some of it is still open in the main account ("still open" on screen).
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
    const worth = lastBuy.venueAccount !== undefined ? null : remaining > 0n ? valueOf(byAsset.get(lastBuy.assetId), remaining) : 0n;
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

  // 24 hours: a lot open since before the window moved with the price; one bought inside it counts from its cost. A book
  // the server says is incomplete, or a coin whose lots do not match what is held, has no lots to trust for it.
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
      // A venue lot is not valued at our prices (see pnlView).
      const row = lot.venueAccount === undefined ? byAsset.get(lot.assetId) : undefined;
      const before = Date.parse(lot.acquiredAt) <= now - DAY_MS;
      if (before) {
        const move = dayMoveOf(row, remaining);
        if (move === null) {
          day = { kind: 'unknown', reason: 'no_price' };
          break;
        }
        total += move;
      } else {
        const cost = dec(lot.remainingCostUsd);
        const worth = valueOf(row, remaining);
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

/** The sum of the trading fees the counted sales paid, in dollars; null when any is not known. Zero with no sale. */
export function saleFeesUsd(book: LotBookAnswer): Decimal | null {
  let total: Scaled = 0n;
  for (const sale of book.sales) {
    if (sale.kind !== 'sale' || sale.counted === 'none') continue;
    if (sale.fee?.status !== 'known' || sale.fee.usd === null) return null;
    total += dec(sale.fee.usd)!;
  }
  return decOrNull(total);
}
