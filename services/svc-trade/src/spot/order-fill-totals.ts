/**
 * The order's own totals after a fill, read from svc-trade's book (`trade.orders`, `trade.fills`), for the FIX
 * drop-copy report: CumQty (14), LeavesQty (151) and AvgPx (6), which FIX 4.2 and 4.4 require on every
 * ExecutionReport. Never one print's price or quantity: every fill of the order counts.
 */

import { z } from 'zod';
import { div, formatAmount, parseAmount, SCALE, type Amount } from '@intafaced/ledger-client';
import { parseScale36 } from '../algo/algo-result.js';
import type { Queryable } from '@intafaced/db';

export interface OrderFillTotals {
  readonly cumQty: string;
  readonly leavesQty: string;
  readonly avgPx: string;
}

/**
 * CumQty is the sum of the order's fills, LeavesQty its quantity less that, AvgPx the fills' notional over CumQty,
 * rounded half-up at 18 places (the algo result's average rule; `notional36` is price × qty at 10^36, so over
 * cumQty × SCALE it is the average at 10^18). Null when the totals would be false: nothing filled,
 * or more filled than ordered.
 */
export function orderFillTotals(orderQty: Amount, cumQty: Amount, notional36: bigint): OrderFillTotals | null {
  if (cumQty <= 0n || cumQty > orderQty) return null;
  const avgPx = div(notional36, cumQty * SCALE, 'half-up');
  return { cumQty: formatAmount(cumQty), leavesQty: formatAmount(orderQty - cumQty), avgPx: formatAmount(avgPx) };
}

const OrderFillSums = z.object({ qty: z.string(), cum: z.string(), notional: z.string() });

/** The totals of one order now, from its own row and fills; null when the order is not in the book. */
export async function loadOrderFillTotals(sql: Queryable, orderId: string): Promise<OrderFillTotals | null> {
  const rows = OrderFillSums.array().parse(
    await sql`
    SELECT o.qty::text AS qty,
           COALESCE(SUM(f.qty), 0)::text AS cum,
           COALESCE(SUM(f.price * f.qty), 0)::text AS notional
      FROM trade.orders o
      LEFT JOIN trade.fills f ON f.order_id = o.id
     WHERE o.id = ${orderId}
     GROUP BY o.qty
    `,
  );
  const row = rows[0];
  if (!row) return null;
  return orderFillTotals(parseAmount(row.qty), parseAmount(row.cum), parseScale36(row.notional));
}
