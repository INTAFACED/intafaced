import {
  VenueRoutingReportError,
  routingReportWire,
  type VenueRoutingReport,
  type VenueRoutingReportWire,
} from '../venue/routing-report.js';
import { FeedHealthDesk } from './feed-health.js';
import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { formatAmount } from '@intafaced/ledger-client';
import { holdAccountOf } from '../spot/hold-account.js';
import {
  consumeApproval,
  decodeCursor,
  encodeCursor,
  payloadHash,
  requireOperator,
  requireOperatorWrite,
  requireReason,
  TradeOpsError,
  writeOperatorAudit,
  type ApprovalBook,
} from './common.js';
import { EligibilityRulesAdmin } from './eligibility-rules.js';
import { ChartOwnerValuesAdmin } from './chart-owner-values.js';
import { ChartFeedControlsAdmin, type ChartFeedOwnerValues } from './chart-feed-controls.js';
import { VenueMarketsAdmin } from './venue-markets.js';
import type { VenueListingStore } from '../venue/venue-listing-store.js';
import { NO_VENUE_DELISTING_NOTICES, type VenueDelistingNotices } from '../venue/venue-listing.js';
import type { UserVenue } from '@intafaced/venue-contracts';
import type { PreparedActionStore } from '../venue/prepared-action-store.js';
import { readVenueOrder, venueOrderReadWire } from './venue-order-read.js';
import {
  assertPriceRangeWhole,
  carriedLimits,
  currentRisk,
  riskHistory,
  riskView,
  validateLimits,
  type RiskLimitsInput,
  type RiskVersion,
} from './risk.js';
import {
  assertMakerRebatesPayable,
  parseFeeScheduleJson,
  FeeScheduleError,
  UNPUBLISHED_FEE_SCHEDULE,
  type OwnerFeeSchedule,
} from '../spot/fee-schedule.js';
import {
  feeScheduleAt,
  feeScheduleHistory,
  invalidateFeeScheduleCache,
  latestFeeScheduleVersion,
  type FeeScheduleVersionRow,
} from '../spot/fee-schedule-store.js';
import { BuilderFeeVersionError, assertWithinVenueCaps, parseBuilderFees, sameBuilderFees } from '../venue/builder-fee-versions.js';
import { VenueRefusalError, type UserVenueMarket } from '@intafaced/venue-contracts';
import { VipReviewAdmin } from './vip-review.js';
import { CustomerOrdersAdmin } from './customer-orders.js';
import { FeesConvertDesk } from './fees-convert-desk.js';

export interface TradeOpsDeps {
  readonly sql: Sql;
  readonly approvals: ApprovalBook;
  readonly feeSchedule?: OwnerFeeSchedule;
  readonly vipProofKey?: Buffer | null;
  readonly venueDesk?: {
    readonly venue: (() => Promise<UserVenue>) | null;
    readonly store: VenueListingStore;
    readonly notices?: VenueDelistingNotices;
  };
  readonly venueMarkets?: () => Promise<VenueMarketsRead | null>;
  readonly venueRouting?: ((from: Date, to: Date) => Promise<VenueRoutingReport>) | null;
  readonly venueOrders?: { readonly venue: (() => Promise<UserVenue>) | null; readonly store: PreparedActionStore };
  readonly chartFeed?: ChartFeedOwnerValues;
  readonly now?: () => Date;
}

export interface VenueMarketsRead {
  readonly venueId: string;
  readonly displayName: string;
  readonly test: boolean;
  readonly markets: readonly UserVenueMarket[];
  readonly asOf: Date;
}

export interface OrderRow {
  id: string;
  user_id: string;
  market_id: string;
  status: string;
  side: string;
  type: string;
  price: string | null;
  qty: string;
  filled_qty: string;
  hold_asset: string;
  hold_amount: string;
  seeded: boolean;
  reject_code: string | null;
  created_at: Date;
}

function nowOf(deps: TradeOpsDeps): Date {
  return deps.now?.() ?? new Date();
}

export class TradeOpsAdmin {
  readonly eligibilityRules: EligibilityRulesAdmin;
  readonly chartOwnerValues: ChartOwnerValuesAdmin;
  readonly chartFeedControls: ChartFeedControlsAdmin;
  readonly venueMarkets: VenueMarketsAdmin | null;
  readonly vipApplications: VipReviewAdmin;
  readonly customerOrders: CustomerOrdersAdmin;
  readonly feesConvert: FeesConvertDesk;
  readonly feedHealth: FeedHealthDesk;

