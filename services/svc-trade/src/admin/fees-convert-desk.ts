import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { ConvertPairs } from '../convert/pairs.js';
import { describeOtcConvertBounds, type OtcConvertBounds, type OtcConvertFlow } from '../otc/otc-convert-bounds.js';
import { requireConvertQuoteTtlMs, requireConvertSpreadBps } from '../convert/quote.js';
import { REGULAR_FEE_TIER } from '../spot/fee-schedule.js';
import { presentVenueSellQuote, SqlVenueSellQuoteStore } from '../venue/venue-sell-quotes.js';
import { requireOperator, TradeOpsError } from './common.js';

const FEES_DESK_LIST_MAX = 100;

export interface SnapshotRunRow {
  readonly instant: string;
  readonly scheduleVersion: string;
  readonly accounts: number;
  readonly aboveRegular: number;
  readonly countedVolume: string;
  readonly completedAt: string;
}

export interface ConvertSettingsView {
  readonly paused: boolean;
  readonly assets: ConvertPairs['assets'];
  readonly restricted: readonly string[];
  readonly spreadBps: string | null;
  readonly spreadRefusal: string | null;
  readonly quoteTtlMs: string | null;
  readonly quoteTtlRefusal: string | null;
  readonly deskBounds: Readonly<Record<OtcConvertFlow, { readonly minQty: string; readonly maxQty: string } | null>>;
}

export interface ConvertQuoteRow {
  readonly quoteId: string;
  readonly userId: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly inAsset: string;
  readonly inAmount: string;
  readonly outAsset: string;
  readonly outAmount: string;
  readonly avgPrice: string;
  readonly bookNotional: string;
  readonly userNotional: string;
  readonly spreadAmount: string;
  readonly spreadAsset: string;
  readonly spreadBps: number;
  readonly lifecycle: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface ConvertOwnerValues {
  readonly pairs: () => Promise<ConvertPairs>;
  readonly spreadBps: number | null;
  readonly quoteTtlMs: number | null;
  readonly deskBounds: OtcConvertBounds;
}

export interface FeesConvertDeskDeps {
  readonly sql: Sql;
  readonly convert?: ConvertOwnerValues;
}

function limitOf(limit: number): number {
  if (!Number.isInteger(limit) || limit < 1 || limit > FEES_DESK_LIST_MAX) {
    throw new TradeOpsError('fees_desk_limit_unset', `limit is required (1-${FEES_DESK_LIST_MAX}); this read does not invent a page size`);
  }
  return limit;
}

const iso = (value: Date | string): string => (value instanceof Date ? value : new Date(value)).toISOString();
const decimal = (value: string): string => formatAmount(parseAmount(value));
function ownerValue(raw: number | null, check: (value: number) => number): { value: string | null; refusal: string | null } {
  if (raw === null) return { value: null, refusal: null };
  try {
    return { value: String(check(raw)), refusal: null };
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    return { value: null, refusal: typeof code === 'string' ? code : 'trade.convert_settings_invalid' };
  }
}

export class FeesConvertDesk {
  constructor(private readonly deps: FeesConvertDeskDeps) {}

  async snapshotRuns(principal: Principal, limit: number): Promise<SnapshotRunRow[]> {
    requireOperator(principal);
    const rows = await this.deps.sql<
      Array<{ instant: Date; schedule_version: string; accounts: number; above: number; volume: string; completed_at: Date }>
    >`
      SELECT r.instant, r.schedule_version, r.accounts, r.completed_at, f.above, f.volume
        FROM (
          SELECT instant, schedule_version, accounts, completed_at
            FROM trade.fee_tier_snapshot_runs
           ORDER BY instant DESC
           LIMIT ${limitOf(limit)}
        ) r
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE s.tier_id <> ${REGULAR_FEE_TIER})::int AS above,
                 coalesce(sum(s.volume_30d), 0)::text AS volume
            FROM trade.fee_tier_snapshots s
           WHERE s.instant = r.instant
        ) f
       ORDER BY r.instant DESC`;
    return rows.map((row) => ({
      instant: iso(row.instant),
      scheduleVersion: row.schedule_version,
      accounts: row.accounts,
      aboveRegular: row.above,
      countedVolume: decimal(row.volume),
      completedAt: iso(row.completed_at),
    }));
  }

  async convertSettings(principal: Principal): Promise<ConvertSettingsView> {
    requireOperator(principal);
    const convert = this.deps.convert;
    if (!convert) throw new TradeOpsError('trade.convert_settings_unwired', 'this service was started without the convert settings read');
    const pairs = await convert.pairs();
    const spread = ownerValue(convert.spreadBps, requireConvertSpreadBps);
    const ttl = ownerValue(convert.quoteTtlMs, requireConvertQuoteTtlMs);
    return {
      paused: pairs.paused,
      assets: pairs.assets,
      restricted: pairs.restricted,
      spreadBps: spread.value,
      spreadRefusal: spread.refusal,
      quoteTtlMs: ttl.value,
      quoteTtlRefusal: ttl.refusal,
      deskBounds: describeOtcConvertBounds(convert.deskBounds),
    };
  }

  async venueSellQuotes(principal: Principal, limit: number): Promise<Array<ReturnType<typeof presentVenueSellQuote>>> {
    requireOperator(principal);
    return (await new SqlVenueSellQuoteStore(this.deps.sql).latest(limitOf(limit))).map(presentVenueSellQuote);
  }

  async convertQuotes(principal: Principal, input: { side: 'buy' | 'sell'; limit: number }): Promise<ConvertQuoteRow[]> {
    requireOperator(principal);
    if (input.side !== 'buy' && input.side !== 'sell') throw new TradeOpsError('fees_desk_side_unset', 'side must be buy or sell');
    const rows = await this.deps.sql<
      Array<{
        quote_id: string;
        user_id: string;
        symbol: string;
        side: 'buy' | 'sell';
        quote_asset: string;
        in_asset: string;
        in_amount: string;
        out_asset: string;
        out_amount: string;
        avg_price: string;
        book_notional: string;
        user_notional: string;
        convert_spread_bps: number;
        lifecycle: string;
        created_at: Date;
        expires_at: Date;
      }>
    >`
      SELECT quote_id, user_id, symbol, side, quote_asset, in_asset, in_amount::text, out_asset, out_amount::text,
             avg_price::text, book_notional::text, user_notional::text, convert_spread_bps, lifecycle::text,
             created_at, expires_at
        FROM trade.convert_quotes
       WHERE side = ${input.side}
       ORDER BY created_at DESC, quote_id
       LIMIT ${limitOf(input.limit)}`;
    return rows.map((row) => {
      const book = parseAmount(row.book_notional);
      const customer = parseAmount(row.user_notional);
      return {
        quoteId: row.quote_id,
        userId: row.user_id,
        symbol: row.symbol,
        side: row.side,
        inAsset: row.in_asset,
        inAmount: decimal(row.in_amount),
        outAsset: row.out_asset,
        outAmount: decimal(row.out_amount),
        avgPrice: decimal(row.avg_price),
        bookNotional: formatAmount(book),
        userNotional: formatAmount(customer),
        spreadAmount: formatAmount(book > customer ? book - customer : customer - book),
        spreadAsset: row.quote_asset,
        spreadBps: Number(row.convert_spread_bps),
        lifecycle: row.lifecycle,
        createdAt: iso(row.created_at),
        expiresAt: iso(row.expires_at),
      };
    });
  }
}
