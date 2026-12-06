import type { Sql } from 'postgres';
import { requireScope, type Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { DeskError } from '../desk/errors.js';
import { OPTIONS_SETTLEMENT_LAW_UNSET } from './options-policy.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import type { OptionQuoteSource, OutsideQuoteRead } from './options-outside-quotes.js';

export const OPTIONS_CATALOGUE_LIMIT_MAX = 500;
export const TRADE_OPTIONS_CATALOGUE_LIMIT_UNSET = 'trade.options_catalogue_limit_unset' as const;
export const TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID = 'trade.options_catalogue_cursor_invalid' as const;

/** Quote fields stay null until a feed exists; only a paper contract on a test stack has figures, marked `test`. */
export const OPTIONS_NO_QUOTE_FEED = 'no_quote_feed' as const;
/** A quote feed is set, but the outside market lists no contract on these terms. */
const OPTIONS_NO_OUTSIDE_CONTRACT = 'no_outside_contract' as const;
/** A quote feed is set, but this contract's quote could not be read just now. */
const OPTIONS_QUOTE_UNREAD = 'quote_unread' as const;
export type OptionsRowQuoteReason = typeof OPTIONS_NO_QUOTE_FEED | typeof OPTIONS_NO_OUTSIDE_CONTRACT | typeof OPTIONS_QUOTE_UNREAD;

export interface OptionsCatalogueQuery {
  readonly underlying?: string | null;
  readonly expiry?: string | null;
  readonly limit?: number | null;
  readonly cursor?: string | null;
}

export interface OptionsCatalogueRow {
  readonly marketId: string;
  readonly symbol: string;
  readonly underlying: string;
  readonly expiry: string;
  readonly strike: string;
  readonly type: 'call' | 'put';
  readonly style: string;
  /** Opaque settlement_fixing stamp stored at list time. Not a settlement price. */
  readonly settlement: string;
  readonly bid: string | null;
  readonly ask: string | null;
  /** Implied volatility a year, as a ratio: "0.58" is 58%. */
  readonly iv: string | null;
  readonly openInterest: string | null;
  readonly volume: string | null;
  /** The chance a buyer, or a seller, ends in profit at expiry, as a ratio. */
  readonly chanceOfProfit: { readonly buy: string; readonly sell: string } | null;
  /**
   * The contract's delta, signed (a put's is below zero), from the same figures as the chance of profit. Greeks of a
   * listed contract come only through the Greeks adapter; with no feed to feed it, only a TEST figure stands here.
   */
  readonly delta: string | null;
  /** True only when the figures above are illustrative TEST values. */
  readonly test: boolean;
  /** Where the figures above came from when an outside market quoted them: its name, its instrument and when. */
  readonly quoteSource: { readonly name: string; readonly instrument: string; readonly url: string; readonly at: string } | null;
  /** Why the figures are missing; null when an outside market quoted them. */
  readonly quoteReason: OptionsRowQuoteReason | null;
}

export interface OptionsCataloguePage {
  readonly rows: OptionsCatalogueRow[];
  readonly nextCursor: string | null;
  readonly reason: typeof OPTIONS_SETTLEMENT_LAW_UNSET | null;
  /** `no_quote_feed` while no outside quote source is set; null once one is. */
  readonly quoteReason: typeof OPTIONS_NO_QUOTE_FEED | null;
}

interface MarketRow {
  id: string;
  symbol: string;
  base_asset: string;
  option_expiry_at: Date;
  option_strike: string;
  option_type: 'call' | 'put';
  option_style: string;
  settlement_fixing: string;
  paper: boolean;
}

interface RowFilter {
  readonly underlying: string;
  readonly expiryAt: Date | null;
  readonly cursor: { expiry: string; symbol: string } | null;
  /** Set: only these paper contracts. */
  readonly paperSymbols: string[] | null;
}

export function publishedOptionsCatalogueLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > OPTIONS_CATALOGUE_LIMIT_MAX) {
    throw new DeskError('options catalogue limit is unset — refuse to invent 50', TRADE_OPTIONS_CATALOGUE_LIMIT_UNSET);
  }
  return value;
}

