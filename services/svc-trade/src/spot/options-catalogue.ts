import type { Sql } from 'postgres';
import { requireScope, type Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { DeskError } from '../desk/errors.js';
import { OPTIONS_SETTLEMENT_LAW_UNSET } from './options-policy.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import type { OptionQuoteSource, OutsideOptionQuote, OutsideQuoteRead } from './options-outside-quotes.js';

const OPTIONS_CATALOGUE_LIMIT_MAX = 500;
const TRADE_OPTIONS_CATALOGUE_LIMIT_UNSET = 'trade.options_catalogue_limit_unset' as const;
const TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID = 'trade.options_catalogue_cursor_invalid' as const;

const OPTIONS_NO_QUOTE_FEED = 'no_quote_feed' as const;
const OPTIONS_NO_OUTSIDE_CONTRACT = 'no_outside_contract' as const;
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
  readonly settlement: string;
  readonly bid: string | null;
  readonly ask: string | null;
  readonly iv: string | null;
  readonly openInterest: string | null;
  readonly volume: string | null;
  readonly chanceOfProfit: { readonly buy: string; readonly sell: string } | null;
  readonly delta: string | null;
  readonly test: boolean;
  readonly quoteSource: OutsideOptionQuote['source'] | null;
  readonly quoteReason: OptionsRowQuoteReason | null;
}

export interface OptionsCataloguePage {
  readonly rows: OptionsCatalogueRow[];
  readonly nextCursor: string | null;
  readonly reason: typeof OPTIONS_SETTLEMENT_LAW_UNSET | null;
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
  readonly paperSymbols: string[] | null;
}

function publishedOptionsCatalogueLimit(value: number | undefined | null): number {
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
  } catch (cause) {
    throw new DeskError('options catalogue cursor is invalid', TRADE_OPTIONS_CATALOGUE_CURSOR_INVALID, { cause });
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
