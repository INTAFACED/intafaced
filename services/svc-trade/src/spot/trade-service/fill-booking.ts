import type { Queryable } from '@intafaced/db';
import { z } from 'zod';
import { formatAmount, parseAmount, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';
import { holdAccountOf } from '../buyback-order.js';
import { fillIdFor, HOUSE_MM_USER_UUID } from '../ids.js';
import { TradeError, type OrderStatus } from '../types.js';
import type { TradeServiceInternal } from '../trade-service.js';

const CLOSED_STATUSES = ['filled', 'cancelled', 'expired', 'rejected'] as const satisfies readonly OrderStatus[];
const UnbookedMatchRow = z.object({ market_id: z.string(), sequence: z.number().int() });
const UnbookedLegRow = UnbookedMatchRow.extend({
  liquidity: z.enum(['maker', 'taker']),
  order_id: z.string(),
  counter_order_id: z.string(),
  price: z.string(),
  qty: z.string(),
});
const EngineLeftRow = z.object({ id: z.string(), engine_left_qty: z.string(), engine_left_reason: z.string().nullable() });
const OcoParentRow = z.object({ id: z.string(), market_id: z.string(), reason: z.string().nullable() });
const ClosedOrderRow = z.object({
  id: z.string(),
  user_id: z.string(),
  hold_asset: z.string(),
  status: z.enum(CLOSED_STATUSES),
  stranded: z.boolean(),
});

function fillPostKeys(fillId: string): readonly string[] {
  return [`trade.fill:${fillId}`, `trade.fill.mm-maker:${fillId}`, `trade.fill.buyback:${fillId}`];
}

export async function stampBooked(sql: Queryable, marketId: string, sequence: number): Promise<void> {
  await sql`
    WITH booked AS (
      UPDATE trade.fills SET booked_at = now()
       WHERE market_id = ${marketId} AND sequence = ${sequence} AND booked_at IS NULL
      RETURNING id, user_id, liquidity, fee_asset, fee_amount, rebate_amount
    ), legs AS (
      SELECT id, user_id, liquidity, fee_asset,
             CASE liquidity
               WHEN 'taker' THEN fee_amount - COALESCE((SELECT sum(rebate_amount) FROM booked), 0)
               ELSE fee_amount
             END AS fee_amount
        FROM booked
       WHERE user_id <> ${HOUSE_MM_USER_UUID}
    )
    INSERT INTO trade.affiliate_accruals (fee_event_id, fill_id, user_id, fee_amount, fee_asset)
    SELECT ${fillIdFor(marketId, sequence)}::text || ':' || liquidity, id, user_id, fee_amount, fee_asset
      FROM legs
     WHERE fee_amount > 0
    ON CONFLICT DO NOTHING
  `;
}

async function fillBooked(svc: Pick<TradeServiceInternal, 'ledger'>, fillId: string): Promise<boolean> {
  for (const key of fillPostKeys(fillId)) {
    if (await svc.ledger.getTxByKey(key)) return true;
  }
  return false;
}

export interface UnpaidFill {
  readonly marketId: string;
  readonly sequence: number;
  readonly fillId: string;
}

async function unpaidFillsOf(svc: Pick<TradeServiceInternal, 'ledger'>, sql: Queryable, orderId: string): Promise<UnpaidFill[]> {
  const rows = UnbookedMatchRow.array().parse(
    await sql`
    SELECT DISTINCT market_id::text AS market_id, sequence
      FROM trade.fills
     WHERE order_id = ${orderId} AND booked_at IS NULL
     ORDER BY sequence
  `,
  );
  const unpaid: UnpaidFill[] = [];
  for (const row of rows) {
    const fillId = fillIdFor(row.market_id, row.sequence);
    if (await fillBooked(svc, fillId)) await stampBooked(sql, row.market_id, row.sequence);
    else unpaid.push({ marketId: row.market_id, sequence: row.sequence, fillId });
  }
  return unpaid;
}

export async function assertFillsPaid(svc: Pick<TradeServiceInternal, 'ledger'>, sql: Queryable, orderId: string): Promise<void> {
  const unpaid = await unpaidFillsOf(svc, sql, orderId);
  if (unpaid.length === 0) return;
  throw new TradeError(
    `order ${orderId}: ${unpaid.length} fill(s) are written but not paid by the ledger (sequence ${unpaid.map((f) => f.sequence).join(', ')}); the close waits and the hold stays`,
    'trade.fill_unpaid',
    { unpaid: unpaid.map((f) => f.fillId).join(',') },
  );
}

export function isCloseWait(err: unknown): err is TradeError {
  return err instanceof TradeError && (err.code === 'trade.cancel_ahead_of_fill' || err.code === 'trade.fill_unpaid');
}

export async function keepEngineLeft(
  sql: Queryable,
  left: { orderId: string; remainingQty: string; reason: string | null | undefined },
): Promise<void> {
  const { orderId, remainingQty, reason } = left;
  await sql`
    UPDATE trade.orders SET engine_left_qty = ${remainingQty}::numeric, engine_left_reason = ${reason ?? null}
     WHERE id = ${orderId} AND engine_left_qty IS NULL
  `;
}

export interface UnbookedFillSweepResult {
  readonly examined: number;
  readonly paid: number;
  readonly alreadyBooked: number;
  readonly unpaid: ReadonlyArray<UnpaidFill & { readonly error: string }>;
  readonly unclosed: ReadonlyArray<{ readonly orderId: string; readonly error: string }>;
}

type SweepOpts = { minAgeSeconds?: number; limit?: number };

export async function sweepUnbookedFills(svc: TradeServiceInternal, opts: SweepOpts = {}): Promise<UnbookedFillSweepResult> {
  const minAge = opts.minAgeSeconds ?? POST_IN_FLIGHT_BOUND_SECONDS;
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 100), 1), 1_000);
  const rows = UnbookedLegRow.array().parse(
    await svc.sql`
    SELECT market_id, sequence, liquidity, order_id, counter_order_id, price, qty FROM (
      SELECT DISTINCT ON (market_id, sequence)
             market_id::text AS market_id, sequence, liquidity::text AS liquidity, order_id::text AS order_id,
             counter_order_id::text AS counter_order_id, price::text AS price, qty::text AS qty, created_at, pay_tried_at
        FROM trade.fills
       WHERE booked_at IS NULL AND created_at <= now() - make_interval(secs => ${minAge})
       ORDER BY market_id, sequence, (liquidity = 'taker') DESC
    ) m
    ORDER BY pay_tried_at ASC NULLS FIRST, created_at ASC
    LIMIT ${limit}
  `,
  );

  let paid = 0;
  let alreadyBooked = 0;
  const unpaid: Array<UnpaidFill & { error: string }> = [];
  for (const row of rows) {
    const fillId = fillIdFor(row.market_id, row.sequence);
    if (await fillBooked(svc, fillId)) {
      await stampBooked(svc.sql, row.market_id, row.sequence);
      alreadyBooked += 1;
      continue;
    }
    const takerOrderId = row.liquidity === 'taker' ? row.order_id : row.counter_order_id;
    const makerOrderId = row.liquidity === 'taker' ? row.counter_order_id : row.order_id;
    try {
      await svc.settleFillEvent({
        marketId: row.market_id,
        makerOrderId,
        takerOrderId,
        price: formatAmount(parseAmount(row.price)),
        qty: formatAmount(parseAmount(row.qty)),
        sequence: row.sequence,
      });
      paid += 1;
    } catch (err) {
      await svc.sql`UPDATE trade.fills SET pay_tried_at = now() WHERE market_id = ${row.market_id} AND sequence = ${row.sequence}`;
      unpaid.push({ marketId: row.market_id, sequence: row.sequence, fillId, error: messageOf(err) });
    }
  }
  const unclosed = await retryHeldCloses(svc, minAge, limit);
  return { examined: rows.length, paid, alreadyBooked, unpaid, unclosed };
}

