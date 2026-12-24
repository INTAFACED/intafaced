import { NO_PAUSES, type PauseSnapshot } from '../copy/platform-pauses.js';
import type { Sql } from 'postgres';
import { TradingControlError, type TradingAdmissionPort } from '../controls/trading-controls.js';
import type { EventBus } from '@intafaced/events';
import type { Timeframe } from '@intafaced/exchange-contract';
import { requireScope, type Principal } from '@intafaced/auth';
import type { Amount } from '@intafaced/ledger-client';
import type { OptionQuoteSource } from './options-outside-quotes.js';
import { listOptionsCatalogue, type OptionsCatalogueQuery } from './options-catalogue.js';
import type { OptionTestQuotes } from './options-test-quotes.js';
import {
  NO_PAPER_OPTION_MARKS,
  PaperOptionsBook,
  type PaperOptionMarkSource,
  type PaperOptionPosition,
  type PaperOptionsAccount,
} from './paper-options.js';
import { PaperOptionOrders, type PlaceOrderInput } from './paper-option-orders.js';
import { UNPUBLISHED_FEE_SCHEDULE, type OwnerFeeSchedule } from './fee-schedule.js';
import { feeScheduleAt } from './fee-schedule-store.js';
import { feeTierAt } from './fee-tier-store.js';
import { toMarket, toOrder, type OrderRow } from './rows.js';
import { loadListedMarketRows, loadMarketBySymbol } from './market-reads.js';
import type { RiskPass } from '../controls/risk-pass.js';
import type { MarketLifecyclePort } from '../market-lifecycle.js';
import type { FillRecord, Market, OrderAmendment, OrderRecord, PublicTapePrint } from './types.js';
import * as reads from './trade-service/reads.js';

export { OrderHistoryLimitUnsetError, OpenOrdersLimitUnsetError, FillsMineLimitUnsetError } from './trade-service/internal.js';

export interface TradeServiceOptions {
  accountAdmission?: TradingAdmissionPort;
  marketLifecycle?: MarketLifecyclePort;
  futuresTestSeed?: boolean;
  optionsSettlementAssetLaw?: string;
  optionsTestQuotes?: OptionTestQuotes;
  optionsQuoteSource?: OptionQuoteSource | null;
  paperOptionsStartBalance?: Amount | null;
  paperOptionMarks?: PaperOptionMarkSource;
  spotEnabled?: boolean;
  futuresEnabled?: boolean;
  bus?: EventBus;
  feeSchedule?: OwnerFeeSchedule;
  now?: () => Date;
}

export const TRADE_MARKETS_LIMIT_UNSET = 'trade.markets_limit_unset' as const;
export const MARKETS_LIMIT_MAX = 500;

export class MarketsLimitUnsetError extends Error {
  constructor(
    message: string,
    readonly code: typeof TRADE_MARKETS_LIMIT_UNSET,
  ) {
    super(message);
    this.name = 'MarketsLimitUnsetError';
  }
}

function publishedMarketsLimit(value: number | undefined | null): number {
  if (value === undefined || value === null || !Number.isInteger(value) || value < 1 || value > MARKETS_LIMIT_MAX) {
    throw new MarketsLimitUnsetError('markets list limit is unset — refuse to invent 50', TRADE_MARKETS_LIMIT_UNSET);
  }
  return value;
}

/** Reads of the markets and orders svc-trade holds, and the admission every venue order asks for. The only orders it places are paper options. */
export class TradeService {
  readonly now: () => Date;
  private readonly accountAdmission: TradingAdmissionPort | undefined;
  private readonly marketLifecycle: MarketLifecyclePort | undefined;
  private readonly futuresTestSeed: boolean;
  private readonly optionsSettlementAssetLaw: string;
  private readonly optionsTestQuotes: OptionTestQuotes | undefined;
  private readonly optionsQuoteSource: OptionQuoteSource | null;
  private readonly paperOptions: PaperOptionsBook;
  readonly paperOrders: PaperOptionOrders;
  private readonly feeSchedule: OwnerFeeSchedule;
  private readPlatformPauses: () => Promise<PauseSnapshot> = async () => NO_PAUSES;

  constructor(
    readonly sql: Sql,
    options: TradeServiceOptions = {},
  ) {
    this.accountAdmission = options.accountAdmission;
    this.marketLifecycle = options.marketLifecycle;
    this.futuresTestSeed = options.futuresTestSeed === true;
    this.optionsSettlementAssetLaw = options.optionsSettlementAssetLaw ?? '';
    this.optionsTestQuotes = options.optionsTestQuotes;
    this.optionsQuoteSource = options.optionsQuoteSource ?? null;
    this.paperOptions = new PaperOptionsBook(sql, {
      startBalance: options.paperOptionsStartBalance ?? null,
      quotes: options.optionsTestQuotes ?? new Map(),
      outside: options.optionsQuoteSource ?? null,
      marks: options.paperOptionMarks ?? NO_PAPER_OPTION_MARKS,
    });
    this.feeSchedule = options.feeSchedule ?? UNPUBLISHED_FEE_SCHEDULE;
    this.now = options.now ?? (() => new Date());
    this.paperOrders = new PaperOptionOrders({
      sql,
      book: this.paperOptions,
      bus: options.bus,
      marketLifecycle: options.marketLifecycle,
      ordersEnabled: options.spotEnabled === true || options.futuresEnabled === true,
      now: this.now,
      feeSchedule: () => feeScheduleAt(sql, this.feeSchedule, this.now()),
      marketById: (id) => this.marketById(id),
      marketBySymbol: (symbol) => this.marketBySymbol(symbol),
      findOrder: (id) => this.findOrder(id),
    });
  }