  constructor(private readonly deps: TradeOpsDeps) {
    this.feedHealth = new FeedHealthDesk({ sql: deps.sql, now: () => nowOf(deps) });
    this.feesConvert = new FeesConvertDesk({ sql: deps.sql });
    this.customerOrders = new CustomerOrdersAdmin({ sql: deps.sql, now: () => nowOf(deps) });
    this.vipApplications = new VipReviewAdmin({
      sql: deps.sql,
      approvals: deps.approvals,
      proofKey: deps.vipProofKey ?? null,
      scheduleAt: (at) => feeScheduleAt(deps.sql, deps.feeSchedule ?? UNPUBLISHED_FEE_SCHEDULE, at),
      now: () => nowOf(deps),
    });
    this.eligibilityRules = new EligibilityRulesAdmin({ sql: deps.sql, approvals: deps.approvals, now: () => nowOf(deps) });
    this.chartOwnerValues = new ChartOwnerValuesAdmin({ sql: deps.sql, approvals: deps.approvals, now: () => nowOf(deps) });
    this.chartFeedControls = new ChartFeedControlsAdmin({
      sql: deps.sql,
      approvals: deps.approvals,
      owner: deps.chartFeed ?? { fallbackSources: null, exportRowLimit: null },
      now: () => nowOf(deps),
    });
    this.venueMarkets = deps.venueDesk
      ? new VenueMarketsAdmin({
          venue: deps.venueDesk.venue,
          store: deps.venueDesk.store,
          approvals: deps.approvals,
          notices: deps.venueDesk.notices ?? NO_VENUE_DELISTING_NOTICES,
          now: () => nowOf(deps),
        })
      : null;
  }

  async getOrder(
    principal: Principal,
    orderId: string,
  ): Promise<{
    order: OrderRow & { holdReference: { ownerId: string; assetId: string; purpose: string } };
    fills: Array<{ id: string; price: string; qty: string; quoteAmount: string; feeAmount: string }>;
  }> {
    requireOperator(principal);
    const [order] = await this.deps.sql<OrderRow[]>`
      SELECT id, user_id::text, market_id, status::text, side::text, type::text, price::text, qty::text,
             filled_qty::text, hold_asset, hold_amount::text, seeded, reject_code, created_at
        FROM trade.orders WHERE id = ${orderId}`;
    if (!order) throw new TradeOpsError('order_not_found', `order ${orderId} not found`);
    const fills = await this.deps.sql<Array<{ id: string; price: string; qty: string; quote_amount: string; fee_amount: string }>>`
      SELECT id, price::text, qty::text, quote_amount::text, fee_amount::text
        FROM trade.fills WHERE order_id = ${orderId} ORDER BY ts ASC, id ASC`;
    const hold = holdAccountOf({ id: order.id, userId: order.user_id, holdAsset: order.hold_asset });
    await writeOperatorAudit(this.deps.sql, {
      kind: 'orders.get',
      operatorId: principal.userId,
      accountId: order.user_id,
      objectId: order.id,
      approverId: null,
      reason: null,
    });
    return {
      order: {
        ...order,
        holdReference: { ownerId: hold.ownerId, assetId: hold.assetId, purpose: hold.purpose ?? '' },
      },
      fills: fills.map((fill) => ({
        id: fill.id,
        price: fill.price,
        qty: fill.qty,
        quoteAmount: fill.quote_amount,
        feeAmount: fill.fee_amount,
      })),
    };
  }

  async getVenueOrder(principal: Principal, input: { accountId: string; venueClientOrderId: string }): Promise<Record<string, unknown>> {
    requireOperator(principal);
    const wired = this.deps.venueOrders;
    if (!wired) throw new TradeOpsError('trade.user_venue_off', 'the user-venue door is off: routed orders cannot be read from the venue');
    const read = await readVenueOrder(
      {
        audit: (row, at) => writeOperatorAudit(this.deps.sql, row, at),
        venue: wired.venue,
        store: wired.store,
        now: () => nowOf(this.deps),
      },
      principal,
      input,
    );
    return venueOrderReadWire(read);
  }