async function retryHeldCloses(
  svc: TradeServiceInternal,
  minAge: number,
  limit: number,
): Promise<Array<{ orderId: string; error: string }>> {
  const unclosed: Array<{ orderId: string; error: string }> = [];
  const left = EngineLeftRow.array().parse(
    await svc.sql`
    SELECT o.id::text AS id, o.engine_left_qty::text AS engine_left_qty, o.engine_left_reason
      FROM trade.orders o
     WHERE o.status IN ('open', 'pending', 'recovery_required')
       AND o.engine_left_qty IS NOT NULL
       AND o.updated_at <= now() - make_interval(secs => ${minAge})
       AND EXISTS (SELECT 1 FROM trade.fills f WHERE f.order_id = o.id)
       AND NOT EXISTS (SELECT 1 FROM trade.fills f WHERE f.order_id = o.id AND f.booked_at IS NULL)
     ORDER BY o.close_retried_at ASC NULLS FIRST, o.updated_at ASC
     LIMIT ${limit}
  `,
  );
  for (const row of left) {
    const expired = row.engine_left_reason === 'expired';
    const reason = row.engine_left_reason === 'requested' ? undefined : (row.engine_left_reason ?? undefined);
    const error = await tryClose(svc, row.id, () =>
      svc.finalize(row.id, expired ? 'expired' : 'cancelled', reason, { engineLeftQty: parseAmount(row.engine_left_qty) }),
    );
    if (error !== null) unclosed.push({ orderId: row.id, error });
  }
  const oco = OcoParentRow.array().parse(
    await svc.sql`
    SELECT o.id::text AS id, o.market_id::text AS market_id, MAX(e.reason) AS reason
      FROM trade.orders o
      JOIN trade.oco_leg_end e ON e.parent_id = o.id
     WHERE o.status IN ('open', 'pending', 'recovery_required')
       AND o.updated_at <= now() - make_interval(secs => ${minAge})
       AND EXISTS (SELECT 1 FROM trade.fills f WHERE f.order_id = o.id)
       AND NOT EXISTS (SELECT 1 FROM trade.fills f WHERE f.order_id = o.id AND f.booked_at IS NULL)
     GROUP BY o.id, o.market_id, o.close_retried_at, o.updated_at
    HAVING COUNT(*) = 2
     ORDER BY o.close_retried_at ASC NULLS FIRST, o.updated_at ASC
     LIMIT ${limit}
  `,
  );
  for (const row of oco) {
    const error = await tryClose(svc, row.id, async () => {
      if (!(await svc.ocoExecutionSettled(row.id, {}))) return;
      await svc.finalize(row.id, row.reason === 'expired' ? 'expired' : 'cancelled', null, { noEngineFill: 'oco_legs_settled' });
    });
    if (error !== null) unclosed.push({ orderId: row.id, error });
  }
  return unclosed;
}

