import { coinName, isFuturesBalance } from '@intafaced/contracts/coin-name';
import { SCALE, add, div, formatAmount, mul, parseAmount, sub, sum, type Amount } from '@intafaced/money-math';
import type { ValuationPrices } from '@intafaced/contracts/valuation-prices';
import type { VerificationGap } from '../../../shared/verification-gap';
import type { Decimal } from '../../../data/types';

export interface MoneyRow {
  asset: string;
  class: 'cash' | 'crypto';
  amount: Decimal;
  usdValue: Decimal | null;
  usdChange24h: Decimal | null;
  changeRatio: Decimal | null;
  share: Decimal | null;
  priceSymbol: string | null;
  priceUsd: Decimal | null;
}

export interface MoneyView {
  totalUsd: Decimal | null;
  change24hUsd: Decimal | null;
  change24hPct: Decimal | null;
  cashUsd: Decimal | null;
  cryptoUsd: Decimal | null;
  rows: MoneyRow[];
  unpriced: string[];
  unpricedReasons: Record<string, 'no_market' | 'no_price_yet'>;
  windowStart: number | null;
  source: 'server' | 'derived';
  asOf: number;
  btc: { total: Decimal | null; priceUsd: Decimal | null; reason: string | null } | null;
}

export const STANDING_STALE_AFTER_MS = 30_000;

export const PAR_ASSETS: ReadonlySet<string> = new Set(['USDT', 'USDC', 'USD']);

export const collateralPar = (asset: string): string | null => (isFuturesBalance(asset) ? coinName(asset) : null);

const DAY_MS = 86_400_000;
const ONE: Amount = SCALE;

export type PartId = 'wallet' | 'venue' | 'partner' | 'moving';

export interface VenueQuote {
  symbol: string;
  last: string | null;
  open: string | null;
  windowStart: number | null;
}

export interface VenueMarketQuotes {
  venueName: string;
  test: boolean;
  asOf: string;
  byAsset: ReadonlyMap<string, VenueQuote>;
}

function positiveDecimal(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = parseAmount(raw);
    return parsed > 0n ? formatAmount(parsed) : null;
  } catch {
    return null;
  }
}

export function quoteFromCandles(
  symbol: string,
  candles: ReadonlyArray<{ openAt: string; openPrice: string; closePrice: string }>,
  asOfIso: string,
): VenueQuote {
  if (candles.length === 0) return { symbol, last: null, open: null, windowStart: null };
  const ordered = [...candles].sort((a, b) => Date.parse(a.openAt) - Date.parse(b.openAt));
  const newest = ordered[ordered.length - 1]!;
  const last = positiveDecimal(newest.closePrice);
  if (last === null) return { symbol, last: null, open: null, windowStart: null };
  const nowMs = Date.parse(asOfIso);
  if (!Number.isFinite(nowMs)) return { symbol, last, open: null, windowStart: null };
  const sinceMs = nowMs - DAY_MS;
  const inWindow = ordered.filter((c) => Date.parse(c.openAt) >= sinceMs);
  if (inWindow.length === 0) return { symbol, last, open: null, windowStart: null };
  const prior = ordered.filter((c) => Date.parse(c.openAt) < sinceMs);
  if (prior.length > 0) {
    const open = positiveDecimal(prior[prior.length - 1]!.closePrice);
    return { symbol, last, open, windowStart: null };
  }
  const first = inWindow[0]!;
  const open = positiveDecimal(first.openPrice);
  const openAtMs = Date.parse(first.openAt);
  return { symbol, last, open, windowStart: Number.isFinite(openAtMs) ? openAtMs : null };
}

export interface SourceRow {
  asset: string;
  amount: string;
  key?: string;
}

export type PartRead =
  | { state: 'reading' }
  | { state: 'unread'; verify?: true; gap?: VerificationGap }
  | { state: 'read'; asOf: string; rows: SourceRow[]; missing?: string[]; elsewhere?: string[]; anyMissing?: boolean };

export interface PartInput {
  id: PartId;
  label: string;
  read: PartRead;
  test?: boolean;
}