function encodeCursor(expiry: string, symbol: string): string {
  return Buffer.from(`${expiry}\n${symbol}`, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): { expiry: string; symbol: string } {
  let raw: string;
  try {
    raw = Buffer.from(cursor, 'base64url').toString('utf8');
  } catch {
    throw new DeskError('options catalogue cursor is invalid', TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID);
  }
  const split = raw.indexOf('\n');
  if (split <= 0 || split === raw.length - 1) {
    throw new DeskError('options catalogue cursor is invalid', TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID);
  }
  const expiry = raw.slice(0, split);
  const symbol = raw.slice(split + 1);
  if (!Number.isFinite(Date.parse(expiry)) || symbol.trim() === '' || symbol.includes('\n')) {
    throw new DeskError('options catalogue cursor is invalid', TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID);
  }
  return { expiry, symbol };
}

function present(row: MarketRow, testQuotes: OptionTestQuotes, outside: OutsideQuoteRead | null): OptionsCatalogueRow {
  if (outside?.kind === 'quoted') {
    const q = outside.quote;
    return {
      marketId: row.id,
      symbol: row.symbol,
      underlying: row.base_asset,
      expiry: row.option_expiry_at.toISOString(),
      strike: formatAmount(parseAmount(row.option_strike)),
      type: row.option_type,
      style: row.option_style,
      settlement: row.settlement_fixing,
      bid: q.bid,
      ask: q.ask,
      iv: q.iv,
      openInterest: q.openInterest,
      volume: q.volume,
      // The outside market publishes no chance of profit, and none is worked out here.
      chanceOfProfit: null,
      delta: q.delta,
      test: false,
      quoteSource: q.source,
      quoteReason: null,
    };
  }
  const quote = row.paper ? testQuotes.get(row.symbol) : undefined;
  return {
    marketId: row.id,
    symbol: row.symbol,
    underlying: row.base_asset,
    expiry: row.option_expiry_at.toISOString(),
    strike: formatAmount(parseAmount(row.option_strike)),
    type: row.option_type,
    style: row.option_style,
    settlement: row.settlement_fixing,
    bid: quote?.bid ?? null,
    ask: quote?.ask ?? null,
    iv: quote?.iv ?? null,
    openInterest: quote?.openInterest ?? null,
    volume: quote?.volume ?? null,
    chanceOfProfit: quote?.chanceOfProfit ?? null,
    delta: quote?.delta ?? null,
    test: quote !== undefined,
    quoteSource: null,
    quoteReason:
      outside === null ? OPTIONS_NO_QUOTE_FEED : outside.kind === 'no_contract' ? OPTIONS_NO_OUTSIDE_CONTRACT : OPTIONS_QUOTE_UNREAD,
  };
}

/**
 * Listed options from trade.markets. While TRADE_OPTIONS_SETTLEMENT_ASSET_LAW is
 * blank the page names that key and holds only the paper contracts with TEST figures: none, outside a test stack.
 */
export async function listOptionsCatalogue(
  sql: Sql,
  principal: Principal,
  query: OptionsCatalogueQuery,
  settlementAssetLaw: string,
  testQuotes: OptionTestQuotes = new Map(),
  outside: OptionQuoteSource | null = null,
): Promise<OptionsCataloguePage> {
  requireScope(principal, 'trade:read');
  const limit = publishedOptionsCatalogueLimit(query.limit);
  const reason = settlementAssetLaw.trim().length === 0 ? OPTIONS_SETTLEMENT_LAW_UNSET : null;
  const quoteReason = outside === null ? OPTIONS_NO_QUOTE_FEED : null;
  if (reason !== null && testQuotes.size === 0) return { rows: [], nextCursor: null, reason, quoteReason };
  const underlying = query.underlying?.trim() ?? '';
  const expiry = query.expiry?.trim() ?? '';
  const expiryAt = expiry === '' ? null : new Date(expiry);
  if (expiry !== '' && (expiryAt === null || Number.isNaN(expiryAt.getTime()))) {
    throw new DeskError('options catalogue expiry is not a time', 'trade.options_catalogue_expiry_invalid');
  }
  const cursor = query.cursor == null || query.cursor.trim() === '' ? null : decodeCursor(query.cursor);
  const rows = await selectRows(
    sql,
    { underlying, expiryAt, cursor, paperSymbols: reason === null ? null : [...testQuotes.keys()] },
    limit + 1,
  );
  const listed = rows.slice(0, limit);
  // An outside market's quote, when a source is set, takes the place of a TEST figure: the real one is shown, never both.
  const reads = outside
    ? await Promise.all(
        listed.map((row) =>
          outside.quote({
            underlying: row.base_asset,
            expiry: row.option_expiry_at,
            strike: formatAmount(parseAmount(row.option_strike)),
            type: row.option_type,
          }),
        ),
      )
    : listed.map(() => null);
  const page = listed.map((row, i) => present(row, testQuotes, reads[i] ?? null));
  const last = page[page.length - 1];
  const nextCursor = rows.length > limit && last ? encodeCursor(last.expiry, last.symbol) : null;
  return { rows: page, nextCursor, reason, quoteReason };
}

async function selectRows(sql: Sql, where: RowFilter, limit: number): Promise<MarketRow[]> {
  const { underlying, expiryAt, cursor, paperSymbols } = where;
  const after = cursor ? new Date(cursor.expiry) : null;
  return sql<MarketRow[]>`
    SELECT id, symbol, base_asset, option_expiry_at, option_strike::text AS option_strike,
           option_type, option_style, settlement_fixing, paper
    FROM trade.markets
    WHERE kind = 'options'
      ${underlying ? sql`AND base_asset = ${underlying}` : sql``}
      ${expiryAt ? sql`AND option_expiry_at = ${expiryAt}` : sql``}
      ${cursor && after ? sql`AND (option_expiry_at > ${after} OR (option_expiry_at = ${after} AND symbol > ${cursor.symbol}))` : sql``}
      ${paperSymbols ? sql`AND paper AND symbol = ANY(${paperSymbols})` : sql``}
    ORDER BY option_expiry_at ASC, symbol ASC
    LIMIT ${limit}
  `;
}