async function tryClose(svc: TradeServiceInternal, orderId: string, close: () => Promise<void>): Promise<string | null> {
  let error: string | null = null;
  try {
    await close();
  } catch (err) {
    if (!isCloseWait(err)) error = messageOf(err);
  }
  await svc.sql`UPDATE trade.orders SET close_retried_at = now() WHERE id = ${orderId} AND status IN ('open', 'pending', 'recovery_required')`;
  return error;
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export interface StrandedHold {
  readonly orderId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: string;
  readonly status: OrderStatus;
}

export interface ClosedOrderHoldCheckResult {
  readonly examined: number;
  readonly stranded: readonly StrandedHold[];
}

export async function checkClosedOrderHolds(
  svc: Pick<TradeServiceInternal, 'sql' | 'ledger'>,
  opts: SweepOpts = {},
): Promise<ClosedOrderHoldCheckResult> {
  const minAge = opts.minAgeSeconds ?? POST_IN_FLIGHT_BOUND_SECONDS;
  const limit = Math.min(Math.max(Math.floor(opts.limit ?? 200), 1), 2_000);
  const rows = ClosedOrderRow.array().parse(
    await svc.sql`
    (SELECT id::text AS id, user_id::text AS user_id, hold_asset, status::text AS status, true AS stranded
       FROM trade.orders
      WHERE hold_checked_at IS NULL AND hold_stranded_at IS NOT NULL
      LIMIT 2000)
    UNION ALL
    (SELECT id::text AS id, user_id::text AS user_id, hold_asset, status::text AS status, false AS stranded
       FROM trade.orders
      WHERE hold_checked_at IS NULL AND hold_stranded_at IS NULL
        AND status IN ('filled', 'cancelled', 'expired', 'rejected')
        AND updated_at <= now() - make_interval(secs => ${minAge})
      ORDER BY updated_at ASC
      LIMIT ${limit})
  `,
  );
  const stranded: StrandedHold[] = [];
  for (const row of rows) {
    const held = (await svc.ledger.balance(holdAccountOf({ id: row.id, userId: row.user_id, holdAsset: row.hold_asset }))).amount;
    if (held === 0n) {
      await svc.sql`UPDATE trade.orders SET hold_checked_at = now(), hold_stranded_at = NULL WHERE id = ${row.id}`;
      continue;
    }
    if (!row.stranded) await svc.sql`UPDATE trade.orders SET hold_stranded_at = now() WHERE id = ${row.id}`;
    stranded.push({ orderId: row.id, userId: row.user_id, assetId: row.hold_asset, amount: formatAmount(held), status: row.status });
  }
  return { examined: rows.length, stranded };
}