export interface ValuedRow extends SourceRow {
  priceUsd: string | null;
  valueUsd: string | null;
  share: string | null;
}

export interface ValuedPart {
  id: PartId;
  label: string;
  test: boolean;
  state: PartRead['state'];
  /** Unread because it opens only once the person is verified: there is nothing to count yet, so no figure waits for it. */
  unopened?: true;
  /** The level it opens with, when the gate named one. */
  needs?: VerificationGap['needs'];
  asOf: string | null;
  rows: ValuedRow[];
  missing: string[];
  /** Not known on a network other than the venue's. Named beside the figures; it doesn't make them unknown. */
  elsewhere: string[];
  /** Any coin may be missing from this part, not only the ones `missing` names. */
  anyMissing: boolean;
  valueUsd: string | null;
}

export interface Standing {
  parts: ValuedPart[];
  unread: PartId[];
  reading: boolean;
  unpriced: string[];
  totalUsd: string | null;
  btc: { total: string } | { total: null; reason: 'no_btc_price' | 'nothing_priced' } | null;
  prices: { source: string; asOf: string; test: boolean } | null;
  valuation: MoneyView | null;
}

const CENT: Amount = 10n ** 16n;
const HUNDRED: Amount = 100n * 10n ** 18n;
const SATOSHI: Amount = 10n ** 10n;

function roundTo(value: Amount, step: Amount): Amount {
  return ((value + step / 2n) / step) * step;
}

function fixed(value: Amount, places: number): string {
  const [whole, fraction = ''] = formatAmount(value).split('.');
  return places === 0 ? whole! : `${whole}.${fraction.padEnd(places, '0').slice(0, places)}`;
}

const isZero = (decimal: string) => !/[1-9]/.test(decimal);

function signedRatio(change: Amount, prior: Amount): string | null {
  if (prior <= 0n) return null;
  return formatAmount((change * SCALE) / prior);
}

interface ResolvedPrice {
  price: Amount;
  cash: boolean;
  priceSymbol: string | null;
  open: Amount | null;
  windowStart: number | null;
}

function resolvePrice(
  asset: string,
  priceOf: ReadonlyMap<string, Amount>,
  venueQuotes: VenueMarketQuotes | null,
): { priced: ResolvedPrice } | { unpriced: 'no_market' | 'no_price_yet' } {
  const code = collateralPar(asset) ?? asset.toUpperCase();
  const listed = priceOf.get(code);
  if (listed !== undefined) {
    return {
      priced: {
        price: listed,
        cash: PAR_ASSETS.has(code) && listed === ONE,
        priceSymbol: null,
        open: null,
        windowStart: null,
      },
    };
  }
  if (PAR_ASSETS.has(code)) {
    return {
      priced: {
        price: ONE,
        cash: true,
        priceSymbol: null,
        open: null,
        windowStart: null,
      },
    };
  }
  const quote = venueQuotes?.byAsset.get(code);
  if (quote?.last) {
    return {
      priced: {
        price: parseAmount(quote.last),
        cash: false,
        priceSymbol: quote.symbol,
        open: quote.open ? parseAmount(quote.open) : null,
        windowStart: quote.windowStart,
      },
    };
  }
  return { unpriced: quote ? 'no_price_yet' : 'no_market' };
}

function byMoneyRowValue(a: MoneyRow, b: MoneyRow): number {
  const x = a.usdValue !== null ? parseAmount(a.usdValue) : null;
  const y = b.usdValue !== null ? parseAmount(b.usdValue) : null;
  if (x === null && y === null) return a.asset.localeCompare(b.asset);
  if (x === null) return 1;
  if (y === null) return -1;
  return x === y ? a.asset.localeCompare(b.asset) : x > y ? -1 : 1;
}

export function wholeTotal(standing: Pick<Standing, 'parts' | 'reading' | 'totalUsd'>): string | null {
  return standing.reading || standing.parts.some((part) => part.state !== 'read' || part.missing.length > 0) ? null : standing.totalUsd;
}

