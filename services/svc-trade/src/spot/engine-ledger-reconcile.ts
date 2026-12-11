import type { Sql } from 'postgres';
import { formatAmount, parseAmount, type Amount, type LedgerClient, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';
import { holdAccountOf } from './buyback-order.js';
import type { CounterpartOrder, EngineMarketList, ReconcileFinding, ReconcileReport } from './matching-client.js';
import type { OrderStatus } from './types.js';
import { spotOrderMove } from './order-status.js';

export function mapOrderStatusToCounterpartState(status: OrderStatus): CounterpartOrder['state'] {
  if (status === 'pending') return 'pending';
  if (status === 'open' || status === 'recovery_required' || status === 'hold_unknown') return 'open';
  return 'terminal';
}

export interface TradeOrderClaim {
  readonly orderId: string;
  readonly marketId: string;
  readonly status: OrderStatus;
  readonly remaining: string;
  readonly userId: string;
  readonly holdAsset: string;
  readonly holdAmount: Amount;
  readonly ledgerReadAt?: string;
}

export function toCounterpartOrder(claim: TradeOrderClaim): CounterpartOrder {
  const funded = claim.holdAmount > 0n;
  const detail = funded
    ? `hold=${formatAmount(claim.holdAmount)} ${claim.holdAsset} status=${claim.status}`
    : `hold=0 ${claim.holdAsset} status=${claim.status}`;
  return {
    orderId: claim.orderId,
    marketId: claim.marketId,
    state: mapOrderStatusToCounterpartState(claim.status),
    remaining: claim.remaining,
    funded,
    detail,
  };
}

const RECONCILE_ORDER_PAGE_LIMIT = 10_000;

export interface LocalReconcilePlan {
  readonly deleteUnfundedPendingIds: readonly string[];
  readonly refusals: readonly ReconcileFinding[];
  readonly autoNonDelete: readonly ReconcileFinding[];
}

export function planLocalActions(report: ReconcileReport, claimsById: ReadonlyMap<string, TradeOrderClaim>): LocalReconcilePlan {
  const deleteUnfundedPendingIds: string[] = [];
  const refusals: ReconcileFinding[] = [];
  const autoNonDelete: ReconcileFinding[] = [];

  for (const finding of report.findings) {
    if (finding.verdict === 'refuse') {
      refusals.push(finding);
      continue;
    }
    if (finding.verdict !== 'auto') continue;

    if (finding.case !== 'counterpart_unfunded_engine_missing') {
      autoNonDelete.push(finding);
      continue;
    }

    const claim = claimsById.get(finding.orderId);
    if (claim && claim.status === 'pending' && claim.holdAmount === 0n) {
      deleteUnfundedPendingIds.push(finding.orderId);
    } else {
      autoNonDelete.push(finding);
    }
  }

  return { deleteUnfundedPendingIds, refusals, autoNonDelete };
}

export interface MarketIdDriftReport {
  readonly tradeCount: number;
  readonly engineCount: number;
  readonly onlyInTrade: readonly string[];
  readonly onlyInEngine: readonly string[];
  readonly drifted: boolean;
}

export function diffMarketIds(tradeIds: readonly string[], engineIds: readonly string[]): MarketIdDriftReport {
  const trade = new Set(tradeIds);
  const engine = new Set(engineIds);
  const onlyInTrade = [...trade].filter((id) => !engine.has(id)).sort();
  const onlyInEngine = [...engine].filter((id) => !trade.has(id)).sort();
  return {
    tradeCount: trade.size,
    engineCount: engine.size,
    onlyInTrade,
    onlyInEngine,
    drifted: onlyInTrade.length > 0 || onlyInEngine.length > 0,
  };
}

export interface EngineLedgerReconcileTickResult {
  readonly counterpartCount: number;
  readonly report: ReconcileReport;
  readonly plan: LocalReconcilePlan;
  readonly deleted: readonly string[];
  readonly markedRecoveryRequired: readonly string[];
  readonly ledgerPosts: readonly never[];
  readonly marketIdDrift: MarketIdDriftReport;
}

export interface EngineLedgerReconcileTickDeps {
  sql: Sql;
  ledger: Pick<LedgerClient, 'balance'>;
  matching: {
    reconcile(orders: readonly CounterpartOrder[]): Promise<ReconcileReport>;
    listMarkets(): Promise<EngineMarketList>;
  };
  autoDeleteUnfundedPending?: boolean;
  limit?: number;
}

type OpenPendingRow = {
  id: string;
  user_id: string;
  market_id: string;
  status: OrderStatus;
  qty: string;
  filled_qty: string;
  hold_asset: string;
  ledger_read_at?: string;
};

async function loadTradeOrderClaims(
  sql: Sql,
  ledger: Pick<LedgerClient, 'balance'>,
  limit = RECONCILE_ORDER_PAGE_LIMIT,
): Promise<TradeOrderClaim[]> {
  const capped = Math.min(Math.max(Math.floor(limit), 1), RECONCILE_ORDER_PAGE_LIMIT);
  const rows = await sql<OpenPendingRow[]>`
    SELECT id, user_id, market_id, status, qty::text, filled_qty::text, hold_asset, now()::text AS ledger_read_at
      FROM trade.orders
     WHERE status IN ('pending', 'open', 'recovery_required')
     ORDER BY created_at ASC
     LIMIT ${capped}
  `;

  const claims: TradeOrderClaim[] = [];
  for (const row of rows) {
    const qty = parseAmount(row.qty);
    const filled = parseAmount(row.filled_qty);
    const remainingAmt = qty > filled ? qty - filled : 0n;
    const hold = (await ledger.balance(holdAccountOf({ id: row.id, userId: row.user_id, holdAsset: row.hold_asset }))).amount;

    claims.push({
      orderId: row.id,
      marketId: row.market_id,
      status: row.status,
      remaining: formatAmount(remainingAmt),
      userId: row.user_id,
      holdAsset: row.hold_asset,
      holdAmount: hold,
      ...(row.ledger_read_at ? { ledgerReadAt: row.ledger_read_at } : {}),
    });
  }
  return claims;
}

async function loadTradeMarketIds(sql: Sql): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM trade.markets ORDER BY id ASC
  `;
  return rows.map((r) => r.id);
}

export async function runEngineLedgerReconcileTick(deps: EngineLedgerReconcileTickDeps): Promise<EngineLedgerReconcileTickResult> {
  const tradeMarketIds = await loadTradeMarketIds(deps.sql);
  const engineMarkets = await deps.matching.listMarkets();
  const marketIdDrift = diffMarketIds(tradeMarketIds, engineMarkets.markets);

  const claims = await loadTradeOrderClaims(deps.sql, deps.ledger, deps.limit);
  const claimsById = new Map(claims.map((c) => [c.orderId, c]));
  const counterpart = claims.map(toCounterpartOrder);

  const report = await deps.matching.reconcile(counterpart);
  const plan = planLocalActions(report, claimsById);

  const deleted: string[] = [];
  const doDelete = deps.autoDeleteUnfundedPending !== false;

  if (doDelete) {
    for (const orderId of plan.deleteUnfundedPendingIds) {
      const readAt = claimsById.get(orderId)?.ledgerReadAt;
      if (!readAt) continue;
      const rows = await deps.sql<{ id: string }[]>`
        DELETE FROM trade.orders
         WHERE id = ${orderId}
           AND status = 'pending'
           AND updated_at <= ${readAt}::timestamptz - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
        RETURNING id
      `;
      if (rows.length > 0) deleted.push(orderId);
    }
  }

  const marked =
    claims.length === 0
      ? []
      : await deps.sql<{ id: string }[]>`
    UPDATE trade.orders
       SET status = ${spotOrderMove('recovery_needed', ['pending', 'open'])},
           recovery_reason = 'RECONCILIATION_REQUIRED',
           reconciliation_key = 'trade.order.reconcile:' || id::text || ':RECONCILIATION_REQUIRED',
           updated_at = now()
     WHERE status IN ('pending', 'open')
       AND engine_absent_since <= now() - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
    RETURNING id::text AS id
  `;

  return {
    counterpartCount: counterpart.length,
    report,
    plan,
    deleted,
    markedRecoveryRequired: marked.map((r) => r.id),
    ledgerPosts: [],
    marketIdDrift,
  };
}