  async marketLifecycleSnapshot(market: Market) {
    return (await this.marketLifecycle?.snapshot(market)) ?? null;
  }

  async admitAccountOperation(
    principal: Principal,
    pass: RiskPass,
    businessId: string,
    payload: unknown,
    parentBusinessId?: string,
    subAccountId?: string,
  ) {
    if (!this.accountAdmission) throw new TradingControlError('authority.unavailable');
    const parent = parentBusinessId ? await this.accountAdmission.original(principal.userId, parentBusinessId) : null;
    if (parentBusinessId && (!parent?.admission || !parent.grantId)) throw new TradingControlError('auth.credential_denied');
    return this.accountAdmission.admit(
      principal,
      pass,
      businessId,
      payload,
      parentBusinessId && parent?.grantId ? { parentBusinessId, parentGrantId: parent.grantId } : undefined,
      subAccountId,
    );
  }

  bindPlatformPauses(read: () => Promise<PauseSnapshot>): void {
    this.readPlatformPauses = read;
  }

  platformPauses(): Promise<PauseSnapshot> {
    return this.readPlatformPauses();
  }

  async markets(limit: number): Promise<Market[]> {
    const capped = publishedMarketsLimit(limit);
    const rows = await loadListedMarketRows(this.sql, capped, this.futuresTestSeed);
    return rows.map(toMarket);
  }

  async marketById(marketId: string): Promise<Market | null> {
    return reads.marketById(this, marketId);
  }

  async marketBySymbol(symbol: string): Promise<Market | null> {
    const row = await loadMarketBySymbol(this.sql, symbol, this.futuresTestSeed);
    return row ? toMarket(row) : null;
  }

  optionsCatalogue(principal: Principal, query: OptionsCatalogueQuery) {
    return listOptionsCatalogue(
      this.sql,
      principal,
      query,
      this.optionsSettlementAssetLaw,
      this.optionsTestQuotes,
      this.optionsQuoteSource,
    );
  }

  async paperOptionsAccount(principal: Principal): Promise<PaperOptionsAccount> {
    requireScope(principal, 'trade:read');
    return this.paperOptions.account(principal.userId);
  }

  async paperOptionsPositions(principal: Principal): Promise<PaperOptionPosition[]> {
    requireScope(principal, 'trade:read');
    return this.paperOptions.positions(principal.userId);
  }

  placeOrder(principal: Principal, input: PlaceOrderInput): Promise<OrderRecord> {
    return this.paperOrders.place(principal, input);
  }

  cancelOrder(principal: Principal, orderId: string): Promise<OrderRecord> {
    return this.paperOrders.cancel(principal, orderId);
  }

  settlePaperOptions(now: Date = this.now()) {
    return this.paperOptions.settleExpired(now);
  }

  async feeTierAt(userId: string, at: Date = this.now()): Promise<string> {
    return feeTierAt(this.sql, await feeScheduleAt(this.sql, this.feeSchedule, at), userId, at);
  }

  async getOrder(principal: Principal, orderId: string): Promise<OrderRecord> {
    return reads.getOrder(this, principal, orderId);
  }

  async orderAmendments(principal: Principal, orderId: string): Promise<OrderAmendment[]> {
    return reads.orderAmendments(this, principal, orderId);
  }

  async findClientOrder(
    principal: Principal,
    input: { symbol?: string; marketId?: string; clientOrderId?: string },
  ): Promise<OrderRecord | null> {
    return reads.findClientOrder(this, principal, input);
  }

  async openOrders(principal: Principal, marketId: string | undefined, limit: number): Promise<OrderRecord[]> {
    return reads.openOrders(this, principal, marketId, limit);
  }

  async adminOpenOrders(principal: Principal, limit: number): Promise<OrderRecord[]> {
    return reads.adminOpenOrders(this, principal, limit);
  }

  async orderHistory(
    principal: Principal,
    input: {
      marketId?: string;
      limit: number;
      sinceMs?: number;
      untilMs?: number;
      side?: 'buy' | 'sell';
      status?: 'filled' | 'cancelled' | 'rejected' | 'expired';
      type?: 'market' | 'limit' | 'stop_limit' | 'stop';
      before?: string;
    },
  ): Promise<OrderRecord[]> {
    return reads.orderHistory(this, principal, input);
  }

  async myFills(principal: Principal, limit: number, marketId?: string, sinceMs?: number): Promise<FillRecord[]> {
    return reads.myFills(this, principal, limit, marketId, sinceMs);
  }

  async fillsForOrder(principal: Principal, orderId: string, limit: number): Promise<FillRecord[]> {
    return reads.fillsForOrder(this, principal, orderId, limit);
  }

  async everyFillOfOrders(principal: Principal, orderIds: readonly string[]): Promise<Map<string, FillRecord[]>> {
    return reads.everyFillOfOrders(this, principal, orderIds);
  }

  async findOrder(orderId: string): Promise<OrderRecord | null> {
    const rows = await this.sql<OrderRow[]>`SELECT * FROM trade.orders WHERE id = ${orderId}`;
    const row = rows[0];
    return row ? toOrder(row) : null;
  }

  async publicTape(marketId: string, limit: number, sinceMs?: number): Promise<PublicTapePrint[]> {
    return reads.publicTape(this, marketId, limit, sinceMs);
  }

  async candles(marketId: string, timeframe: Timeframe, limit: number, sinceMs?: number) {
    return reads.candles(this, marketId, timeframe, limit, sinceMs);
  }
}