export function standing(
  parts: PartInput[],
  prices: ValuationPrices | 'reading' | null,
  unit: 'USD' | 'BTC',
  venueQuotes: VenueMarketQuotes | 'reading' | null = null,
): Standing {
  const published = prices && prices !== 'reading' && prices.published ? prices : null;
  const parOnly = prices !== null && prices !== 'reading' && !prices.published;
  const priceOf = new Map((published?.prices ?? []).map((row) => [row.asset.toUpperCase(), parseAmount(row.usd)]));
  const awaitingQuotes = prices === 'reading' || venueQuotes === 'reading';
  const activeQuotes = published && !awaitingQuotes ? venueQuotes : null;
  const unpriced: string[] = [];
  const priced: Amount[] = [];
  const heldByAsset = new Map<string, { asset: string; amount: Amount }>();
  const valued = parts.map((part): ValuedPart => {
    const unopened = part.read.state === 'unread' && part.read.verify === true;
    const needs = part.read.state === 'unread' ? part.read.gap?.needs : undefined;
    const base = {
      id: part.id,
      label: part.label,
      test: part.test ?? false,
      state: part.read.state,
      ...(unopened ? { unopened } : {}),
      ...(needs ? { needs } : {}),
    };
    if (part.read.state !== 'read') return { ...base, asOf: null, rows: [], missing: [], elsewhere: [], anyMissing: false, valueUsd: null };
    const values: Amount[] = [];
    const missing = part.read.missing ?? [];
    const elsewhere = part.read.elsewhere ?? [];
    const anyMissing = part.read.anyMissing ?? false;
    const rows = part.read.rows
      .filter((row) => !isZero(row.amount))
      .map((row): ValuedRow => {
        const amount = parseAmount(row.amount);
        const par = collateralPar(row.asset);
        const code = par ?? row.asset.toUpperCase();
        const prev = heldByAsset.get(code);
        heldByAsset.set(code, { asset: prev?.asset ?? par ?? row.asset, amount: prev ? add(prev.amount, amount) : amount });
        if (!published && !parOnly) {
          if (!unpriced.includes(coinName(row.asset))) unpriced.push(coinName(row.asset));
          return { ...row, priceUsd: null, valueUsd: null, share: null };
        }
        const resolved = resolvePrice(row.asset, priceOf, activeQuotes);
        if ('unpriced' in resolved) {
          if (!unpriced.includes(coinName(row.asset))) unpriced.push(coinName(row.asset));
          return { ...row, priceUsd: null, valueUsd: null, share: null };
        }
        const value = mul(amount, resolved.priced.price);
        values.push(value);
        return { ...row, priceUsd: formatAmount(resolved.priced.price), valueUsd: formatAmount(value), share: null };
      });
    if (awaitingQuotes && rows.some((row) => row.valueUsd === null)) {
      return { ...base, state: 'reading', asOf: part.read.asOf, rows, missing, elsewhere, anyMissing, valueUsd: null };
    }
    priced.push(...values);
    return {
      ...base,
      asOf: part.read.asOf,
      rows,
      missing,
      elsewhere,
      anyMissing,
      valueUsd: values.length > 0 ? formatAmount(sum(values)) : null,
    };
  });
  const reading = awaitingQuotes || valued.some((part) => part.state === 'reading');
  const empty =
    valued.length > 0 &&
    valued.every((part) => part.state === 'read' && part.rows.length === 0 && part.missing.length + part.elsewhere.length === 0);
  const total = reading ? null : empty ? 0n : priced.length > 0 ? sum(priced) : null;
  if (total !== null && total > 0n)
    for (const part of valued)
      for (const row of part.rows)
        if (row.valueUsd !== null) row.share = fixed(roundTo(div(mul(parseAmount(row.valueUsd), HUNDRED), total, 'floor'), CENT), 2);
  const btcQuote = activeQuotes?.byAsset.get('BTC')?.last;
  const btcPrice = priceOf.get('BTC') ?? (btcQuote ? parseAmount(btcQuote) : undefined);
  const btc =
    unit !== 'BTC'
      ? null
      : total === null
        ? ({ total: null, reason: 'nothing_priced' } as const)
        : btcPrice === undefined
          ? ({ total: null, reason: 'no_btc_price' } as const)
          : { total: fixed(roundTo(div(total, btcPrice), SATOSHI), 8) };

  let valuation: MoneyView | null = null;
  if (published && !reading) {
    const valuationRows: MoneyRow[] = [];
    const unpricedReasons: Record<string, 'no_market' | 'no_price_yet'> = {};
    let cashTotal: Amount = 0n;
    let cryptoTotal: Amount = 0n;
    let changeTotal: Amount | null = empty ? null : 0n;
    let priorTotal: Amount | null = 0n;
    let windowStart: number | null = null;
    for (const { asset, amount } of heldByAsset.values()) {
      const resolved = resolvePrice(asset, priceOf, activeQuotes);
      if ('unpriced' in resolved) {
        unpricedReasons[asset] = resolved.unpriced;
        valuationRows.push({
          asset,
          class: 'crypto',
          amount: formatAmount(amount),
          usdValue: null,
          usdChange24h: null,
          changeRatio: null,
          share: null,
          priceSymbol: null,
          priceUsd: null,
        });
        continue;
      }
      const p = resolved.priced;
      const value = mul(amount, p.price);
      if (p.cash) cashTotal = add(cashTotal, value);
      else cryptoTotal = add(cryptoTotal, value);
      let change: Amount | null = null;
      let ratioText: string | null = null;
      if (p.cash) {
        change = 0n;
        if (priorTotal !== null) priorTotal = add(priorTotal, value);
      } else if (p.open !== null && p.open > 0n) {
        const prior = mul(amount, p.open);
        change = sub(value, prior);
        ratioText = signedRatio(change, prior);
        if (changeTotal !== null) changeTotal = add(changeTotal, change);
        if (priorTotal !== null) priorTotal = add(priorTotal, prior);
        if (p.windowStart !== null && (windowStart === null || p.windowStart > windowStart)) windowStart = p.windowStart;
      } else {
        changeTotal = null;
        priorTotal = null;
      }
      valuationRows.push({
        asset,
        class: p.cash ? 'cash' : 'crypto',
        amount: formatAmount(amount),
        usdValue: formatAmount(value),
        usdChange24h: change === null ? null : formatAmount(change),
        changeRatio: ratioText,
        share: total !== null && total > 0n ? formatAmount(div(value, total, 'floor')) : null,
        priceSymbol: p.priceSymbol,
        priceUsd: formatAmount(p.price),
      });
    }
    valuationRows.sort(byMoneyRowValue);
    const pricesMs = Date.parse(published.asOf);
    const venueMs = activeQuotes ? Date.parse(activeQuotes.asOf) : NaN;
    const asOfMs = Number.isFinite(venueMs) && (!Number.isFinite(pricesMs) || venueMs > pricesMs) ? venueMs : pricesMs;
    valuation = {
      totalUsd: total === null ? null : fixed(roundTo(total, CENT), 2),
      change24hUsd: total === null || changeTotal === null ? null : formatAmount(changeTotal),
      change24hPct:
        total === null || changeTotal === null || priorTotal === null || priorTotal <= 0n ? null : signedRatio(changeTotal, priorTotal),
      cashUsd: total === null ? null : formatAmount(cashTotal),
      cryptoUsd: total === null ? null : formatAmount(cryptoTotal),
      rows: valuationRows,
      unpriced: [...unpriced],
      unpricedReasons,
      windowStart,
      source: 'server',
      asOf: Number.isFinite(asOfMs) ? asOfMs : Date.now(),
      btc: null,
    };
  }

  return {
    parts: valued,
    unread: valued.filter((part) => part.state === 'unread').map((part) => part.id),
    reading,
    unpriced: awaitingQuotes ? [] : unpriced,
    totalUsd: total === null ? null : fixed(roundTo(total, CENT), 2),
    btc,
    prices: published ? { source: published.source, asOf: published.asOf, test: published.test } : null,
    valuation,
  };
}