  async staffAccessOf(
    principal: Principal,
    input: { limit: number },
  ): Promise<{ rows: Array<{ id: string; kind: string; operatorId: string; objectId: string; occurredAt: string }> }> {
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) {
      throw new TradeOpsError('staff_access_limit_unset', 'limit is required (1–200); this list does not invent a page size');
    }
    const rows = await this.deps.sql<Array<{ id: string; kind: string; operator_id: string; object_id: string; occurred_at: Date }>>`
      SELECT id, kind, operator_id, object_id, occurred_at
        FROM trade.operator_audit
       WHERE account_id = ${principal.userId}
       ORDER BY occurred_at DESC, id DESC
       LIMIT ${input.limit}`;
    return {
      rows: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        operatorId: row.operator_id,
        objectId: row.object_id,
        occurredAt: row.occurred_at.toISOString(),
      })),
    };
  }

  async riskGet(principal: Principal, market: string): Promise<ReturnType<typeof riskView>> {
    requireOperator(principal);
    const row = await currentRisk(this.deps.sql, market);
    await writeOperatorAudit(this.deps.sql, {
      kind: 'risk_limit.get',
      operatorId: principal.userId,
      accountId: null,
      objectId: market,
      approverId: null,
      reason: null,
    });
    return riskView(market, row);
  }

  async riskHistory(principal: Principal, market: string): Promise<RiskVersion[]> {
    requireOperator(principal);
    return riskHistory(this.deps.sql, market);
  }

  async riskSet(
    principal: Principal,
    input: { market: string; limits: RiskLimitsInput; expectedVersion: string; reason: string; approvalId: string; operationId: string },
  ): Promise<RiskVersion> {
    requireOperatorWrite(principal);
    const reason = requireReason(input.reason);
    const limits = validateLimits(input.limits);
    const current = await currentRisk(this.deps.sql, input.market);
    const version = current?.version ?? '0';
    if (version !== input.expectedVersion) {
      throw new TradeOpsError('risk_limit_stale', `expectedVersion ${input.expectedVersion} is stale; current is ${version}`);
    }
    const carried = carriedLimits(limits, current);
    assertPriceRangeWhole(carried);
    const body = { actionType: 'trade.risk_set', market: input.market, limits, expectedVersion: input.expectedVersion, reason };
    const consumed = await consumeApproval(this.deps.approvals, {
      approvalId: input.approvalId,
      actionType: 'trade.risk_set',
      targetId: input.market,
      expectedVersion: input.expectedVersion,
      payloadHash: payloadHash(body),
      operationId: input.operationId,
    });
    const next = (BigInt(version) + 1n).toString();
    const id = randomUUID();
    const at = nowOf(this.deps);
    await this.deps.sql`INSERT INTO trade.operator_risk_limits (
      id, market_id, version, collar, fat_finger, slippage_cap, throttle, circuit_breaker, min_notional, oi_limit, oi_share_bps,
      price_range_max, price_range_trigger, price_range_cadence_seconds,
      operator_id, approver_id, reason, approval_id, created_at
    ) VALUES (
      ${id}, ${input.market}, ${next}::bigint, ${limits.collar}, ${limits.fatFinger}, ${limits.slippageCap},
      ${limits.throttle}, ${limits.circuitBreaker}, ${carried.minNotional}, ${carried.oiLimit}, ${carried.oiShareBps},
      ${carried.priceRangeMax}, ${carried.priceRangeTrigger}, ${carried.priceRangeCadenceSeconds},
      ${principal.userId}, ${consumed.approverId}, ${reason}, ${input.approvalId}, ${at.toISOString()}
    )`;
    await writeOperatorAudit(
      this.deps.sql,
      {
        kind: 'risk_limit.set',
        operatorId: principal.userId,
        accountId: null,
        objectId: input.market,
        approverId: consumed.approverId,
        reason,
        detail: { version: next },
      },
      at,
    );
    const written = await currentRisk(this.deps.sql, input.market);
    if (!written) throw new TradeOpsError('risk_limit_unreadable', 'risk limit row was not readable after write');
    return written;
  }

  async feeScheduleGet(principal: Principal): Promise<{ version: string; history: FeeScheduleVersionRow[] }> {
    requireOperator(principal);
    return { version: await latestFeeScheduleVersion(this.deps.sql), history: await feeScheduleHistory(this.deps.sql) };
  }

  async venueRoutingReport(principal: Principal, input: { from: string; to: string }): Promise<VenueRoutingReportWire> {
    requireOperator(principal);
    if (!this.deps.venueRouting) throw new TradeOpsError('trade.user_venue_off', 'the user-venue door is off on this deployment');
    try {
      return routingReportWire(await this.deps.venueRouting(new Date(input.from), new Date(input.to)));
    } catch (err) {
      if (err instanceof VenueRoutingReportError) throw new TradeOpsError(err.code, err.message);
      throw err;
    }
  }

  private async venueMarketsNow(): Promise<VenueMarketsRead | null> {
    try {
      return (await this.deps.venueMarkets?.()) ?? null;
    } catch (err) {
      if (err instanceof VenueRefusalError) throw new TradeOpsError(`trade.venue.${err.refusal.code}`, err.refusal.detail);
      throw err;
    }
  }

  async builderFeeCaps(principal: Principal): Promise<{
    venueId: string;
    displayName: string;
    test: boolean;
    asOf: string;
    markets: Array<{ symbol: string; kind: 'spot' | 'perpetual'; capBps: string | null }>;
  }> {
    requireOperator(principal);
    const read = await this.venueMarketsNow();
    if (!read) throw new TradeOpsError('trade.user_venue_off', 'the user-venue door is off on this deployment, so no venue can be read');
    return {
      venueId: read.venueId,
      displayName: read.displayName,
      test: read.test,
      asOf: read.asOf.toISOString(),
      markets: read.markets.map((m) => ({
        symbol: m.symbol,
        kind: m.kind,
        capBps: m.builderFeeCapBps?.known ? formatAmount(m.builderFeeCapBps.value) : null,
      })),
    };
  }

  async feeScheduleSet(
    principal: Principal,
    input: {
      schedule: Record<string, unknown>;
      effectiveAt: string;
      expectedVersion: string;
      reason: string;
      approvalId: string;
      operationId: string;
    },
  ): Promise<FeeScheduleVersionRow> {
    requireOperatorWrite(principal);
    const reason = requireReason(input.reason);
    const at = nowOf(this.deps);
    const effectiveAt = new Date(input.effectiveAt);
    if (Number.isNaN(effectiveAt.getTime())) {
      throw new TradeOpsError('trade.fee_schedule_blank', 'effectiveAt must be an ISO timestamp');
    }
    if (effectiveAt.getTime() < at.getTime()) {
      throw new TradeOpsError('fee_schedule_effective_in_past', 'a fee schedule version cannot take effect in the past');
    }
    if ('version' in input.schedule || 'published' in input.schedule) {
      throw new TradeOpsError('trade.fee_schedule_blank', 'a proposal carries rates only: version and published are set by the write');
    }
    try {
      const parsed = parseFeeScheduleJson(JSON.stringify({ ...input.schedule, published: true, version: 'proposal' }));
      if (parsed.published !== true) throw new TradeOpsError('trade.fee_schedule_blank', 'the proposed schedule is not published');
      assertMakerRebatesPayable(parsed);
    } catch (err) {
      if (err instanceof FeeScheduleError) throw new TradeOpsError(err.code, err.message);
      throw err;
    }
    try {
      const builderFees = parseBuilderFees(input.schedule.builderFees);
      const latestRow = (await feeScheduleHistory(this.deps.sql)).at(-1);
      const unchanged = latestRow !== undefined && sameBuilderFees(latestRow.schedule.builderFees, input.schedule.builderFees);
      if (builderFees && !unchanged) assertWithinVenueCaps(builderFees, await this.venueMarketsNow());
    } catch (err) {
      if (err instanceof BuilderFeeVersionError) throw new TradeOpsError(err.code, err.message);
      throw err;
    }
    const [latest] = await this.deps.sql<Array<{ at: Date | null }>>`SELECT max(effective_at) AS at FROM trade.fee_schedule_versions`;
    if (latest?.at && effectiveAt.getTime() < latest.at.getTime()) {
      throw new TradeOpsError('fee_schedule_effective_out_of_order', 'a new version cannot take effect before the latest stored version');
    }
    const version = await latestFeeScheduleVersion(this.deps.sql);
    if (version !== input.expectedVersion) {
      throw new TradeOpsError('fee_schedule_stale', `expectedVersion ${input.expectedVersion} is stale; current is ${version}`);
    }
    const body = {
      actionType: 'trade.fee_schedule_set',
      schedule: input.schedule,
      effectiveAt: effectiveAt.toISOString(),
      expectedVersion: input.expectedVersion,
      reason,
    };
    const consumed = await consumeApproval(this.deps.approvals, {
      approvalId: input.approvalId,
      actionType: 'trade.fee_schedule_set',
      targetId: 'spot-fee-schedule',
      expectedVersion: input.expectedVersion,
      payloadHash: payloadHash(body),
      operationId: input.operationId,
    });
    const next = (BigInt(version) + 1n).toString();
    try {
      await this.deps.sql`INSERT INTO trade.fee_schedule_versions (
        id, version, schedule, effective_at, operator_id, approver_id, reason, approval_id, created_at
      ) VALUES (
        ${randomUUID()}, ${next}::bigint, ${this.deps.sql.json(input.schedule as never)}, ${effectiveAt.toISOString()},
        ${principal.userId}, ${consumed.approverId}, ${reason}, ${input.approvalId}, ${at.toISOString()}
      )`;
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new TradeOpsError('fee_schedule_stale', `version ${next} was written by another operator`);
      }
      throw err;
    }
    invalidateFeeScheduleCache(this.deps.sql);
    await writeOperatorAudit(
      this.deps.sql,
      {
        kind: 'fee_schedule.set',
        operatorId: principal.userId,
        accountId: null,
        objectId: 'spot-fee-schedule',
        approverId: consumed.approverId,
        reason,
        detail: { version: next, effectiveAt: effectiveAt.toISOString() },
      },
      at,
    );
    const written = (await feeScheduleHistory(this.deps.sql)).find((row) => row.version === next);
    if (!written) throw new TradeOpsError('fee_schedule_unreadable', 'fee schedule version was not readable after write');
    return written;
  }

  async auditFeed(
    principal: Principal,
    input: {
      cursor?: string | null;
      kind?: string | null;
      accountId?: string | null;
      from?: string | null;
      to?: string | null;
      limit: number;
    },
  ): Promise<{
    rows: Array<{
      id: string;
      kind: string;
      operatorId: string;
      accountId: string | null;
      objectId: string;
      approverId: string | null;
      reason: string | null;
      occurredAt: string;
    }>;
    nextCursor: string | null;
  }> {
    requireOperator(principal);
    if (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 200) {
      throw new TradeOpsError('audit_feed_limit_unset', 'limit is required (1–200); this feed does not invent a page size');
    }
    const page = decodeCursor(input.cursor);
    const kind = input.kind?.trim() || null;
    const accountId = input.accountId?.trim() || null;
    const rows = await this.deps.sql<
      Array<{
        id: string;
        kind: string;
        operator_id: string;
        account_id: string | null;
        object_id: string;
        approver_id: string | null;
        reason: string | null;
        occurred_at: Date;
      }>
    >`
      SELECT id, kind, operator_id, account_id, object_id, approver_id, reason, occurred_at
        FROM trade.operator_audit
       WHERE true
         ${kind ? this.deps.sql`AND kind = ${kind}` : this.deps.sql``}
         ${accountId ? this.deps.sql`AND account_id = ${accountId}` : this.deps.sql``}
         ${input.from ? this.deps.sql`AND occurred_at >= ${input.from}` : this.deps.sql``}
         ${input.to ? this.deps.sql`AND occurred_at < ${input.to}` : this.deps.sql``}
         ${page ? this.deps.sql`AND (occurred_at, id) > (${page.at}::timestamptz, ${page.id}::uuid)` : this.deps.sql``}
       ORDER BY occurred_at ASC, id ASC
       LIMIT ${input.limit + 1}`;
    const more = rows.length > input.limit;
    const slice = more ? rows.slice(0, input.limit) : rows;
    const last = slice[slice.length - 1];
    return {
      rows: slice.map((row) => ({
        id: row.id,
        kind: row.kind,
        operatorId: row.operator_id,
        accountId: row.account_id,
        objectId: row.object_id,
        approverId: row.approver_id,
        reason: row.reason,
        occurredAt: row.occurred_at.toISOString(),
      })),
      nextCursor: more && last ? encodeCursor(last.occurred_at.toISOString(), last.id) : null,
    };
  }
}
